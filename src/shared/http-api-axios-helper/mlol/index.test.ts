import axios, { type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios'
import { describe, expect, test } from 'vitest'

import {
  MlolApiError,
  MlolHttpApiAxiosHelper,
  buildCookieFromSession,
  buildQqAuthorizeUrl,
  md5Hex,
  parseLolIntent,
  parseProfileResponse,
  parseQqCallback,
  parseSearchResponse,
  parseUserDesc,
  pickCandidate
} from './index'

interface RecordedRequest {
  url?: string
  method?: string
  params?: Record<string, unknown>
  data?: any
  headers?: Record<string, unknown>
}

function createHelper(responder: (config: InternalAxiosRequestConfig) => unknown) {
  const requests: RecordedRequest[] = []

  const adapter: AxiosAdapter = async (config) => {
    requests.push({
      url: config.url,
      method: config.method,
      params: config.params,
      data: typeof config.data === 'string' ? JSON.parse(config.data) : config.data,
      headers: config.headers as Record<string, unknown>
    })

    return {
      config,
      data: responder(config),
      headers: {},
      status: 200,
      statusText: 'OK'
    }
  }

  return {
    helper: new MlolHttpApiAxiosHelper(axios.create({ adapter })),
    requests
  }
}

const CANDIDATE_ALPHA = {
  userId: 'u-alpha',
  userName: 'Alpha的掌盟',
  userDesc: '艾欧尼亚|游戏昵称：Alpha#11111',
  userGender: 1,
  userIcon: 'https://img/alpha',
  lolIntent: 'qtpage://profile?scene=SA&uuid=u-alpha&regionId=1',
  tag: [{ name: '大师' }]
}

const CANDIDATE_BETA = {
  userId: 'u-beta',
  userName: 'Beta的掌盟',
  userDesc: '黑色玫瑰|游戏昵称：Beta#22222',
  userGender: 2,
  lolIntent: 'qtpage://profile?scene=SB&uuid=u-beta&regionId=2'
}

describe('mlol helper parsing', () => {
  test('md5Hex matches known md5 values', () => {
    expect(md5Hex('')).toBe('d41d8cd98f00b204e9800998ecf8427e')
    expect(md5Hex('abc')).toBe('900150983cd24fb0d6963f7d28e17f72')
    expect(md5Hex('message digest')).toBe('f96b697d7cb7938d525a2f31aaf161d0')
  })

  test('buildQqAuthorizeUrl carries appid, redirect_uri and time-based sign', () => {
    const url = new URL(buildQqAuthorizeUrl({}, 1700000000000))

    expect(url.origin + url.pathname).toBe('https://openmobile.qq.com/oauth2.0/m_authorize')
    expect(url.searchParams.get('client_id')).toBe('100543809')
    expect(url.searchParams.get('response_type')).toBe('token')
    expect(url.searchParams.get('redirect_uri')).toBe('auth://tauth.qq.com/')
    expect(url.searchParams.get('time')).toBe('1700000000')
    expect(url.searchParams.get('sign')).toBe(
      md5Hex('com.tencent.qt.qtl_4fbb147f3a7bea78fb36cb38a63e92fb_1700000000')
    )
  })

  test('parseQqCallback reads access_token and openid from fragment or query', () => {
    expect(
      parseQqCallback('auth://tauth.qq.com/#access_token=ABC123&expires_in=1&openid=OID999')
    ).toEqual({ accessToken: 'ABC123', openid: 'OID999' })

    expect(parseQqCallback('auth://tauth.qq.com/?access_token=ABC123&openid=OID999')).toEqual({
      accessToken: 'ABC123',
      openid: 'OID999'
    })

    expect(() => parseQqCallback('auth://tauth.qq.com/')).toThrow(MlolApiError)
    expect(() => parseQqCallback('auth://tauth.qq.com/#access_token=ABC')).toThrow(MlolApiError)
  })

  test('parseUserDesc and parseLolIntent split the search fields', () => {
    expect(parseUserDesc('艾欧尼亚|游戏昵称：折断的骨头#29510')).toEqual({
      areaName: '艾欧尼亚',
      nickname: '折断的骨头#29510'
    })

    expect(parseLolIntent('qtpage://profile?scene=v3_abc%3D%3D&uuid=u-1&regionId=12')).toEqual({
      scene: 'v3_abc==',
      uuid: 'u-1',
      regionId: 12
    })
  })

  test('parseSearchResponse builds candidates and skips rows without a scene', () => {
    const candidates = parseSearchResponse({
      result: 0,
      data: {
        userList: [
          CANDIDATE_ALPHA,
          { userId: 'u-2', userName: '没有scene', lolIntent: 'qtpage://profile?uuid=u-2' }
        ]
      }
    })

    expect(candidates).toEqual([
      {
        userId: 'u-alpha',
        scene: 'SA',
        regionId: 1,
        nickname: 'Alpha#11111',
        accountName: 'Alpha的掌盟',
        areaName: '艾欧尼亚',
        avatarUrl: 'https://img/alpha',
        rankTag: '大师',
        searchGender: 1
      }
    ])
  })

  test('pickCandidate prefers exact matches and only falls back for a single candidate', () => {
    const [alpha, beta] = parseSearchResponse({
      result: 0,
      data: { userList: [CANDIDATE_ALPHA, CANDIDATE_BETA] }
    })

    expect(pickCandidate([alpha, beta], 'beta#22222')?.userId).toBe('u-beta')
    expect(pickCandidate([alpha, beta], 'Gamma#99999')).toBeNull()
    expect(pickCandidate([alpha], 'anything')?.userId).toBe('u-alpha')
  })

  test('parseProfileResponse extracts gender, gender_hide and latestLocation', () => {
    const profile = parseProfileResponse({
      result: 0,
      data: [
        {
          uuid: 'u-1',
          nickName: '掌盟昵称',
          gameNickName: 'Alpha#11111',
          gender: 1,
          gender_hide: 0,
          latestLocation: '广东',
          ip_update_ts: 1700000000
        }
      ]
    })

    expect(profile).toMatchObject({
      uuid: 'u-1',
      nickName: '掌盟昵称',
      gameNickName: 'Alpha#11111',
      gender: 1,
      genderHidden: false,
      ipLocation: '广东',
      ipUpdateTs: 1700000000
    })
  })

  test('buildCookieFromSession includes session fields', () => {
    const header = buildCookieFromSession({
      openid: 'oid',
      accessToken: 'tok',
      userId: 'uid',
      uin: '12345',
      ct: 'ct',
      wt: 'wt',
      ctRefreshAt: 0,
      wtRefreshAt: 0
    })

    expect(header).toContain('clientType=9')
    expect(header).toContain('uin=o12345')
    expect(header).toContain('appid=100543809')
    expect(header).toContain('acctype=qc')
    expect(header).toContain('openid=oid')
    expect(header).toContain('access_token=tok')
    expect(header).toContain('userId=uid')
    expect(header).toContain('accountType=5')
    expect(header).toContain('tid=wt')
  })
})

describe('mlol http helper requests', () => {
  test('searchPlayer sends keyword, cookie and user agent', async () => {
    const { helper, requests } = createHelper(() => ({
      result: 0,
      data: { userList: [CANDIDATE_ALPHA] }
    }))

    const candidates = await helper.searchPlayer('Alpha#11111', 'clientType=9; userId=self;')

    expect(candidates).toHaveLength(1)
    expect(candidates[0].userId).toBe('u-alpha')

    const request = requests[0]
    expect(request.url).toBe('/go/customize_search/search_type_keyword')
    expect(request.method).toBe('get')
    expect(request.params).toEqual({
      keyWord: 'Alpha#11111',
      searchType: 1,
      page: 0,
      pageSize: 10,
      gameId: 'lol'
    })
    expect(request.headers?.['Cookie'] ?? request.headers?.['cookie']).toBe(
      'clientType=9; userId=self;'
    )
    expect(request.headers?.['User-Agent'] ?? request.headers?.['user-agent']).toBe(
      'lolapp/12.8.1 (Android)'
    )
  })

  test('queryUserProfile posts uuidSceneList and returns the profile', async () => {
    const { helper, requests } = createHelper(() => ({
      result: 0,
      data: [
        {
          uuid: 'u-beta',
          gender: 2,
          gender_hide: 0,
          latestLocation: '浙江',
          gameNickName: 'Beta#22222'
        }
      ]
    }))

    const profile = await helper.queryUserProfile('u-beta', 'SB', 'userId=self;', 'self')

    expect(profile.gender).toBe(2)
    expect(profile.ipLocation).toBe('浙江')

    const body = requests[0].data
    expect(requests[0].url).toBe('/go/user_profile/query/user')
    expect(requests[0].method).toBe('post')
    expect(body.opUuid).toBe('self')
    expect(body.uuidSceneList).toEqual([{ uuid: 'u-beta', scene: 'SB' }])
  })

  test('maps 1001 to an auth error and 100 to a hidden error', async () => {
    const authHelper = createHelper(() => ({
      result: 1001,
      msg: '登录态失效，请重新登录'
    })).helper
    const hiddenHelper = createHelper(() => ({
      result: 100,
      msg: '对方已隐藏'
    })).helper

    const authError = await authHelper.searchPlayer('x', 'c').catch((error) => error)
    expect(authError).toBeInstanceOf(MlolApiError)
    expect(authError.isAuthError).toBe(true)

    const hiddenError = await hiddenHelper
      .queryUserProfile('u', 's', 'c', 'op')
      .catch((error) => error)
    expect(hiddenError).toBeInstanceOf(MlolApiError)
    expect(hiddenError.isHiddenError).toBe(true)
  })

  test('maps a search limit response (result 0 with errMsg) to a rate limit error', async () => {
    const { helper } = createHelper(() => ({
      result: 0,
      errMsg: 'search limit',
      err_msg: 'search limit',
      msg: '操作太频繁，请稍后再试'
    }))

    const error = await helper.searchPlayer('x', 'c').catch((err) => err)

    expect(error).toBeInstanceOf(MlolApiError)
    expect(error.isRateLimit).toBe(true)
    expect(error.isAuthError).toBe(false)
  })

  test('loginByQq sends a numeric appid and returns the session', async () => {
    const { helper, requests } = createHelper(() => ({
      result: 0,
      data: {
        login_info: {
          ct: 'ct-value',
          wt: 'wt-value',
          user_id: 'mlol-user-id',
          third_openid: 'third-openid',
          uin: '12345',
          refresh_ct_span: 3600,
          refresh_wt_span: 1800
        }
      }
    }))

    const session = await helper.loginByQq({
      openid: 'oid',
      accessToken: 'token',
      mcode: ''
    })

    expect(session).toMatchObject({
      openid: 'third-openid',
      accessToken: 'token',
      userId: 'mlol-user-id',
      uin: '12345',
      ct: 'ct-value',
      wt: 'wt-value'
    })
    expect(session.ctRefreshAt).toBeGreaterThan(Date.now())
    expect(session.wtRefreshAt).toBeGreaterThan(Date.now())

    const body = requests[0].data
    expect(requests[0].url).toBe('/go/auth/login_by_qq')
    expect(typeof body.login_info.appid).toBe('number')
    expect(body.login_info.appid).toBe(100543809)
  })
})
