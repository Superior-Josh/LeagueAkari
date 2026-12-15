import type { SharedGlobalShard } from '@shared/akari-shard'

import type { AkariIpcMain } from '../ipc'
import type { AkariLogger } from '../logger-factory'
import type { MobxUtilsMain } from '../mobx-utils'
import type { NetworkMain } from '../network'
import type { OngoingGameMain } from '../ongoing-game'
import type { SetterSettingService } from '../setting-factory/setter-setting-service'
import type { MlolSettings, MlolState } from './state'

export const MLOL_MAIN_NAMESPACE = 'mlol-main'

export interface MlolMainContext {
  namespace: string
  ipc: AkariIpcMain
  logger: AkariLogger
  mobxUtils: MobxUtilsMain
  network: NetworkMain
  ongoingGame: OngoingGameMain
  settingService: SetterSettingService<MlolSettings>
  settings: MlolSettings
  state: MlolState
  shared: SharedGlobalShard
}
