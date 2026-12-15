import { Dep, IAkariShardInitDispose, Shard } from '@shared/akari-shard'
import type { MlolAccountStatus } from '@shared/shards/mlol'

import { AkariIpcRenderer } from '../ipc'
import { PiniaMobxUtilsRenderer } from '../pinia-mobx-utils'
import { SettingUtilsRenderer } from '../setting-utils'
import { MLOL_MAIN_NAMESPACE, MLOL_RENDERER_NAMESPACE, type MlolRendererContext } from './context'
import { useMlolStore } from './store'

@Shard(MlolRenderer.id)
export class MlolRenderer implements IAkariShardInitDispose {
  static id = MLOL_RENDERER_NAMESPACE

  private readonly _context: MlolRendererContext

  constructor(
    @Dep(AkariIpcRenderer) private readonly _ipc: AkariIpcRenderer,
    @Dep(PiniaMobxUtilsRenderer) private readonly _piniaMobxUtils: PiniaMobxUtilsRenderer,
    @Dep(SettingUtilsRenderer) private readonly _settingUtils: SettingUtilsRenderer
  ) {
    this._context = {
      namespace: MlolRenderer.id,
      mainShardNamespace: MLOL_MAIN_NAMESPACE,
      ipc: this._ipc,
      piniaMobxUtils: this._piniaMobxUtils,
      settingUtils: this._settingUtils
    }
  }

  async onInit() {
    const store = useMlolStore()

    await this._piniaMobxUtils.sync(MLOL_MAIN_NAMESPACE, 'settings', store.settings)
    await this._piniaMobxUtils.sync(MLOL_MAIN_NAMESPACE, 'state', store)
  }

  async onDispose() {}

  getStatus(): Promise<MlolAccountStatus> {
    return this._context.ipc.call(MLOL_MAIN_NAMESPACE, 'getStatus')
  }

  startQqLogin(): Promise<string> {
    return this._context.ipc.call(MLOL_MAIN_NAMESPACE, 'startQqLogin')
  }

  completeQqLogin(callbackUrl: string): Promise<MlolAccountStatus> {
    return this._context.ipc.call(MLOL_MAIN_NAMESPACE, 'completeQqLogin', callbackUrl)
  }

  logout() {
    return this._context.ipc.call(MLOL_MAIN_NAMESPACE, 'logout')
  }

  reload() {
    return this._context.ipc.call(MLOL_MAIN_NAMESPACE, 'reload')
  }

  lookupPlayer(puuid: string, force: boolean = false) {
    return this._context.ipc.call(MLOL_MAIN_NAMESPACE, 'lookupPlayer', puuid, force)
  }

  setShowPlayerCardTag(value: boolean) {
    return this._settingUtils.set(MLOL_MAIN_NAMESPACE, 'showPlayerCardTag', value)
  }

  setAutoLookup(value: boolean) {
    return this._settingUtils.set(MLOL_MAIN_NAMESPACE, 'autoLookup', value)
  }
}
