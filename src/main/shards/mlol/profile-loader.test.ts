import {
  MlolApiError,
  type MlolPlayerCandidate,
  type MlolUserProfile
} from '@shared/http-api-axios-helper/mlol'
import type { MlolPlayerLookupStatus } from '@shared/shards/mlol'
import { makeAutoObservable, observableShallow, reaction, runInAction } from 'mobx'
import { describe, expect, it, vi } from 'vitest'

import type { MlolAccountController } from './account-controller'
import type { MlolMainContext } from './context'
import type { MlolPersistedCacheEntry, MlolProfileCacheStore } from './profile-cache-store'
import {
  type MlolLookupTarget,
  MlolProfileLoader,
  type MlolProfileLoaderOptions
} from './profile-loader'
import { MlolState } from './state'

interface FakeSummoner {
  gameName: string
  tagLine: string
  displayName: string
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function createFakeOngoingGame(teams: Record<string, string[]>) {
  return makeAutoObservable(
    {
      teams,
      summoner: {} as Record<string, FakeSummoner>
    },
    {
      summoner: observableShallow
    }
  )
}

function createRateLimitError() {
  return new MlolApiError(
    '掌盟搜索被限流（/go/customize_search/search_type_keyword: 操作太频繁，请稍后再试）',
    undefined,
    { result: 0, errMsg: 'search limit', msg: '操作太频繁，请稍后再试' }
  )
}

function createFakeAccount(
  resolve: (keyword: string) => MlolUserProfile | null,
  options: { failSearchOnce?: boolean; rateLimitTimes?: number } = {}
) {
  let searchFailuresLeft = options.failSearchOnce ? 1 : 0
  let rateLimitLeft = options.rateLimitTimes ?? 0

  const searchPlayer = vi.fn(async (keyword: string): Promise<MlolPlayerCandidate[]> => {
    if (rateLimitLeft > 0) {
      rateLimitLeft--
      throw createRateLimitError()
    }

    if (searchFailuresLeft > 0) {
      searchFailuresLeft--
      throw new Error('boom')
    }

    if (!resolve(keyword)) {
      return []
    }

    return [
      {
        userId: `u-${keyword}`,
        scene: 'scene',
        regionId: 1,
        nickname: keyword,
        accountName: '掌盟昵称',
        areaName: '艾欧尼亚',
        avatarUrl: '',
        rankTag: '',
        searchGender: 1
      }
    ]
  })

  const queryUserProfile = vi.fn(async (uuid: string): Promise<MlolUserProfile> => {
    const profile = resolve(uuid.replace(/^u-/, ''))

    if (!profile) {
      throw new Error('unexpected profile lookup')
    }

    return profile
  })

  const account = {
    api: { searchPlayer, queryUserProfile },
    getCookieHeader: async () => 'clientType=9; userId=self;',
    expire: vi.fn()
  } as unknown as MlolAccountController

  return { account, searchPlayer, queryUserProfile }
}

const FAST_LOADER_OPTIONS: MlolProfileLoaderOptions = {
  requestSpacingMs: 5,
  searchMinIntervalMs: 5,
  rateLimitBackoffBaseMs: 20,
  rateLimitBackoffMaxMs: 60
}

function createLoader(
  ongoingGame: ReturnType<typeof createFakeOngoingGame>,
  account: MlolAccountController,
  options: MlolProfileLoaderOptions = {}
) {
  const state = new MlolState()
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
  const context = {
    logger,
    ongoingGame: { state: ongoingGame },
    state
  } as unknown as MlolMainContext

  const loader = new MlolProfileLoader(context, account, { ...FAST_LOADER_OPTIONS, ...options })

  // 模拟 MlolMain 的 reaction + _syncTargets
  const collect = (): MlolLookupTarget[] => {
    const { teams, summoner } = ongoingGame
    const seen = new Set<string>()
    const targets: MlolLookupTarget[] = []

    for (const puuids of Object.values(teams)) {
      for (const puuid of puuids) {
        if (seen.has(puuid)) {
          continue
        }

        seen.add(puuid)

        const info = summoner[puuid]
        const id = info ? `${info.gameName}#${info.tagLine}` : ''

        targets.push({ puuid, riotId: id })
      }
    }

    return targets
  }

  const sync = () => {
    const targets = collect()

    state.retainProfiles(targets.map((target) => target.puuid))

    if (targets.length === 0) {
      return
    }

    loader.schedule(targets)
  }

  const dispose = reaction(
    () =>
      collect()
        .map((target) => `${target.puuid}|${target.riotId}`)
        .join('\n'),
    () => sync(),
    { fireImmediately: true }
  )

  return { loader, state, logger, dispose, sync }
}

async function waitForStatuses(
  state: MlolState,
  puuids: string[],
  statuses: MlolPlayerLookupStatus[],
  timeoutMs = 8_000
) {
  const startedAt = Date.now()

  while (Date.now() - startedAt < timeoutMs) {
    const current = puuids.map((puuid) => state.profiles[puuid]?.status)

    if (puuids.every((_, index) => current[index] === statuses[index])) {
      return
    }

    await sleep(20)
  }
}

async function waitForCondition(predicate: () => boolean, timeoutMs = 3_000) {
  const startedAt = Date.now()

  while (!predicate() && Date.now() - startedAt < timeoutMs) {
    await sleep(10)
  }
}

function fillSummoners(
  ongoingGame: ReturnType<typeof createFakeOngoingGame>,
  puuids: string[],
  riotIds: string[]
) {
  puuids.forEach((puuid, index) => {
    const [gameName, tagLine] = riotIds[index].split('#')

    runInAction(() => {
      ongoingGame.summoner[puuid] = { gameName, tagLine, displayName: gameName }
    })
  })
}

const PUUIDS = Array.from({ length: 10 }, (_, index) => `puuid-${index + 1}`)
const RIOT_IDS = Array.from({ length: 10 }, (_, index) => `玩家${index + 1}#${10000 + index}`)

function profileFor(keyword: string): MlolUserProfile | null {
  const index = RIOT_IDS.indexOf(keyword)

  if (index < 0) {
    return null
  }

  return {
    uuid: `u-${keyword}`,
    nickName: `掌盟${index + 1}`,
    gameNickName: keyword,
    gender: index % 2 === 0 ? 1 : 2,
    genderHidden: false,
    ipLocation: '广东',
    ipUpdateTs: 1700000000,
    raw: {}
  }
}

describe('MlolProfileLoader', () => {
  it('shows pending while queued and resolves every player when summoners arrive incrementally', async () => {
    const ongoingGame = createFakeOngoingGame({
      'TEAM-100': PUUIDS.slice(0, 5),
      'TEAM-200': PUUIDS.slice(5)
    })
    const { account } = createFakeAccount(profileFor)
    const { state, dispose } = createLoader(ongoingGame, account)

    try {
      fillSummoners(ongoingGame, PUUIDS.slice(0, 2), RIOT_IDS.slice(0, 2))

      // 同步写入 pending 快照，界面立刻能看到「查询中」
      expect(state.profiles[PUUIDS[0]]?.status).toBe('pending')

      for (let i = 2; i < PUUIDS.length; i++) {
        fillSummoners(ongoingGame, [PUUIDS[i]], [RIOT_IDS[i]])
        await sleep(10)
      }

      await waitForStatuses(state, PUUIDS, Array(10).fill('ok'))

      expect(PUUIDS.map((puuid) => state.profiles[puuid]?.status)).toEqual(Array(10).fill('ok'))
    } finally {
      dispose()
    }
  }, 20_000)

  it('keeps resolved profiles when teams briefly become empty then come back', async () => {
    const teams = {
      'TEAM-100': PUUIDS.slice(0, 5),
      'TEAM-200': PUUIDS.slice(5)
    }
    const ongoingGame = createFakeOngoingGame({ ...teams })

    fillSummoners(ongoingGame, PUUIDS, RIOT_IDS)

    const { account } = createFakeAccount(profileFor)
    const { state, dispose } = createLoader(ongoingGame, account)

    try {
      await waitForStatuses(state, PUUIDS, Array(10).fill('ok'))

      runInAction(() => {
        ongoingGame.teams = {}
      })
      await sleep(2)

      runInAction(() => {
        ongoingGame.teams = { ...teams }
      })

      await waitForStatuses(state, PUUIDS, Array(10).fill('ok'))
      expect(PUUIDS.map((puuid) => state.profiles[puuid]?.status)).toEqual(Array(10).fill('ok'))
    } finally {
      dispose()
    }
  }, 20_000)

  it('caches not_found results so repeated syncs do not re-query within the TTL', async () => {
    const ongoingGame = createFakeOngoingGame({ 'TEAM-100': ['p-miss'] })

    fillSummoners(ongoingGame, ['p-miss'], ['查无此人#12345'])

    const { account, searchPlayer } = createFakeAccount(() => null)
    const { state, dispose, sync } = createLoader(ongoingGame, account)

    try {
      await waitForStatuses(state, ['p-miss'], ['not_found'])
      expect(searchPlayer).toHaveBeenCalledTimes(1)

      sync()
      await sleep(200)

      expect(searchPlayer).toHaveBeenCalledTimes(1)
      expect(state.profiles['p-miss']?.status).toBe('not_found')
    } finally {
      dispose()
    }
  }, 10_000)

  it('retries a failed lookup once before giving up', async () => {
    const ongoingGame = createFakeOngoingGame({ 'TEAM-100': ['p-retry'] })

    fillSummoners(ongoingGame, ['p-retry'], [RIOT_IDS[0]])

    const { account, searchPlayer } = createFakeAccount(profileFor, { failSearchOnce: true })
    const { state, dispose } = createLoader(ongoingGame, account)

    try {
      await waitForStatuses(state, ['p-retry'], ['ok'])

      expect(searchPlayer).toHaveBeenCalledTimes(2)
      expect(state.profiles['p-retry']?.status).toBe('ok')
    } finally {
      dispose()
    }
  }, 10_000)

  it('reuses persisted cache entries across loader instances without searching again', async () => {
    const persisted = new Map<string, MlolPersistedCacheEntry>()
    const cacheStore = {
      load: vi.fn(() => new Map(persisted)),
      save: vi.fn((entries: Map<string, MlolPersistedCacheEntry>) => {
        persisted.clear()
        for (const [key, entry] of entries) {
          persisted.set(key, entry)
        }
      })
    } as unknown as MlolProfileCacheStore

    const firstGame = createFakeOngoingGame({ 'TEAM-100': ['p-cache'] })
    fillSummoners(firstGame, ['p-cache'], [RIOT_IDS[0]])

    const firstAccount = createFakeAccount(profileFor)
    const firstLoader = createLoader(firstGame, firstAccount.account, {
      cachePersistence: cacheStore
    })

    try {
      await waitForStatuses(firstLoader.state, ['p-cache'], ['ok'])
      firstLoader.loader.flushPersistence()

      expect(cacheStore.save).toHaveBeenCalled()
      expect(persisted.size).toBe(1)
    } finally {
      firstLoader.dispose()
    }

    // 新的 loader 实例（模拟应用重启）应直接命中持久化缓存
    const secondGame = createFakeOngoingGame({ 'TEAM-100': ['p-cache'] })
    fillSummoners(secondGame, ['p-cache'], [RIOT_IDS[0]])

    const secondAccount = createFakeAccount(profileFor)
    const secondLoader = createLoader(secondGame, secondAccount.account, {
      cachePersistence: cacheStore
    })

    try {
      await waitForStatuses(secondLoader.state, ['p-cache'], ['ok'])

      expect(secondAccount.searchPlayer).not.toHaveBeenCalled()
      expect(secondLoader.state.profiles['p-cache']).toMatchObject({
        status: 'ok',
        ipLocation: '广东',
        gender: 1
      })
    } finally {
      secondLoader.dispose()
    }
  }, 10_000)

  it('marks a rate limited search as rate_limited and retries after cooldown until it succeeds', async () => {
    const ongoingGame = createFakeOngoingGame({ 'TEAM-100': ['p-rl'] })

    fillSummoners(ongoingGame, ['p-rl'], [RIOT_IDS[0]])

    const { account, searchPlayer } = createFakeAccount(profileFor, { rateLimitTimes: 1 })
    const { state, dispose } = createLoader(ongoingGame, account)

    expect(state.profiles['p-rl']?.status).toBe('pending')

    const seenStatuses: MlolPlayerLookupStatus[] = []
    const originalSetProfile = state.setProfile.bind(state)
    vi.spyOn(state, 'setProfile').mockImplementation((puuid, snapshot) => {
      seenStatuses.push(snapshot.status)
      originalSetProfile(puuid, snapshot)
    })

    try {
      await waitForStatuses(state, ['p-rl'], ['ok'])

      expect(searchPlayer).toHaveBeenCalledTimes(2)
      expect(state.profiles['p-rl']?.status).toBe('ok')
      expect(seenStatuses).toContain('rate_limited')
      expect(seenStatuses).not.toContain('not_found')
      expect(seenStatuses[seenStatuses.length - 1]).toBe('ok')
    } finally {
      dispose()
    }
  }, 10_000)

  it('keeps rate_limited as the final status without caching it as not_found', async () => {
    const ongoingGame = createFakeOngoingGame({ 'TEAM-100': ['p-rl-persist'] })

    fillSummoners(ongoingGame, ['p-rl-persist'], [RIOT_IDS[0]])

    const { account, searchPlayer } = createFakeAccount(profileFor, {
      rateLimitTimes: Number.POSITIVE_INFINITY
    })
    const { state, logger, dispose, sync } = createLoader(ongoingGame, account, {
      lookupMaxAttempts: 2
    })

    try {
      await waitForCondition(
        () =>
          searchPlayer.mock.calls.length >= 2 &&
          state.profiles['p-rl-persist']?.status === 'rate_limited'
      )

      expect(searchPlayer).toHaveBeenCalledTimes(2)
      expect(state.profiles['p-rl-persist']?.status).toBe('rate_limited')
      expect(
        logger.warn.mock.calls.some(([message]) => String(message).includes('掌盟搜索被限流'))
      ).toBe(true)

      // 限流结果不进缓存，重新同步会再次尝试搜索
      await sleep(30)
      sync()
      await waitForCondition(() => searchPlayer.mock.calls.length > 2, 2_000)

      expect(searchPlayer.mock.calls.length).toBeGreaterThan(2)
    } finally {
      dispose()
    }
  }, 10_000)
})
