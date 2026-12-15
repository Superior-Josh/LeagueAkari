import type { MlolAccountStatus } from '@shared/shards/mlol'

import type { MlolAccountController } from './account-controller'
import { MLOL_MAIN_NAMESPACE, type MlolMainContext } from './context'
import type { MlolMain } from './index'

export class MlolIpcHandlers {
  constructor(
    private readonly _context: MlolMainContext,
    private readonly _main: MlolMain,
    private readonly _account: MlolAccountController
  ) {}

  register() {
    const { ipc } = this._context

    ipc.onCall(MLOL_MAIN_NAMESPACE, 'getStatus', (): MlolAccountStatus => {
      return this._account.status()
    })

    ipc.onCall(MLOL_MAIN_NAMESPACE, 'startQqLogin', () => {
      return this._account.startQqLogin()
    })

    ipc.onCall(MLOL_MAIN_NAMESPACE, 'completeQqLogin', async (_, callbackUrl: string) => {
      const status = await this._account.completeQqLogin(callbackUrl)

      this._main.reloadProfiles(true)

      return status
    })

    ipc.onCall(MLOL_MAIN_NAMESPACE, 'setCookie', async (_, cookie: string) => {
      const status = await this._account.setCookie(cookie)

      this._main.reloadProfiles(true)

      return status
    })

    ipc.onCall(MLOL_MAIN_NAMESPACE, 'logout', () => {
      this._account.logout()
    })

    ipc.onCall(MLOL_MAIN_NAMESPACE, 'reload', () => {
      this._main.reloadProfiles(true)
    })
  }
}
