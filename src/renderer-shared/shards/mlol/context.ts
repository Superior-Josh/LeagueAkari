import type { AkariIpcRenderer } from '../ipc'
import type { PiniaMobxUtilsRenderer } from '../pinia-mobx-utils'
import type { SettingUtilsRenderer } from '../setting-utils'

export const MLOL_MAIN_NAMESPACE = 'mlol-main'
export const MLOL_RENDERER_NAMESPACE = 'mlol-renderer'

export interface MlolRendererContext {
  namespace: string
  mainShardNamespace: string
  ipc: AkariIpcRenderer
  piniaMobxUtils: PiniaMobxUtilsRenderer
  settingUtils: SettingUtilsRenderer
}
