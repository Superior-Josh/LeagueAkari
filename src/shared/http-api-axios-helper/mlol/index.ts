import { type AxiosInstance, type AxiosRequestConfig, isAxiosError } from 'axios'

import {
  MLOL_BASE_URL,
  MLOL_QQ_APP_ID,
  MLOL_USER_AGENT,
  MlolApiError,
  type MlolEnvelope,
  type MlolLoginByQqParams,
  type MlolPlayerCandidate,
  type MlolQqSession,
  type MlolRequestOptions,
  type MlolSearchUser,
  type MlolTicketResult,
  type MlolUserProfile
} from './types'

export * from './cookie'
export * from './types'

const QQ_OAUTH_AUTHORIZE_URL = 'https://openmobile.qq.com/oauth2.0/m_authorize'
const QQ_PACKAGE_NAME = 'com.tencent.qt.qtl'
const QQ_CERT_MD5 = '4fbb147f3a7bea78fb36cb38a63e92fb'
const QQ_SDK_VERSION = '3.5.17.lite'

const SEARCH_PATH = '/go/customize_search/search_type_keyword'
const PROFILE_PATH = '/go/user_profile/query/user'
const LOGIN_BY_QQ_PATH = '/go/auth/login_by_qq'
const REFRESH_CLIENT_TICKET_PATH = '/go/auth/refresh_client_ticket'
const GET_WEB_TICKET_PATH = '/go/auth/get_web_ticket'

function assertEnvelopeOk(env: MlolEnvelope, path: string) {
  const code = env.result ?? env.code
  const message = String(env.msg ?? env.errMsg ?? env.err_msg ?? '')

  // 搜索接口限流时 result 仍为 0、data 为空，只通过 errMsg / msg 提示
  if (/search limit|操作太频繁|稍后再试/i.test(message)) {
    throw new MlolApiError(
      `掌盟搜索被限流（${path}: ${message || 'search limit'}）`,
      undefined,
      env
    )
  }

  if (code === 0 || code === undefined) {
    return
  }

  if (code === 1001 || /登录态|userid empty/i.test(message)) {
    throw new MlolApiError(
      `掌盟登录态无效或已过期（${path}: ${message || 'cookie userid empty'}）`,
      code,
      env
    )
  }

  if (code === 100) {
    throw new MlolApiError(`掌盟返回：对方隐藏或未授权（${message || 'result=100'}）`, code, env)
  }

  throw new MlolApiError(`掌盟接口失败（${path}: result=${code} ${message}）`, code, env)
}

/** 从 userDesc（形如 "艾欧尼亚|游戏昵称：xxx#12345"）里拆出大区和游戏昵称 */
export function parseUserDesc(desc: string): { areaName: string; nickname: string } {
  const marker = '游戏昵称：'
  const idx = desc.indexOf(marker)
  const nickname = idx >= 0 ? desc.slice(idx + marker.length).trim() : ''
  const areaName = desc.split('|', 1)[0]?.trim() ?? ''

  return { areaName, nickname }
}

export function parseLolIntent(intent: string): {
  scene: string
  uuid: string
  regionId: number
} {
  const queryIndex = intent.indexOf('?')
  const params = new URLSearchParams(queryIndex >= 0 ? intent.slice(queryIndex + 1) : '')
  const scene = params.get('scene') ?? ''
  const uuid = params.get('uuid') ?? ''
  const regionId = Number.parseInt(params.get('regionId') ?? params.get('region') ?? '0', 10)

  return {
    scene,
    uuid,
    regionId: Number.isFinite(regionId) ? regionId : 0
  }
}

export function parseSearchResponse(
  env: MlolEnvelope<{ userList?: MlolSearchUser[] }>
): MlolPlayerCandidate[] {
  const list = env.data?.userList ?? []

  return list
    .map((item): MlolPlayerCandidate | null => {
      const intent = parseLolIntent(String(item.lolIntent ?? ''))
      const userId = String(item.userId ?? intent.uuid ?? '')

      if (!intent.scene || !userId) {
        return null
      }

      const { areaName, nickname } = parseUserDesc(String(item.userDesc ?? ''))
      const tag = Array.isArray(item.tag) ? item.tag[0] : undefined

      return {
        userId,
        scene: intent.scene,
        regionId: intent.regionId,
        nickname,
        accountName: String(item.userName ?? ''),
        areaName,
        avatarUrl: String(item.userIcon ?? ''),
        rankTag: String(tag?.name ?? ''),
        searchGender: Number(item.userGender ?? 0)
      }
    })
    .filter((candidate): candidate is MlolPlayerCandidate => candidate !== null)
}

/** 从搜索结果里选目标玩家：优先昵称完全匹配；只有一个候选时才允许回退 */
export function pickCandidate(
  candidates: MlolPlayerCandidate[],
  keyword: string
): MlolPlayerCandidate | null {
  const normalizedKeyword = keyword.trim().toLowerCase()
  const exact = candidates.find(
    (candidate) =>
      candidate.nickname.trim().toLowerCase() === normalizedKeyword ||
      candidate.accountName.trim().toLowerCase() === normalizedKeyword
  )

  if (exact) {
    return exact
  }

  return candidates.length === 1 ? candidates[0] : null
}

export function parseProfileResponse(env: MlolEnvelope<unknown>): MlolUserProfile | null {
  const data = env.data
  const datum = Array.isArray(data) ? data[0] : data

  if (!datum || typeof datum !== 'object') {
    return null
  }

  const record = datum as Record<string, unknown>
  const toNumber = (value: unknown): number | null => {
    if (value === null || value === undefined || value === '') {
      return null
    }

    const num = Number(value)

    return Number.isFinite(num) ? num : null
  }

  return {
    uuid: String(record.uuid ?? ''),
    nickName: String(record.nickName ?? ''),
    gameNickName: String(record.gameNickName ?? ''),
    gender: toNumber(record.gender),
    genderHidden: toNumber(record.gender_hide) === 1,
    ipLocation: String(record.latestLocation ?? ''),
    ipUpdateTs: toNumber(record.ip_update_ts),
    raw: record
  }
}

export function md5Hex(input: string): string {
  const bytes = new TextEncoder().encode(input)
  const shifts = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9,
    14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21
  ]
  const table = new Uint32Array(64)

  for (let i = 0; i < 64; i++) {
    table[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0
  }

  const msgLen = bytes.length
  const bitLen = BigInt(msgLen) * 8n
  const paddedLen = (((msgLen + 8) >> 6) + 1) << 6
  const buf = new Uint8Array(paddedLen)

  buf.set(bytes)
  buf[msgLen] = 0x80

  for (let i = 0; i < 8; i++) {
    buf[paddedLen - 8 + i] = Number((bitLen >> BigInt(8 * i)) & 0xffn)
  }

  let a0 = 0x67452301
  let b0 = 0xefcdab89
  let c0 = 0x98badcfe
  let d0 = 0x10325476

  const words = new Uint32Array(16)

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      const j = offset + i * 4
      words[i] = (buf[j] | (buf[j + 1] << 8) | (buf[j + 2] << 16) | (buf[j + 3] << 24)) >>> 0
    }

    let a = a0
    let b = b0
    let c = c0
    let d = d0

    for (let i = 0; i < 64; i++) {
      let f: number
      let g: number

      if (i < 16) {
        f = (b & c) | (~b & d)
        g = i
      } else if (i < 32) {
        f = (d & b) | (~d & c)
        g = (5 * i + 1) % 16
      } else if (i < 48) {
        f = b ^ c ^ d
        g = (3 * i + 5) % 16
      } else {
        f = c ^ (b | ~d)
        g = (7 * i) % 16
      }

      const temp = d
      d = c
      c = b

      const sum = (a + f + table[i] + words[g]) >>> 0
      const rotated = (sum << shifts[i]) | (sum >>> (32 - shifts[i]))

      b = (b + rotated) >>> 0
      a = temp
    }

    a0 = (a0 + a) >>> 0
    b0 = (b0 + b) >>> 0
    c0 = (c0 + c) >>> 0
    d0 = (d0 + d) >>> 0
  }

  const state = [a0, b0, c0, d0]
  const out = new Uint8Array(16)

  for (let index = 0; index < 4; index++) {
    const value = state[index]
    out[index * 4] = value & 0xff
    out[index * 4 + 1] = (value >>> 8) & 0xff
    out[index * 4 + 2] = (value >>> 16) & 0xff
    out[index * 4 + 3] = (value >>> 24) & 0xff
  }

  return Array.from(out, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export interface QqAuthorizeDevice {
  androidVersion?: string
  model?: string
  apiLevel?: number
}

/** 生成 QQ 授权链接；浏览器打开后用手机 QQ 扫码授权 */
export function buildQqAuthorizeUrl(
  device: QqAuthorizeDevice = {},
  now: number = Date.now()
): string {
  const ts = Math.floor(now / 1000)
  const sign = md5Hex(`${QQ_PACKAGE_NAME}_${QQ_CERT_MD5}_${ts}`)
  const params: Array<[string, string]> = [
    ['format', 'json'],
    ['status_os', device.androidVersion ?? '14'],
    ['status_machine', device.model ?? 'PJD110'],
    ['status_version', String(device.apiLevel ?? 34)],
    ['sdkv', QQ_SDK_VERSION],
    ['sdkp', 'a'],
    ['pf', 'openmobile_android'],
    ['isadd', '1'],
    ['scope', 'all'],
    ['client_id', MLOL_QQ_APP_ID],
    ['sign', sign],
    ['time', String(ts)],
    ['display', 'mobile'],
    ['response_type', 'token'],
    ['redirect_uri', 'auth://tauth.qq.com/'],
    ['cancel_display', '1'],
    ['switch', '1'],
    ['compat_v', '1'],
    ['show_download_ui', 'false'],
    ['style', 'qr']
  ]

  const query = params.map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&')

  return `${QQ_OAUTH_AUTHORIZE_URL}?${query}`
}

/** 从 QQ 授权回调链接里取 access_token / openid（fragment 或 query 均可） */
export function parseQqCallback(url: string): { accessToken: string; openid: string } {
  const trimmed = url.trim()
  const hashIndex = trimmed.indexOf('#')
  const queryIndex = trimmed.indexOf('?')
  const payload =
    hashIndex >= 0
      ? trimmed.slice(hashIndex + 1)
      : queryIndex >= 0
        ? trimmed.slice(queryIndex + 1)
        : ''

  if (!payload) {
    throw new MlolApiError('回调链接缺少授权信息，请复制浏览器跳转后的完整链接')
  }

  const params = new URLSearchParams(
    payload
      .split('&')
      .filter((part) => part.includes('='))
      .join('&')
  )
  const accessToken = params.get('access_token') ?? ''
  const openid = params.get('openid') ?? ''

  if (!accessToken || !openid) {
    throw new MlolApiError('回调链接未包含 access_token / openid，请确认授权已完成')
  }

  return { accessToken, openid }
}

export const MLOL_REQUEST_TIMEOUT_MS = 12_000

export class MlolHttpApiAxiosHelper {
  static BASE_URL = MLOL_BASE_URL

  constructor(private readonly _http: AxiosInstance) {
    if (!_http.defaults.baseURL) {
      _http.defaults.baseURL = MlolHttpApiAxiosHelper.BASE_URL
    }
  }

  private async _request<T>(path: string, config: AxiosRequestConfig): Promise<MlolEnvelope<T>> {
    let timer: ReturnType<typeof setTimeout> | undefined

    try {
      // 除 axios 自身的 timeout 外，再用 Promise.race 兜底：Electron 的 session.fetch
      // 在个别情况下不会按 AbortSignal 中止请求，没有这层保护会卡住整个查询队列
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new MlolApiError(`掌盟请求超时（${path}，${MLOL_REQUEST_TIMEOUT_MS}ms）`)),
          MLOL_REQUEST_TIMEOUT_MS
        )
      })

      const { data } = await Promise.race([
        this._http.request<MlolEnvelope<T>>({
          ...config,
          url: path,
          headers: {
            Accept: 'application/json',
            'User-Agent': MLOL_USER_AGENT,
            ...config.headers
          }
        }),
        timeoutPromise
      ])
      const env = data ?? {}

      assertEnvelopeOk(env, path)

      return env
    } catch (error) {
      if (error instanceof MlolApiError) {
        throw error
      }

      if (isAxiosError(error) && error.response) {
        const responseData = error.response.data as MlolEnvelope | undefined

        if (
          responseData &&
          typeof responseData === 'object' &&
          (responseData.result !== undefined || responseData.code !== undefined)
        ) {
          assertEnvelopeOk(responseData, path)
        }
      }

      throw error
    } finally {
      if (timer) {
        clearTimeout(timer)
      }
    }
  }

  async searchPlayer(
    keyword: string,
    cookie: string,
    options: MlolRequestOptions = {}
  ): Promise<MlolPlayerCandidate[]> {
    const env = await this._request<{ userList?: MlolSearchUser[] }>(SEARCH_PATH, {
      method: 'GET',
      params: {
        keyWord: keyword,
        searchType: 1,
        page: 0,
        pageSize: 10,
        gameId: 'lol'
      },
      headers: { Cookie: cookie },
      signal: options.signal
    })

    return parseSearchResponse(env)
  }

  async queryUserProfile(
    uuid: string,
    scene: string,
    cookie: string,
    operatorUuid: string,
    options: MlolRequestOptions = {}
  ): Promise<MlolUserProfile> {
    const env = await this._request<unknown>(PROFILE_PATH, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      data: {
        opUuid: operatorUuid,
        isNeedGameInfo: 1,
        isNeedMedal: 1,
        isNeedCommunityInfo: 1,
        isNeedMainInfo: 1,
        clientType: 9,
        isNeedDress: 1,
        isNeedRemark: 1,
        uuidSceneList: [{ uuid, scene }]
      },
      signal: options.signal
    })
    const profile = parseProfileResponse(env)

    if (!profile) {
      throw new MlolApiError('掌盟资料接口返回为空')
    }

    return profile
  }

  /** 用账号接口确认 Cookie 是否有效 */
  /**
   * 用 QQ OAuth 的 openid + access_token 换取掌盟会话。
   *
   * 注意：login_info.appid 必须是数字，传字符串服务端会报 result=1000 获取请求参数失败。
   */
  async loginByQq(
    params: MlolLoginByQqParams,
    options: MlolRequestOptions = {}
  ): Promise<MlolQqSession> {
    const env = await this._request<{ login_info?: Record<string, unknown> }>(LOGIN_BY_QQ_PATH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      data: {
        clienttype: 9,
        mappid: 10011,
        mcode: params.mcode ?? '',
        config_params: { client_dev_name: params.deviceModel ?? 'LeagueAkari', lang_type: 0 },
        login_info: {
          appid: Number(MLOL_QQ_APP_ID),
          openid: params.openid,
          qq_info_type: 5,
          sig: params.accessToken,
          uin: 0
        }
      },
      signal: options.signal
    })
    const info = env.data?.login_info

    if (!info || !info.ct || !info.user_id) {
      throw new MlolApiError('掌盟登录响应缺少 login_info / ct / user_id', env.result, env)
    }

    const now = Date.now()
    const ctSpan = Number(info.refresh_ct_span ?? 0)
    const wtSpan = Number(info.refresh_wt_span ?? 0)

    return {
      openid: String(info.third_openid ?? params.openid),
      accessToken: params.accessToken,
      userId: String(info.user_id),
      uin: String(info.uin ?? ''),
      ct: String(info.ct),
      ctt: info.ctt ? String(info.ctt) : undefined,
      wt: String(info.wt ?? info.tid ?? ''),
      sk: info.sk ? String(info.sk) : undefined,
      ctRefreshAt: ctSpan ? now + ctSpan * 1000 : 0,
      wtRefreshAt: wtSpan ? now + wtSpan * 1000 : 0
    }
  }

  async refreshClientTicket(
    ct: string,
    userId: string,
    options: MlolRequestOptions = {}
  ): Promise<MlolTicketResult> {
    const env = await this._request<Record<string, unknown>>(REFRESH_CLIENT_TICKET_PATH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      data: { config_params: { lang_type: 0 }, ct, user_id: userId },
      signal: options.signal
    })
    const ticketInfo = (env.data?.ct_info ?? {}) as Record<string, unknown>

    return {
      value: String(env.data?.ct ?? ticketInfo.ct ?? ''),
      refreshSpanSeconds: Number(env.data?.refresh_ct_span ?? 0)
    }
  }

  async getWebTicket(
    ct: string,
    userId: string,
    options: MlolRequestOptions = {}
  ): Promise<MlolTicketResult> {
    const env = await this._request<Record<string, unknown>>(GET_WEB_TICKET_PATH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      data: { config_params: { lang_type: 0 }, ct, user_id: userId },
      signal: options.signal
    })

    return {
      value: String(env.data?.wt ?? ''),
      refreshSpanSeconds: Number(env.data?.refresh_wt_span ?? 0)
    }
  }
}
