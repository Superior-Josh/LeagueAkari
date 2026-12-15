import {
  type MlolPlayerProfileSnapshot,
  type MlolSettingsData,
  createDefaultMlolSettings
} from '@shared/shards/mlol'
import { defineStore } from 'pinia'
import { shallowReactive, shallowRef } from 'vue'

export const useMlolStore = defineStore('shard:mlol-renderer', () => {
  const settings = shallowReactive<MlolSettingsData>(createDefaultMlolSettings())

  const loggedIn = shallowRef(false)
  const userId = shallowRef('')
  const profiles = shallowRef<Record<string, MlolPlayerProfileSnapshot>>({})

  return {
    settings,
    loggedIn,
    userId,
    profiles
  }
})
