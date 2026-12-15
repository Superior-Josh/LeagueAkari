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
