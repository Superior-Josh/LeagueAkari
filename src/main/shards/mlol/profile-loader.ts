import {
  MlolApiError,
  type MlolPlayerCandidate,
  type MlolUserProfile,
  pickCandidate
} from '@shared/http-api-axios-helper/mlol'
import type { MlolPlayerProfileSnapshot } from '@shared/shards/mlol'

import type { MlolAccountController } from './account-controller'
import type { MlolMainContext } from './context'
import type { MlolPersistedCacheEntry, MlolProfileCacheStore } from './profile-cache-store'

export const MLOL_PROFILE_CACHE_TTL_MS = 6 * 60 * 60 * 1000
export const MLOL_NEGATIVE_CACHE_TTL_MS = 30 * 60 * 1000
export const MLOL_ERROR_CACHE_TTL_MS = 60 * 1000
export const MLOL_REQUEST_SPACING_MS = 300

// 实测：掌盟搜索接口会惩罚突发请求（约 2 秒内 10 次会在第 3 次被限流，冷却约 1 小时），
// 而 10 秒间隔串行搜索连续 11 次全部成功，因此搜索按 10 秒间隔串行
export const MLOL_SEARCH_MIN_INTERVAL_MS = 10 * 1000
export const MLOL_RATE_LIMIT_BACKOFF_BASE_MS = 30 * 1000
export const MLOL_RATE_LIMIT_BACKOFF_MAX_MS = 10 * 60 * 1000
export const MLOL_LOOKUP_CONCURRENCY = 2
// 退避上限下总等待约 75 分钟，覆盖实测的冷却时长
export const MLOL_LOOKUP_MAX_ATTEMPTS = 12

export interface MlolLookupTarget {
  puuid: string
  riotId: string
}

export interface MlolProfileLoaderOptions {
  requestSpacingMs?: number
  searchMinIntervalMs?: number
  rateLimitBackoffBaseMs?: number
  rateLimitBackoffMaxMs?: number
  lookupMaxAttempts?: number
  cachePersistence?: MlolProfileCacheStore
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms))
}

/**
 * 掌盟玩家资料加载器：并发队列、请求间隔、按 Riot ID 缓存（含负面结果，可选磁盘持久化），
 * 把性别 / IP 属地快照写入 main state（key 为 puuid）。
 *
 * 掌盟搜索接口有频率限制：超限时返回 result=0 且 errMsg="search limit"。
 * 搜索请求通过 `_searchWithGate` 串行并保持最小间隔；一旦被限流则全局冷却并指数退避重试，
 * 限流期间状态为 rate_limited（界面显示「掌盟限流重试中...」），不会被误判为未找到。
 */
export class MlolProfileLoader {
  private readonly _cache = new Map<string, MlolPersistedCacheEntry>()
  private readonly _pendingPuuids = new Set<string>()
  private readonly _queue: MlolLookupTarget[] = []
  private _activeWorkers = 0

  private _searchSlot: Promise<void> = Promise.resolve()
  private _lastSearchAt = 0
  private _searchCooldownUntil = 0
  private _rateLimitBackoffMs: number
  private _persistTimer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly _context: MlolMainContext,
    private readonly _account: MlolAccountController,
    private readonly _options: MlolProfileLoaderOptions = {}
  ) {
    this._rateLimitBackoffMs =
      this._options.rateLimitBackoffBaseMs ?? MLOL_RATE_LIMIT_BACKOFF_BASE_MS

    const persisted = this._options.cachePersistence?.load()

    if (persisted) {
      for (const [key, entry] of persisted) {
        this._cache.set(key, entry)
      }
    }
  }

  /**
   * 立即把缓存写入磁盘（应用退出时也会调用）
   */
  flushPersistence() {
    if (this._persistTimer) {
      clearTimeout(this._persistTimer)
      this._persistTimer = null
    }

    this._options.cachePersistence?.save(this._cache)
  }

  /**
   * 为当前对局玩家排队查询；命中缓存（含负面结果）的直接复用
   */
  schedule(targets: MlolLookupTarget[], options: { force?: boolean } = {}) {
    const force = options.force ?? false
    const { state } = this._context

    for (const target of targets) {
      const key = target.riotId.trim().toLowerCase()

      if (!key) {
        this._writeSnapshot({
          ...target,
          status: 'error',
          message: '无法获取该玩家的 Riot ID',
          updatedAt: Date.now()
        })
        continue
      }

      const cached = this._cache.get(key)

      if (!force && cached && cached.expiresAt > Date.now()) {
        this._writeSnapshot({ ...cached.profile, puuid: target.puuid, riotId: target.riotId })
        continue
      }

      if (this._pendingPuuids.has(target.puuid)) {
        continue
      }

      this._pendingPuuids.add(target.puuid)
      this._queue.push({ ...target })

      // 已有成功结果（例如强制刷新）时保留旧标签，其余情况先显示「查询中」
      const existing = state.profiles[target.puuid]

      if (!existing || existing.status !== 'ok') {
        this._writeSnapshot({ ...target, status: 'pending', updatedAt: Date.now() })
      }

      this._pump()
    }
  }

  private _pump() {
    while (this._activeWorkers < MLOL_LOOKUP_CONCURRENCY && this._queue.length > 0) {
      const target = this._queue.shift()!

      this._activeWorkers++

      void this._runTask(target)
    }
  }

  private async _runTask(target: MlolLookupTarget) {
    try {
      await this._lookup(target)
    } catch (error) {
      this._context.logger.error('掌盟资料查询任务异常', error)
    } finally {
      this._activeWorkers--
      this._pendingPuuids.delete(target.puuid)
      this._pump()
    }
  }

  private async _lookup(target: MlolLookupTarget) {
    const spacingMs = this._options.requestSpacingMs ?? MLOL_REQUEST_SPACING_MS
    const maxAttempts = this._options.lookupMaxAttempts ?? MLOL_LOOKUP_MAX_ATTEMPTS

    await sleep(spacingMs)

    let snapshot: MlolPlayerProfileSnapshot | null = null

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      snapshot = await this._attemptLookup(target)

      if (snapshot.status === 'rate_limited') {
        this._writeSnapshot(snapshot)

        if (attempt >= maxAttempts || !this._isActivePlayer(target.puuid)) {
          break
        }

        this._context.logger.debug(
          `掌盟搜索限流，等待冷却后重试（${target.riotId}，第 ${attempt + 1}/${maxAttempts} 次）`
        )
        continue
      }

      if (snapshot.status !== 'error' || attempt >= maxAttempts) {
        break
      }

      this._context.logger.debug(
        `掌盟资料查询重试（第 ${attempt + 1} 次）：${target.riotId}，原因：${snapshot.message ?? '未知'}`
      )
      await sleep(spacingMs)
    }

    const finalSnapshot = snapshot!

    this._writeSnapshot(finalSnapshot)
    this._rememberResult(target, finalSnapshot)

    if (finalSnapshot.status === 'ok') {
      this._context.logger.debug(
        `掌盟资料 ${target.riotId} -> ok，性别=${finalSnapshot.gender ?? '-'}（hidden=${finalSnapshot.genderHidden ?? false}），IP属地=${finalSnapshot.ipLocation || '-'}`
      )
    } else {
      this._context.logger.warn(
        `掌盟资料 ${target.riotId} -> ${finalSnapshot.status}${finalSnapshot.message ? `：${finalSnapshot.message}` : ''}`
      )
    }
  }

  private async _attemptLookup(target: MlolLookupTarget): Promise<MlolPlayerProfileSnapshot> {
    const cookie = await this._account.getCookieHeader()

    if (!cookie) {
      return {
        ...target,
        status: 'auth_error',
        message: '掌盟账号未登录',
        updatedAt: Date.now()
      }
    }

    const operatorUuid = this._context.state.userId

    try {
      const candidates = await this._searchWithGate(target.riotId, cookie)

      if (candidates.length === 0) {
        return {
          ...target,
          status: 'not_found',
          message: '掌盟搜不到该玩家',
          updatedAt: Date.now()
        }
      }

      const picked = pickCandidate(candidates, target.riotId)

      if (!picked) {
        return {
          ...target,
          status: 'ambiguous',
          message: `匹配到 ${candidates.length} 个候选，无法唯一确定`,
          updatedAt: Date.now()
        }
      }

      const profile = await this._account.api.queryUserProfile(
        picked.userId,
        picked.scene,
        cookie,
        operatorUuid
      )

      return this._toOkSnapshot(target, picked, profile)
    } catch (error) {
      const snapshot = this._toErrorSnapshot(target, error)

      if (snapshot.status === 'auth_error') {
        this._account.expire(snapshot.message ?? '登录态失效')
      }

      return snapshot
    }
  }

  /**
   * 搜索请求闸门：串行执行、保持最小间隔，被限流时按指数退避设置全局冷却
   */
  private async _searchWithGate(keyword: string, cookie: string) {
    const minIntervalMs = this._options.searchMinIntervalMs ?? MLOL_SEARCH_MIN_INTERVAL_MS
    const backoffBaseMs = this._options.rateLimitBackoffBaseMs ?? MLOL_RATE_LIMIT_BACKOFF_BASE_MS
    const backoffMaxMs = this._options.rateLimitBackoffMaxMs ?? MLOL_RATE_LIMIT_BACKOFF_MAX_MS

    const previous = this._searchSlot
    let release!: () => void

    this._searchSlot = new Promise<void>((resolve) => {
      release = resolve
    })

    await previous

    try {
      const waitUntil = Math.max(this._searchCooldownUntil, this._lastSearchAt + minIntervalMs)
      const waitMs = waitUntil - Date.now()

      if (waitMs > 0) {
        await sleep(waitMs)
      }

      try {
        const candidates = await this._account.api.searchPlayer(keyword, cookie)

        this._rateLimitBackoffMs = backoffBaseMs

        return candidates
      } catch (error) {
        if (error instanceof MlolApiError && error.isRateLimit) {
          const delay = this._rateLimitBackoffMs

          this._searchCooldownUntil = Math.max(this._searchCooldownUntil, Date.now() + delay)
          this._rateLimitBackoffMs = Math.min(this._rateLimitBackoffMs * 2, backoffMaxMs)
          this._context.logger.warn(
            `掌盟搜索被限流，${Math.round(delay / 1000)} 秒后重试：${keyword}`
          )
        }

        throw error
      } finally {
        this._lastSearchAt = Date.now()
      }
    } finally {
      release()
    }
  }

  private _rememberResult(target: MlolLookupTarget, snapshot: MlolPlayerProfileSnapshot) {
    const key = target.riotId.trim().toLowerCase()
    let ttl = 0

    switch (snapshot.status) {
      case 'ok':
        ttl = MLOL_PROFILE_CACHE_TTL_MS
        break
      case 'not_found':
      case 'ambiguous':
      case 'hidden':
        ttl = MLOL_NEGATIVE_CACHE_TTL_MS
        break
      case 'error':
        ttl = MLOL_ERROR_CACHE_TTL_MS
        break
      default:
        return
    }

    this._cache.set(key, { profile: snapshot, expiresAt: Date.now() + ttl })
    this._schedulePersist()
  }

  private _schedulePersist() {
    if (!this._options.cachePersistence || this._persistTimer) {
      return
    }

    this._persistTimer = setTimeout(() => {
      this.flushPersistence()
    }, 1_000)
  }

  private _isActivePlayer(puuid: string) {
    const { teams } = this._context.ongoingGame.state

    return Object.values(teams).some((team) => team.includes(puuid))
  }

  private _writeSnapshot(snapshot: MlolPlayerProfileSnapshot) {
    if (!this._isActivePlayer(snapshot.puuid)) {
      return
    }

    this._context.state.setProfile(snapshot.puuid, snapshot)
  }

  private _toOkSnapshot(
    target: MlolLookupTarget,
    candidate: MlolPlayerCandidate,
    profile: MlolUserProfile
  ): MlolPlayerProfileSnapshot {
    return {
      puuid: target.puuid,
      riotId: target.riotId,
      status: 'ok',
      matchedNickname: profile.gameNickName || candidate.nickname,
      mlolNickname: profile.nickName || candidate.accountName,
      areaName: candidate.areaName,
      gender: profile.gender,
      genderHidden: profile.genderHidden,
      ipLocation: profile.ipLocation,
      ipUpdateTs: profile.ipUpdateTs,
      updatedAt: Date.now()
    }
  }

  private _toErrorSnapshot(target: MlolLookupTarget, error: unknown): MlolPlayerProfileSnapshot {
    if (error instanceof MlolApiError) {
      const status = error.isAuthError
        ? 'auth_error'
        : error.isHiddenError
          ? 'hidden'
          : error.isRateLimit
            ? 'rate_limited'
            : 'error'

      return {
        ...target,
        status,
        message: error.message,
        updatedAt: Date.now()
      }
    }

    return {
      ...target,
      status: 'error',
      message: error instanceof Error ? error.message : String(error),
      updatedAt: Date.now()
    }
  }
}
