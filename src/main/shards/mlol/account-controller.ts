import {
  MlolApiError,
  MlolHttpApiAxiosHelper,
  buildCookieFromSession,
  buildQqAuthorizeUrl,
  getCookieValue,
  normalizeCookieHeader,
  parseQqCallback
} from '@shared/http-api-axios-helper/mlol'
import type { MlolAccountStatus } from '@shared/shards/mlol'
import { shell } from 'electron'

import type { MlolMainContext } from './context'
import { MlolSessionStore, type MlolStoredAccount } from './session-store'

export class MlolAccountController {
  private readonly _store = new MlolSessionStore()
  private readonly _api: MlolHttpApiAxiosHelper
  private _account: MlolStoredAccount | null = null

  constructor(private readonly _context: MlolMainContext) {
    this._api = new MlolHttpApiAxiosHelper(
      _context.network.createAxiosClient({
        baseURL: MlolHttpApiAxiosHelper.BASE_URL,
        timeout: 15_000
      })
    )
  }

  get api() {
    return this._api
  }

  get mode(): MlolAccountStatus['mode'] {
    return this._account?.mode ?? ''
  }

  status(): MlolAccountStatus {
    const { state } = this._context

    return {
      loggedIn: state.loggedIn,
      userId: state.userId,
      mode: this._account?.mode ?? ''
    }
  }

  /** 启动时恢复本地保存的登录态 */
  load() {
    this._account = this._store.read()

    if (!this._account) {
      this._context.state.setAccount(false, '')
      return
    }

    if (this._account.mode === 'qq' && this._account.session) {
      this._context.state.setAccount(true, this._account.session.userId)
      return
    }

    this._context.state.setAccount(true, getCookieValue(this._account.cookie ?? '', 'userId') ?? '')
  }

  /** 生成 QQ 授权链接并在系统浏览器打开，返回链接供界面展示 */
  startQqLogin(): string {
    const url = buildQqAuthorizeUrl()

    void shell.openExternal(url)

    return url
  }

  /** 用 QQ 授权回调链接完成登录 */
  async completeQqLogin(callbackUrl: string): Promise<MlolAccountStatus> {
    const { accessToken, openid } = parseQqCallback(callbackUrl)
    const session = await this._api.loginByQq({ openid, accessToken })

    this._account = {
      mode: 'qq',
      session,
      savedAt: Date.now()
    }
    this._store.write(this._account)
    this._context.state.setAccount(true, session.userId)
    this._context.logger.info(`掌盟账号登录成功（QQ 授权），userId=${session.userId}`)

    return this.status()
  }

  /** 使用从掌盟 App 抓包得到的 Cookie 登录 */
  async setCookie(rawCookie: string): Promise<MlolAccountStatus> {
    const cookie = normalizeCookieHeader(rawCookie)

    if (!getCookieValue(cookie, 'userId')) {
      throw new MlolApiError('Cookie 缺少 userId 字段，不是有效的掌盟登录态')
    }

    const valid = await this._api.checkSession(cookie)

    if (!valid) {
      throw new MlolApiError('Cookie 已失效或未通过掌盟校验，请重新获取')
    }

    this._account = {
      mode: 'cookie',
      cookie,
      savedAt: Date.now()
    }
    this._store.write(this._account)

    const userId = getCookieValue(cookie, 'userId') ?? ''

    this._context.state.setAccount(true, userId)
    this._context.logger.info(`掌盟账号登录成功（Cookie），userId=${userId}`)

    return this.status()
  }

  logout() {
    this._account = null
    this._store.clear()
    this._context.state.setAccount(false, '')
    this._context.state.clearProfiles()
  }

  /** 登录态失效（接口返回 1001 等）时清理本地账号 */
  expire(reason: string) {
    this._context.logger.warn(`掌盟登录态已失效，需要重新登录：${reason}`)
    this.logout()
  }

  /** 取当前可用的 Cookie 头；QQ 会话按需续期票据 */
  async getCookieHeader(): Promise<string> {
    const account = this._account

    if (!account) {
      return ''
    }

    if (account.mode === 'cookie') {
      return account.cookie ?? ''
    }

    const session = account.session

    if (!session) {
      return ''
    }

    const now = Date.now()
    let changed = false

    try {
      if (session.ctRefreshAt && now >= session.ctRefreshAt && session.ct) {
        const ticket = await this._api.refreshClientTicket(session.ct, session.userId)

        if (ticket.value) {
          session.ct = ticket.value
        }

        session.ctRefreshAt = ticket.refreshSpanSeconds ? now + ticket.refreshSpanSeconds * 1000 : 0
        changed = true
      }

      if (session.wtRefreshAt && now >= session.wtRefreshAt && session.ct) {
        const ticket = await this._api.getWebTicket(session.ct, session.userId)

        if (ticket.value) {
          session.wt = ticket.value
        }

        session.wtRefreshAt = ticket.refreshSpanSeconds ? now + ticket.refreshSpanSeconds * 1000 : 0
        changed = true
      }
    } catch (error) {
      if (error instanceof MlolApiError && error.isAuthError) {
        this.expire(error.message)
        return ''
      }

      this._context.logger.warn('掌盟票据续期失败', error)
    }

    if (changed) {
      account.savedAt = Date.now()
      this._store.write(account)
    }

    return buildCookieFromSession(session)
  }
}
