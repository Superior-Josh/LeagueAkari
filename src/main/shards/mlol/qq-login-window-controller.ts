import { buildQqAuthorizeUrl } from '@shared/http-api-axios-helper/mlol'
import { BrowserWindow, type WebContents, dialog } from 'electron'

import type { WindowManagerMain } from '../window-manager'
import { WINDOW_MANAGER_MAIN_NAMESPACE } from '../window-manager/context'
import type { MlolAccountController } from './account-controller'
import type { MlolMainContext } from './context'

const LOGIN_WINDOW_TIMEOUT_MS = 5 * 60 * 1000

/**
 * QQ 授权完成后，回调 URL 会带上 access_token 与 openid：
 *  - auth://tauth.qq.com/#access_token=...&openid=...（OpenSDK 自定义 scheme，浏览器无法直接打开）
 *  - https://imgcache.qq.com/open/connect/widget/mobile/login/proxy.htm?#&...&openid=...&access_token=...
 */
function isCallbackUrl(url: string) {
  return url.includes('access_token=') && url.includes('openid=')
}

/** 去掉 Electron 默认 UA 里的应用名和 Electron 标识，避免授权页把它当成不支持的浏览器 */
function toBrowserUserAgent(userAgent: string) {
  const stripped = userAgent
    .replace(/\s+\S+\/\S+\s+Electron\/\S+/i, '')
    .replace(/\s+Electron\/\S+/i, '')
    .trim()

  return stripped || userAgent
}

/**
 * 在应用内置窗口里打开 QQ 授权页：手机 QQ 扫码确认后自动拦截回调链接并完成登录，
 * 不需要手动复制粘贴回调 URL。
 */
export class MlolQqLoginWindowController {
  private _window: BrowserWindow | null = null
  private _timeout: ReturnType<typeof setTimeout> | null = null
  private _finished = false

  constructor(
    private readonly _context: MlolMainContext,
    private readonly _account: MlolAccountController,
    private readonly _onCompleted: () => void
  ) {}

  /** 打开（或刷新）内置授权窗口，返回生成的授权链接 */
  open(): string {
    this._finished = false
    const url = buildQqAuthorizeUrl()

    if (this._window && !this._window.isDestroyed()) {
      this._restartTimeout()
      void this._window.loadURL(url)
      this._window.focus()

      return url
    }

    const parent = this._getParentWindow()
    const window = new BrowserWindow({
      width: 480,
      height: 680,
      parent,
      modal: Boolean(parent),
      title: '掌盟 QQ 授权登录',
      autoHideMenuBar: true,
      minimizable: false,
      maximizable: false,
      show: true,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false
      }
    })

    this._window = window

    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.webContents.setUserAgent(toBrowserUserAgent(window.webContents.getUserAgent()))
    this._attachNavigationHandlers(window.webContents)

    window.on('closed', () => {
      if (this._window === window) {
        this._window = null
      }

      this._clearTimeout()
    })

    this._restartTimeout()
    void window.loadURL(url)

    return url
  }

  close() {
    const window = this._window

    this._window = null
    this._clearTimeout()

    if (window && !window.isDestroyed()) {
      window.close()
    }
  }

  private _attachNavigationHandlers(webContents: WebContents) {
    webContents.on('will-navigate', (details) => {
      if (!isCallbackUrl(details.url)) {
        return
      }

      details.preventDefault()
      void this._completeLogin(details.url)
    })

    webContents.on('will-redirect', (details) => {
      if (!isCallbackUrl(details.url)) {
        return
      }

      details.preventDefault()
      void this._completeLogin(details.url)
    })

    webContents.on('did-navigate', (_event, url) => {
      if (isCallbackUrl(url)) {
        void this._completeLogin(url)
      }
    })

    webContents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (isMainFrame && isCallbackUrl(url)) {
        void this._completeLogin(url)
      }
    })

    // 跳转到 auth:// 自定义 scheme 时可能不会触发 will-navigate，而是加载失败并带上完整 URL
    webContents.on(
      'did-fail-load',
      (_event, _errorCode, _errorDescription, validatedURL, isMainFrame) => {
        if (isMainFrame && isCallbackUrl(validatedURL)) {
          void this._completeLogin(validatedURL)
        }
      }
    )
  }

  private async _completeLogin(callbackUrl: string) {
    if (this._finished) {
      return
    }

    this._finished = true

    try {
      const status = await this._account.completeQqLogin(callbackUrl)

      this._context.logger.info(`掌盟 QQ 授权登录完成（内置窗口），userId=${status.userId}`)
      this.close()
      this._onCompleted()
    } catch (error) {
      this._finished = false
      this._context.logger.warn('掌盟 QQ 授权登录失败', error)

      const window = this._window

      if (window && !window.isDestroyed()) {
        void dialog.showMessageBox(window, {
          type: 'error',
          message: '掌盟登录失败',
          detail: error instanceof Error ? error.message : String(error)
        })
      }
    }
  }

  private _getParentWindow() {
    const windowManager = this._context.shared.manager.getInstance(
      WINDOW_MANAGER_MAIN_NAMESPACE
    ) as WindowManagerMain | undefined
    const window = windowManager?.mainWindow?.window

    return window && !window.isDestroyed() ? window : undefined
  }

  private _restartTimeout() {
    this._clearTimeout()
    this._timeout = setTimeout(() => {
      if (this._window && !this._window.isDestroyed()) {
        this._window.close()
      }
    }, LOGIN_WINDOW_TIMEOUT_MS)
  }

  private _clearTimeout() {
    if (this._timeout) {
      clearTimeout(this._timeout)
      this._timeout = null
    }
  }
}
