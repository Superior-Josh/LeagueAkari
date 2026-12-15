import {
  MlolApiError,
  type MlolPlayerCandidate,
  type MlolUserProfile,
  getCookieValue,
  pickCandidate
} from '@shared/http-api-axios-helper/mlol'
import type { MlolPlayerProfileSnapshot } from '@shared/shards/mlol'

import type { MlolAccountController } from './account-controller'
import type { MlolMainContext } from './context'

export const MLOL_PROFILE_CACHE_TTL_MS = 6 * 60 * 60 * 1000
export const MLOL_REQUEST_SPACING_MS = 650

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
 * 掌盟玩家资料加载器：串行排队、请求间隔、按 Riot ID 缓存，
 * 把性别 / IP 属地快照写入 main state（key 为 puuid）。
 */
export class MlolProfileLoader {
  private readonly _cache = new Map<string, CachedProfile>()
  private readonly _pendingPuuids = new Set<string>()
  private _chain: Promise<void> = Promise.resolve()

  constructor(
    private readonly _context: MlolMainContext,
    private readonly _account: MlolAccountController
  ) {}

  /**
   * 为当前对局玩家排队查询；已缓存且未过期的直接复用
   */
  schedule(targets: MlolLookupTarget[], options: { force?: boolean } = {}) {
    const force = options.force ?? false

    for (const target of targets) {
      if (!target.riotId) {
        this._writeSnapshot({
          ...target,
          status: 'error',
          message: '无法获取该玩家的 Riot ID',
          updatedAt: Date.now()
        })
        continue
      }

      const key = target.riotId.trim().toLowerCase()
      const cached = this._cache.get(key)

      if (!force && cached && cached.expiresAt > Date.now()) {
        this._writeSnapshot({
          ...cached.profile,
          puuid: target.puuid,
          riotId: target.riotId
        })
        continue
      }

      if (this._pendingPuuids.has(target.puuid)) {
        continue
      }

      this._pendingPuuids.add(target.puuid)
      this._chain = this._chain
        .then(() => this._lookup(target))
        .catch((error) => {
          this._context.logger.error('掌盟资料查询队列异常', error)
        })
    }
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

  private async _lookup(target: MlolLookupTarget) {
    try {
      await sleep(MLOL_REQUEST_SPACING_MS)

      const cookie = await this._account.getCookieHeader()

      if (!cookie) {
        this._writeSnapshot({
          ...target,
          status: 'auth_error',
          message: '掌盟账号未登录',
          updatedAt: Date.now()
        })
        return
      }

      const operatorUuid = getCookieValue(cookie, 'userId') ?? this._context.state.userId
      let snapshot: MlolPlayerProfileSnapshot

      try {
        const candidates = await this._account.api.searchPlayer(target.riotId, cookie)

        if (candidates.length === 0) {
          snapshot = {
            ...target,
            status: 'not_found',
            message: '掌盟搜不到该玩家',
            updatedAt: Date.now()
          }
        } else {
          const picked = pickCandidate(candidates, target.riotId)

          if (!picked) {
            snapshot = {
              ...target,
              status: 'ambiguous',
              message: `匹配到 ${candidates.length} 个候选，无法唯一确定`,
              updatedAt: Date.now()
            }
          } else {
            const profile = await this._account.api.queryUserProfile(
              picked.userId,
              picked.scene,
              cookie,
              operatorUuid
            )

            snapshot = this._toOkSnapshot(target, picked, profile)
          }
        }
      } catch (error) {
        snapshot = this._toErrorSnapshot(target, error)

        if (snapshot.status === 'auth_error') {
          this._account.expire(snapshot.message ?? '登录态失效')
        }
      }

      this._writeSnapshot(snapshot)

      if (snapshot.status === 'ok') {
        const key = target.riotId.trim().toLowerCase()

        this._cache.set(key, {
          profile: snapshot,
          expiresAt: Date.now() + MLOL_PROFILE_CACHE_TTL_MS
        })
      }
    } finally {
      this._pendingPuuids.delete(target.puuid)
    }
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
