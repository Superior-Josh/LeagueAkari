import { createDefaultOngoingGamePanelPlayerCardTagSettings } from '@shared/shards/ongoing-game/settings'
import { describe, expect, it, vi } from 'vitest'
import { isVNode } from 'vue'

import type { PlayerCardTagContext } from '../types'
import { MLOL_TAG } from './mlol'

function collectText(value: unknown): string {
  if (Array.isArray(value)) {
    return value.map(collectText).join('')
  }

  if (isVNode(value)) {
    return collectText(value.children)
  }

  if (typeof value === 'string' || typeof value === 'number') {
    return String(value)
  }

  return ''
}

const createContext = (overrides: Partial<PlayerCardTagContext> = {}): PlayerCardTagContext => ({
  puuid: 'player-1',
  selfPuuid: 'player-2',
  settings: createDefaultOngoingGamePanelPlayerCardTagSettings(),
  analysis: null,
  summoners: {},
  savedInfo: null,
  cachedGames: {},
  matchHistory: {},
  mlolProfile: null,
  mlolTagEnabled: true,
  lookupMlolProfile: vi.fn(),
  isStandaloneOngoingGameWindow: false,
  locale: 'zh-CN',
  t: ((key: string) => key) as PlayerCardTagContext['t'],
  masked: (text: string) => text,
  navigateToSummonerByPuuid: () => {},
  previewEncounteredGame: () => {},
  ...overrides
})

describe('mlol player card tag', () => {
  it('renders nothing when the mlol tag setting is disabled', () => {
    expect(MLOL_TAG.render(createContext({ mlolTagEnabled: false }))).toBeNull()
  })

  it('shows a clickable manual lookup chip when there is no profile yet', () => {
    const lookupMlolProfile = vi.fn()
    const rendered = MLOL_TAG.render(createContext({ lookupMlolProfile }))
    const label = rendered!.label

    expect(isVNode(label)).toBe(true)
    expect(collectText(label)).toBe('ongoingGame.playerCard.mlol.manualLookup')

    const stopPropagation = vi.fn()
    const onClick = label.props?.onClick as (event: MouseEvent) => void
    onClick({ stopPropagation } as unknown as MouseEvent)

    expect(lookupMlolProfile).toHaveBeenCalledWith(false)
    expect(stopPropagation).toHaveBeenCalled()
  })

  it('does not make the pending status clickable', () => {
    const rendered = MLOL_TAG.render(
      createContext({
        mlolProfile: {
          puuid: 'player-1',
          riotId: 'A#11111',
          status: 'pending',
          updatedAt: 0
        }
      })
    )

    expect(rendered!.label.props?.onClick).toBeUndefined()
    expect(collectText(rendered!.label)).toBe('ongoingGame.playerCard.mlol.status.pending')
  })

  it('allows retrying a failed status by clicking the tag', () => {
    const lookupMlolProfile = vi.fn()
    const rendered = MLOL_TAG.render(
      createContext({
        lookupMlolProfile,
        mlolProfile: {
          puuid: 'player-1',
          riotId: 'A#11111',
          status: 'error',
          message: 'boom',
          updatedAt: 0
        }
      })
    )

    const onClick = rendered!.label.props?.onClick as (event: MouseEvent) => void
    onClick({ stopPropagation: vi.fn() } as unknown as MouseEvent)

    expect(lookupMlolProfile).toHaveBeenCalledWith(true)
  })

  it('renders gender and IP location when the lookup succeeded', () => {
    const rendered = MLOL_TAG.render(
      createContext({
        mlolProfile: {
          puuid: 'player-1',
          riotId: 'A#11111',
          status: 'ok',
          gender: 2,
          genderHidden: false,
          ipLocation: '广东',
          updatedAt: 0
        }
      })
    )

    expect(collectText(rendered!.label)).toBe('ongoingGame.playerCard.mlol.tagLabel')
    expect(rendered!.popover).toBeDefined()
  })
})
