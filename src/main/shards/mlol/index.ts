import { IAkariShardInitDispose, Shard, SharedGlobalShard } from '@shared/akari-shard'
import { riotId } from '@shared/utils/name'
import { z } from 'zod'

import { AkariIpcMain } from '../ipc'
import { AkariLogger, LoggerFactoryMain } from '../logger-factory'
import { MobxUtilsMain } from '../mobx-utils'
import { NetworkMain } from '../network'
import { OngoingGameMain } from '../ongoing-game'
import { SettingFactoryMain } from '../setting-factory'
import { SetterSettingService } from '../setting-factory/setter-setting-service'
import { MlolAccountController } from './account-controller'
import { MLOL_MAIN_NAMESPACE, type MlolMainContext } from './context'
import { MlolIpcHandlers } from './ipc-handlers'
import { MlolProfileCacheStore } from './profile-cache-store'
import { type MlolLookupTarget, MlolProfileLoader } from './profile-loader'
import { MlolQqLoginWindowController } from './qq-login-window-controller'
import { MlolSettings, MlolState } from './state'

/**
 * 掌盟（掌上英雄联盟）玩家资料：为当前对局/选人中的 10 名玩家查询性别与 IP 属地，
 * 供玩家卡片标签展示。使用前需要在设置中登录掌盟账号（内置窗口 QQ 扫码授权或粘贴 Cookie）。
 */
@Shard(MlolMain.id)
export class MlolMain implements IAkariShardInitDispose {
  static id = MLOL_MAIN_NAMESPACE
  static dependencies = [
    AkariIpcMain.id,
    LoggerFactoryMain.id,
    MobxUtilsMain.id,
    NetworkMain.id,
    OngoingGameMain.id,
    SettingFactoryMain.id
  ]

  public readonly settings = new MlolSettings()
  public readonly state = new MlolState()

  private readonly _logger: AkariLogger
  private readonly _settingService: SetterSettingService<MlolSettings>
  private readonly _context: MlolMainContext
  private readonly _account: MlolAccountController
  private readonly _qqLogin: MlolQqLoginWindowController
  private readonly _profiles: MlolProfileLoader
  private readonly _ipcHandlers: MlolIpcHandlers

  constructor(
    ipc: AkariIpcMain,
    loggerFactory: LoggerFactoryMain,
    mobxUtils: MobxUtilsMain,
    network: NetworkMain,
    ongoingGame: OngoingGameMain,
    settingFactory: SettingFactoryMain,
    shared: SharedGlobalShard
  ) {
    this._logger = loggerFactory.create(MlolMain.id)
    this._settingService = settingFactory.register(
      MlolMain.id,
      {
        showPlayerCardTag: { default: this.settings.showPlayerCardTag, schema: z.boolean() },
        autoLookup: { default: this.settings.autoLookup, schema: z.boolean() }
      },
      this.settings
    )
    this._context = {
      namespace: MlolMain.id,
      ipc,
      logger: this._logger,
      mobxUtils,
      network,
      ongoingGame,
      settingService: this._settingService,
      settings: this.settings,
      state: this.state,
      shared
    }

    this._account = new MlolAccountController(this._context)
    this._qqLogin = new MlolQqLoginWindowController(this._context, this._account, () => {
      this.reloadProfiles(true)
    })
    this._profiles = new MlolProfileLoader(this._context, this._account, {
      cachePersistence: new MlolProfileCacheStore()
    })
    this._ipcHandlers = new MlolIpcHandlers(this._context, this, this._account, this._qqLogin)
  }

  async onInit() {
    await this._settingService.applyToState()

    this._context.mobxUtils.propSync(MlolMain.id, 'settings', this.settings, [
      'showPlayerCardTag',
      'autoLookup'
    ])
    this._context.mobxUtils.propSync(MlolMain.id, 'state', this.state, [
      'loggedIn',
      'userId',
      'profiles'
    ])

    this._account.load()
    this._watchOngoingGame()
    this._ipcHandlers.register()
  }

  async onDispose() {
    this._qqLogin.close()
    this._profiles.flushPersistence()
  }

  /**
   * 重新查询当前对局玩家的掌盟资料
   */
  reloadProfiles(force: boolean = true) {
    this._syncTargets(force)
  }

  /**
   * 手动查询单个玩家的掌盟资料（自动查询关闭时由玩家卡片上的查询按钮触发）
   */
  lookupPlayer(puuid: string, force: boolean = false) {
    const target = this._collectTargets().find((item) => item.puuid === puuid)

    if (!target) {
      return
    }

    this._profiles.schedule([target], { force })
  }

  private _watchOngoingGame() {
    this._context.mobxUtils.reaction(
      () => this._currentTargetsKey(),
      () => {
        this._syncTargets()
      },
      { fireImmediately: true }
    )

    this._context.mobxUtils.reaction(
      () => this.settings.autoLookup,
      (enabled) => {
        if (enabled) {
          this._syncTargets()
        }
      }
    )
  }

  private _collectTargets(): MlolLookupTarget[] {
    const { teams, summoner } = this._context.ongoingGame.state
    const seen = new Set<string>()
    const targets: MlolLookupTarget[] = []

    for (const puuids of Object.values(teams)) {
      for (const puuid of puuids) {
        if (seen.has(puuid)) {
          continue
        }

        seen.add(puuid)

        const info = summoner[puuid]
        const id = info ? riotId(info) : ''

        targets.push({
          puuid,
          riotId: id === '-' ? '' : id
        })
      }
    }

    return targets
  }

  private _currentTargetsKey() {
    return this._collectTargets()
      .map((target) => `${target.puuid}|${target.riotId}`)
      .join('\n')
  }

  private _syncTargets(force: boolean = false) {
    const targets = this._collectTargets()

    this.state.retainProfiles(targets.map((target) => target.puuid))

    if (targets.length === 0 || !this.state.loggedIn) {
      return
    }

    if (!this.settings.autoLookup && !force) {
      return
    }

    this._profiles.schedule(targets, { force })
  }
}
