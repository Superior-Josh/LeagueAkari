import type { MlolQqSession } from '@shared/http-api-axios-helper/mlol'
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'

export type MlolAccountMode = 'qq' | 'cookie'

export interface MlolStoredAccount {
  mode: MlolAccountMode
  session?: MlolQqSession
  cookie?: string
  savedAt: number
}

const ACCOUNT_FILE_NAME = 'mlol-account.json'

/**
 * 掌盟登录态的本地持久化（userData/mlol-account.json）。
 * 内容等同于账号凭据，不写日志、不同步到渲染进程。
 */
export class MlolSessionStore {
  private get _filePath() {
    return path.join(app.getPath('userData'), ACCOUNT_FILE_NAME)
  }

  read(): MlolStoredAccount | null {
    try {
      const raw = fs.readFileSync(this._filePath, 'utf8')
      const parsed = JSON.parse(raw) as MlolStoredAccount

      if (!parsed || (parsed.mode !== 'qq' && parsed.mode !== 'cookie')) {
        return null
      }

      if (parsed.mode === 'qq' && !parsed.session) {
        return null
      }

      if (parsed.mode === 'cookie' && !parsed.cookie) {
        return null
      }

      return parsed
    } catch {
      return null
    }
  }

  write(account: MlolStoredAccount) {
    const filePath = this._filePath

    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    fs.writeFileSync(filePath, JSON.stringify(account, null, 2), { encoding: 'utf8', mode: 0o600 })
  }

  clear() {
    try {
      fs.rmSync(this._filePath, { force: true })
    } catch {
      // 文件不存在或删除失败时忽略
    }
  }
}
