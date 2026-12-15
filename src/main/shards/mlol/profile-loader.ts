import {
  MlolApiError,
  type MlolPlayerCandidate,
  type MlolUserProfile,
  pickCandidate
} from '@shared/http-api-axios-helper/mlol'
import type { MlolPlayerProfileSnapshot } from '@shared/shards/mlol'

import type { MlolAccountController } from './account-controller'
import type { MlolMainContext } from './context'

export const MLOL_PROFILE_CACHE_TTL_MS = 6 * 60 * 60 * 1000
export const MLOL_NEGATIVE_CACHE_TTL_MS = 30 * 60 * 1000
export const MLOL_ERROR_CACHE_TTL_MS = 60 * 1000
export const MLOL_REQUEST_SPACING_MS = 300
export const MLOL_LOOKUP_CONCURRENCY = 2
export const MLOL_LOOKUP_MAX_ATTEMPTS = 2

export interface MlolLookupTarget {
  puuid: string
  riotId: string
}

interface CachedProfile {
  profile: MlolPlayerProfileSnapshot
  expiresAt: number
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms))
}

/**
 * 掌盟玩家资料加载器：并发队列、请求间隔、按 Riot ID 缓存（含负面结果），
 * 把性别 / IP 属地快照写入 main state（key 为 puuid）。
 */
export class MlolProfileLoader {
  private readonly _cache = new Map<string, CachedProfile>()
  private readonly _pendingPuuids = new Set<string>()
  private readonly _queue: MlolLookupTarget[] = []
  private _activeWorkers = 0

  constructor(
    private readonly _context: MlolMainContext,
    private readonly _account: MlolAccountController
  ) {}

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
    await sleep(MLOL_REQUEST_SPACING_MS)

    let snapshot: MlolPlayerProfileSnapshot | null = null

    for (let attempt = 1; attempt <= MLOL_LOOKUP_MAX_ATTEMPTS; attempt++) {
      snapshot = await this._attemptLookup(target)

      if (snapshot.status !== 'error' || attempt >= MLOL_LOOKUP_MAX_ATTEMPTS) {
        break
      }

      this._context.logger.debug(
        `掌盟资料查询重试（第 ${attempt + 1} 次）：${target.riotId}，原因：${snapshot.message ?? '未知'}`
      )
      await sleep(MLOL_REQUEST_SPACING_MS)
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
      const candidates = await this._account.api.searchPlayer(target.riotId, cookie)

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
      const status = error.isAuthError ? 'auth_error' : error.isHiddenError ? 'hidden' : 'error'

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
