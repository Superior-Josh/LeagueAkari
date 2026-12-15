import type { MlolPlayerProfileSnapshot, MlolSettingsData } from '@shared/shards/mlol'
import { makeAutoObservable, observableShallow } from 'mobx'

export class MlolSettings implements MlolSettingsData {
  showPlayerCardTag = true
  autoLookup = false

  constructor() {
    makeAutoObservable(this)
  }
}

export class MlolState {
  loggedIn = false
  userId = ''

  /**
   * 以 puuid 为键的掌盟资料快照
   */
  profiles: Record<string, MlolPlayerProfileSnapshot> = {}

  constructor() {
    makeAutoObservable(this, {
      profiles: observableShallow
    })
  }

  setAccount(loggedIn: boolean, userId: string = '') {
    this.loggedIn = loggedIn
    this.userId = userId
  }

  setProfile(puuid: string, profile: MlolPlayerProfileSnapshot) {
    this.profiles = {
      ...this.profiles,
      [puuid]: profile
    }
  }

  retainProfiles(puuids: string[]) {
    const keep = new Set(puuids)

    if (Object.keys(this.profiles).every((puuid) => keep.has(puuid))) {
      return
    }

    const next: Record<string, MlolPlayerProfileSnapshot> = {}

    for (const [puuid, profile] of Object.entries(this.profiles)) {
      if (keep.has(puuid)) {
        next[puuid] = profile
      }
    }

    this.profiles = next
  }

  clearProfiles() {
    this.profiles = {}
  }
}
