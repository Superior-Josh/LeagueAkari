import type { MlolPlayerProfileSnapshot } from '@shared/shards/mlol'
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'

export interface MlolPersistedCacheEntry {
  profile: MlolPlayerProfileSnapshot
  expiresAt: number
}

interface PersistedCacheFile {
  version: number
  entries: Record<string, MlolPersistedCacheEntry>
}

const CACHE_FILE_NAME = 'mlol-profile-cache.json'
const CACHE_VERSION = 1
const MAX_ENTRIES = 2000

/**
 * 掌盟玩家资料缓存的本地持久化（userData/mlol-profile-cache.json）。
 * 跨重启复用查询结果，减少对掌盟搜索配额的消耗。
 */
export class MlolProfileCacheStore {
  private get _filePath() {
    return path.join(app.getPath('userData'), CACHE_FILE_NAME)
  }

  load(now: number = Date.now()): Map<string, MlolPersistedCacheEntry> {
    const result = new Map<string, MlolPersistedCacheEntry>()

    try {
      const raw = fs.readFileSync(this._filePath, 'utf8')
      const parsed = JSON.parse(raw) as Partial<PersistedCacheFile>

      if (!parsed || typeof parsed !== 'object' || !parsed.entries) {
        return result
      }

      for (const [key, entry] of Object.entries(parsed.entries)) {
        if (!entry || typeof entry !== 'object' || !entry.profile) {
          continue
        }

        if (typeof entry.expiresAt !== 'number' || entry.expiresAt <= now) {
          continue
        }

        result.set(key, entry)
      }
    } catch {
      // 缓存文件不存在或损坏时从空缓存开始
    }

    return result
  }

  save(entries: Map<string, MlolPersistedCacheEntry>) {
    try {
      let items = Array.from(entries.entries())

      if (items.length > MAX_ENTRIES) {
        items = items.sort((a, b) => b[1].expiresAt - a[1].expiresAt).slice(0, MAX_ENTRIES)
      }

      const file: PersistedCacheFile = {
        version: CACHE_VERSION,
        entries: Object.fromEntries(items)
      }
      const filePath = this._filePath

      fs.mkdirSync(path.dirname(filePath), { recursive: true })
      fs.writeFileSync(filePath, JSON.stringify(file), { encoding: 'utf8' })
    } catch {
      // 持久化失败不影响内存缓存
    }
  }
}
