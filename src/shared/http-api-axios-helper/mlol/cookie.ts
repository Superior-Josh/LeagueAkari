import { MLOL_QQ_APP_ID, type MlolQqSession } from './types'

/** 由 QQ 会话拼出 /go/* 需要的 Cookie 头（与掌盟安卓端一致） */
export function buildCookieFromSession(session: MlolQqSession): string {
  const parts: string[] = ['clientType=9']

  if (session.uin) {
    parts.push(`uin=o${session.uin}`)
    parts.push(`appid=${MLOL_QQ_APP_ID}`)
    parts.push('acctype=qc')
  }

  parts.push(`openid=${session.openid}`)
  parts.push(`access_token=${session.accessToken}`)

  if (session.userId) {
    parts.push(`userId=${session.userId}`)
    parts.push('accountType=5')
  }

  if (session.wt) {
    parts.push(`tid=${session.wt}`)
  }

  return parts.join('; ') + ';'
}

/** 把抓包拿到的 Cookie 字符串规范化（去掉 "Cookie:" 前缀和换行） */
export function normalizeCookieHeader(raw: string): string {
  return raw
    .replace(/^\s*cookie\s*:\s*/i, '')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .replace(/;?\s*$/, ';')
}

export function getCookieValue(cookie: string, key: string): string | null {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = cookie.match(new RegExp(`(?:^|;\\s*)${escaped}=([^;]*)`))

  if (!match) {
    return null
  }

  try {
    return decodeURIComponent(match[1])
  } catch {
    return match[1]
  }
}
