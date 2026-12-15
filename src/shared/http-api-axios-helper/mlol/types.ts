import type { HttpApiRequestOptions } from '@shared/http-api-axios-helper/request-options'

/**
 * 掌上英雄联盟（掌盟）接口
 *
 * - 搜索: GET  /go/customize_search/search_type_keyword
 * - 资料: POST /go/user_profile/query/user （gender / gender_hide / latestLocation）
 * - 登录: POST /go/auth/login_by_qq （QQ OAuth 的 openid + access_token → 掌盟会话）
 * - 续期: POST /go/auth/refresh_client_ticket, POST /go/auth/get_web_ticket
 *
 * 所有 /go/* 业务接口都要求登录态，通过 Cookie 头传递；未登录时返回
 * { result: 1001, msg: "登录态失效，请重新登录" }。
 */
export const MLOL_BASE_URL = 'https://mlol.qt.qq.com'
export const MLOL_USER_AGENT = 'lolapp/12.8.1 (Android)'

/** QQ 开放平台里掌盟（com.tencent.qt.qtl）的 appid */
export const MLOL_QQ_APP_ID = '100543809'

export interface MlolRequestOptions extends HttpApiRequestOptions {}

export interface MlolEnvelope<T = unknown> {
  result?: number
  code?: number
  msg?: string
  errMsg?: string
  err_msg?: string
  data?: T
}

/** 掌盟登录态（QQ OAuth 换来的票据） */
export interface MlolQqSession {
  openid: string
  accessToken: string

  /** 掌盟用户 uuid */
  userId: string
  uin: string

  /** 长期票 */
  ct: string
  ctt?: string

  /** web ticket，写入 Cookie 的 tid */
  wt: string
  sk?: string

  /** 距下次续期的毫秒时间戳，0 表示不续期 */
  ctRefreshAt: number
  wtRefreshAt: number
}

export interface MlolSearchUser {
  userId?: string
  userName?: string
  userDesc?: string
  userGender?: number
  userIcon?: string
  lolIntent?: string
  userAppNum?: string
  isOnline?: boolean
  tag?: Array<{ name?: string }> | null
  [key: string]: unknown
}

export interface MlolPlayerCandidate {
  /** 掌盟用户 uuid，资料接口用这个 */
  userId: string

  /** lolIntent 里的 scene */
  scene: string
  regionId: number

  /** 游戏昵称（来自 userDesc 的“游戏昵称：”） */
  nickname: string

  /** 掌盟昵称 */
  accountName: string

  /** 大区名称（userDesc 的“|”前一段） */
  areaName: string
  avatarUrl: string
  rankTag: string

  /** 搜索接口自带的性别字段（0 未知 / 1 男 / 2 女） */
  searchGender: number
}

export interface MlolUserProfile {
  uuid: string

  /** 掌盟昵称 */
  nickName: string

  /** 游戏昵称 */
  gameNickName: string

  /** 0 未设置 / 1 男 / 2 女，其它值原样保留 */
  gender: number | null

  /** gender_hide=1 时掌盟不展示性别 */
  genderHidden: boolean

  /** IP 属地（省级，如“广东”） */
  ipLocation: string
  ipUpdateTs: number | null
  raw: Record<string, unknown>
}

export interface MlolLoginByQqParams {
  openid: string
  accessToken: string

  /**
   * QIMEI36 设备指纹（mcode）。2026-12 实测传空串可以登录成功，
   * 这里不伪造设备指纹。
   */
  mcode?: string
  deviceModel?: string
}

export interface MlolTicketResult {
  value: string
  refreshSpanSeconds: number
}

export class MlolApiError extends Error {
  constructor(
    message: string,
    public readonly result?: number,
    public readonly raw?: unknown
  ) {
    super(message)
    this.name = 'MlolApiError'
  }

  /** 登录态失效（需要重新登录或更换 Cookie） */
  get isAuthError() {
    return this.result === 1001 || /登录态|userid empty/i.test(this.message)
  }

  /** 对方隐藏战绩 / 未授权 */
  get isHiddenError() {
    return this.result === 100
  }

  /**
   * 掌盟搜索被限流。此时接口的 result 仍为 0，只会带
   * errMsg: "search limit" / msg: "操作太频繁，请稍后再试"
   */
  get isRateLimit() {
    return /search limit|操作太频繁|稍后再试/i.test(this.message)
  }
}
