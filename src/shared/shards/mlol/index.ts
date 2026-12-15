export interface MlolSettingsData {
  /**
   * 在玩家卡片上显示掌盟性别 / IP 属地标签
   */
  showPlayerCardTag: boolean

  /**
   * 进入选人或对局后，自动查询当前 10 名玩家的掌盟资料；
   * 关闭时可在玩家卡片上手动触发单个玩家的查询
   */
  autoLookup: boolean
}

export function createDefaultMlolSettings(): MlolSettingsData {
  return {
    showPlayerCardTag: true,
    autoLookup: false
  }
}

export type MlolPlayerLookupStatus =
  'pending' | 'ok' | 'not_found' | 'ambiguous' | 'hidden' | 'rate_limited' | 'auth_error' | 'error'

export interface MlolPlayerProfileSnapshot {
  puuid: string

  /**
   * 查询时使用的游戏内玩家 ID（Riot ID，形如 昵称#12345）
   */
  riotId: string

  status: MlolPlayerLookupStatus
  message?: string
  matchedNickname?: string

  /**
   * 掌盟昵称
   */
  mlolNickname?: string

  areaName?: string

  /**
   * 0 未设置 / 1 男 / 2 女
   */
  gender?: number | null

  /**
   * gender_hide=1 时掌盟不展示性别
   */
  genderHidden?: boolean

  /**
   * IP 属地（省级，如“广东”）
   */
  ipLocation?: string
  ipUpdateTs?: number | null

  /**
   * 查询完成时间（毫秒时间戳）
   */
  updatedAt: number
}

export interface MlolAccountStatus {
  loggedIn: boolean
  userId: string
  mode: 'qq' | ''
}
