import type { MlolPlayerProfileSnapshot } from '@shared/shards/mlol'
import type { VNode } from 'vue'

import type { PlayerCardTagContext, PlayerCardTagDefinition, PlayerCardTagPopover } from '../types'

const TAG_CLASS = 'rounded-xs px-1 py-0.5 text-[11px] leading-[11px]'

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
    const profile = ctx.mlolProfile

    if (!ctx.mlolTagEnabled || !profile || profile.status !== 'ok') {
      return null
    }

    const genderText = getGenderText(ctx, profile)
    const location = profile.ipLocation?.trim() ?? ''
    const labelText = location
      ? ctx.t('ongoingGame.playerCard.mlol.tagLabel', { gender: genderText, location })
      : ctx.t('ongoingGame.playerCard.mlol.tagLabelWithoutLocation', { gender: genderText })

    return {
      label: <div class={[TAG_CLASS, 'bg-[#2c5f8a] text-white']}>{labelText}</div>,
      popover: buildPopover(renderMlolPopover(ctx, profile, genderText, location))
    }
  }
}
