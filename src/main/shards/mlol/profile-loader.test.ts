import type { MlolPlayerCandidate, MlolUserProfile } from '@shared/http-api-axios-helper/mlol'
import type { MlolPlayerLookupStatus } from '@shared/shards/mlol'
import { makeAutoObservable, observableShallow, reaction, runInAction } from 'mobx'
import { describe, expect, it, vi } from 'vitest'

import type { MlolAccountController } from './account-controller'
import type { MlolMainContext } from './context'
import { type MlolLookupTarget, MlolProfileLoader } from './profile-loader'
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

function createFakeAccount(
  resolve: (keyword: string) => MlolUserProfile | null,
  options: { failSearchOnce?: boolean } = {}
) {
  let searchFailuresLeft = options.failSearchOnce ? 1 : 0

  const searchPlayer = vi.fn(async (keyword: string): Promise<MlolPlayerCandidate[]> => {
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

function createLoader(
  ongoingGame: ReturnType<typeof createFakeOngoingGame>,
  account: MlolAccountController
) {
  const state = new MlolState()
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
  const context = {
    logger,
    ongoingGame: { state: ongoingGame },
    state
  } as unknown as MlolMainContext

  const loader = new MlolProfileLoader(context, account)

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
})
