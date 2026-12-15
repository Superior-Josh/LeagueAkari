import type { MlolPlayerProfileSnapshot } from '@shared/shards/mlol'
import type { VNode } from 'vue'

import type { PlayerCardTagContext, PlayerCardTagDefinition, PlayerCardTagPopover } from '../types'

const TAG_CLASS = 'rounded-xs px-1 py-0.5 text-[11px] leading-[11px]'
const OK_TAG_CLASS = 'bg-[#2c5f8a] text-white'
const MUTED_TAG_CLASS = 'bg-white/10 text-white/55'
const CLICKABLE_TAG_CLASS =
  'm-0 inline-flex cursor-pointer appearance-none items-center rounded-xs border-0 bg-white/10 px-1 py-0.5 font-[inherit] text-[11px] leading-[11px] text-white/65 transition hover:bg-white/20 hover:text-white focus-visible:outline-1 focus-visible:outline-white/70'

const STATUS_LABEL_KEY: Record<Exclude<MlolPlayerProfileSnapshot['status'], 'ok'>, string> = {
  pending: 'ongoingGame.playerCard.mlol.status.pending',
  not_found: 'ongoingGame.playerCard.mlol.status.notFound',
  ambiguous: 'ongoingGame.playerCard.mlol.status.ambiguous',
  hidden: 'ongoingGame.playerCard.mlol.status.hidden',
  rate_limited: 'ongoingGame.playerCard.mlol.status.rateLimited',
  error: 'ongoingGame.playerCard.mlol.status.error',
  auth_error: 'ongoingGame.playerCard.mlol.status.authError'
}

function renderStatusPopover(
  ctx: PlayerCardTagContext,
  profile: MlolPlayerProfileSnapshot,
  labelKey: string
): VNode {
  return (
    <div class="max-w-60 text-xs leading-5">
      <div class="font-bold">{ctx.t('ongoingGame.playerCard.mlol.popoverTitle')}</div>
      <div>{ctx.t(labelKey)}</div>
      {profile.message ? <div class="text-la-fg/60 mt-1">{profile.message}</div> : null}
    </div>
  )
}

function getGenderLabelKey(profile: MlolPlayerProfileSnapshot) {
  if (profile.genderHidden) {
    return 'hidden'
  }

  switch (profile.gender) {
    case 1:
      return 'male'
    case 2:
      return 'female'
    case 0:
      return 'unset'
    default:
      return 'unknown'
  }
}

function getGenderText(ctx: PlayerCardTagContext, profile: MlolPlayerProfileSnapshot) {
  return ctx.t(`ongoingGame.playerCard.mlol.gender.${getGenderLabelKey(profile)}`)
}

function renderMlolPopover(
  ctx: PlayerCardTagContext,
  profile: MlolPlayerProfileSnapshot,
  genderText: string,
  location: string
): VNode {
  return (
    <div class="max-w-60 text-xs leading-5">
      <div class="font-bold">{ctx.t('ongoingGame.playerCard.mlol.popoverTitle')}</div>
      <div>{ctx.t('ongoingGame.playerCard.mlol.popoverGender', { gender: genderText })}</div>
      {location ? (
        <div>{ctx.t('ongoingGame.playerCard.mlol.popoverLocation', { location })}</div>
      ) : null}
      {profile.mlolNickname ? (
        <div>
          {ctx.t('ongoingGame.playerCard.mlol.popoverNickname', { nickname: profile.mlolNickname })}
        </div>
      ) : null}
      {profile.areaName ? (
        <div>{ctx.t('ongoingGame.playerCard.mlol.popoverArea', { area: profile.areaName })}</div>
      ) : null}
      <div class="text-la-fg/55 mt-1">{ctx.t('ongoingGame.playerCard.mlol.popoverSource')}</div>
    </div>
  )
}

function buildPopover(content: VNode): PlayerCardTagPopover {
  return { content }
}

export const MLOL_TAG: PlayerCardTagDefinition = {
  id: 'mlol-profile',
  render: (ctx) => {
    if (!ctx.mlolTagEnabled) {
      return null
    }

    const profile = ctx.mlolProfile

    if (!profile) {
      return {
        label: (
          <button
            type="button"
            class={CLICKABLE_TAG_CLASS}
            onClick={(event: MouseEvent) => {
              event.stopPropagation()
              ctx.lookupMlolProfile(false)
            }}
          >
            {ctx.t('ongoingGame.playerCard.mlol.manualLookup')}
          </button>
        )
      }
    }

    if (profile.status !== 'ok') {
      const labelKey = STATUS_LABEL_KEY[profile.status]
      const popover = buildPopover(renderStatusPopover(ctx, profile, labelKey))

      if (profile.status === 'pending') {
        return {
          label: <div class={[TAG_CLASS, MUTED_TAG_CLASS]}>{ctx.t(labelKey)}</div>,
          popover
        }
      }

      return {
        label: (
          <button
            type="button"
            class={CLICKABLE_TAG_CLASS}
            onClick={(event: MouseEvent) => {
              event.stopPropagation()
              ctx.lookupMlolProfile(true)
            }}
          >
            {ctx.t(labelKey)}
          </button>
        ),
        popover
      }
    }

    const genderText = getGenderText(ctx, profile)
    const location = profile.ipLocation?.trim() ?? ''
    const labelText = location
      ? ctx.t('ongoingGame.playerCard.mlol.tagLabel', { gender: genderText, location })
      : ctx.t('ongoingGame.playerCard.mlol.tagLabelWithoutLocation', { gender: genderText })

    return {
      label: <div class={[TAG_CLASS, OK_TAG_CLASS]}>{labelText}</div>,
      popover: buildPopover(renderMlolPopover(ctx, profile, genderText, location))
    }
  }
}
