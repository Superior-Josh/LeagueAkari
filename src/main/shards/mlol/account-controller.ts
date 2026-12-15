import {
  MlolApiError,
  MlolHttpApiAxiosHelper,
  buildCookieFromSession,
  parseQqCallback
} from '@shared/http-api-axios-helper/mlol'
import type { MlolAccountStatus } from '@shared/shards/mlol'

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
    return this._account ? 'qq' : ''
  }

  status(): MlolAccountStatus {
    const { state } = this._context

    return {
      loggedIn: state.loggedIn,
      userId: state.userId,
      mode: this._account ? 'qq' : ''
    }
  }

  /** 启动时恢复本地保存的登录态 */
  load() {
    this._account = this._store.read()

    if (!this._account) {
      this._context.state.setAccount(false, '')
      return
    }

    this._context.state.setAccount(true, this._account.session.userId)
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

    const session = account.session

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

      // 续期失败后延后 60 秒再试，避免每次查询都重复触发失败的续期请求
      if (session.ctRefreshAt && now >= session.ctRefreshAt) {
        session.ctRefreshAt = now + 60_000
        changed = true
      }

      if (session.wtRefreshAt && now >= session.wtRefreshAt) {
        session.wtRefreshAt = now + 60_000
        changed = true
      }
    }

    if (changed) {
      account.savedAt = Date.now()
      this._store.write(account)
    }

    return buildCookieFromSession(session)
  }
}
