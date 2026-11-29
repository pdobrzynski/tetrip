import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { generateKeyPairSync, createVerify } from 'crypto'
import { mkdtempSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { parseBroadcastResult, parseNotifications } from '../platform/notifications.js'
import {
  FcmSender,
  ServiceAccount,
  buildFcmMessage,
  describeFcmError,
  loadServiceAccount,
  signJwt,
  tokenFromBody,
} from '../push/Fcm.js'

const API34 = readFileSync(new URL('./fixtures/dumpsys-notification-api34.txt', import.meta.url), 'utf8')
const API36 = readFileSync(new URL('./fixtures/dumpsys-notification-api36.txt', import.meta.url), 'utf8')

describe('dumpsys notification parser', () => {
  it('reads the posted notifications of API 34', () => {
    const app = parseNotifications(API34).filter((n) => n.packageName === 'com.tetrip.testapp')
    expect(app).toEqual([
      {
        key: '0|com.tetrip.testapp|1|null|10190',
        packageName: 'com.tetrip.testapp',
        id: 1,
        tag: null,
        channel: 'orders',
        importance: 'high',
        title: 'Order shipped',
        text: 'Your order #3 (big) is on its way',
        ongoing: false,
      },
      {
        key: '0|com.tetrip.testapp|2|null|10190',
        packageName: 'com.tetrip.testapp',
        id: 2,
        tag: null,
        channel: 'promos',
        importance: 'low',
        title: '20% off today',
        text: '',
        ongoing: false,
      },
    ])
  })

  it('leaves out the summary the system adds when it groups notifications', () => {
    expect(parseNotifications(API34).some((n) => n.tag === 'ranker_group')).toBe(false)
    expect(parseNotifications(API34).map((n) => n.packageName)).toContain('com.android.systemui')
  })

  it('stops at the end of the posted list, skips redacted values and reads multi-line text', () => {
    const out = [
      'Current Notification Manager state:',
      '  Notification List:',
      '    NotificationRecord(0x1: pkg=a.b user=UserHandle{0} id=7 tag=t1 importance=3 key=0|a.b|7|t1|10001: Notification(channel=c1 flags=0x2))',
      '      flags=0x2',
      '      extras={',
      '                android.title=String [length=5]',
      '                android.text=String (line one',
      'line two)',
      '      }',
      '  Enqueued Notification List:',
      '    NotificationRecord(0x2: pkg=a.b user=UserHandle{0} id=8 tag=null importance=3 key=0|a.b|8|null|10001: Notification(channel=c1))',
    ].join('\n')
    expect(parseNotifications(out)).toEqual([
      {
        key: '0|a.b|7|t1|10001',
        packageName: 'a.b',
        id: 7,
        tag: 't1',
        channel: 'c1',
        importance: 'default',
        title: null,
        text: 'line one\nline two',
        ongoing: true,
      },
    ])
  })

  it('reads Android 16 output: new group-summary tag and named flags (Samsung One UI)', () => {
    const app = parseNotifications(API36)
    expect(app.map((n) => [n.title, n.channel, n.importance, n.ongoing])).toEqual([
      ['B', 'promos', 'low', false],
      ['A', 'orders', 'high', false],
    ])
  })

  it('reads named ongoing flags', () => {
    const out = [
      '  Notification List:',
      '    NotificationRecord(0x1: pkg=a.b user=UserHandle{0} id=7 tag=null importance=3 key=0|a.b|7|null|10001: Notification(channel=c1 flags=ONGOING_EVENT|NO_CLEAR))',
      '      flags=ONGOING_EVENT|NO_CLEAR',
      '  Snoozed notifications:',
    ].join('\n')
    expect(parseNotifications(out)[0]?.ongoing).toBe(true)
  })

  it('returns nothing without a notification list', () => {
    expect(parseNotifications('Permission Denial: can not dump')).toEqual([])
  })
})

describe('broadcast result', () => {
  it('reads the code and data', () => {
    expect(parseBroadcastResult('Broadcasting: Intent { … }\nBroadcast completed: result=1, data="posted"')).toEqual({
      code: 1,
      data: 'posted',
    })
    expect(parseBroadcastResult('Broadcast completed: result=0')).toEqual({ code: 0, data: null })
    expect(parseBroadcastResult('Error: bad flag')).toBeNull()
  })
})

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const ACCOUNT: ServiceAccount = {
  project_id: 'demo-project',
  client_email: 'push@demo-project.iam.gserviceaccount.com',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  token_uri: 'https://oauth2.googleapis.com/token',
}

describe('FCM', () => {
  it('signs a service account JWT that verifies with the public key', () => {
    const jwt = signJwt(ACCOUNT, 1_000)
    const [header, claims, signature] = jwt.split('.')
    expect(JSON.parse(Buffer.from(header!, 'base64url').toString())).toEqual({ alg: 'RS256', typ: 'JWT' })
    expect(JSON.parse(Buffer.from(claims!, 'base64url').toString())).toEqual({
      iss: ACCOUNT.client_email,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: ACCOUNT.token_uri,
      iat: 1_000,
      exp: 4_600,
    })
    const ok = createVerify('RSA-SHA256')
      .update(`${header}.${claims}`)
      .verify(publicKey, Buffer.from(signature!, 'base64url'))
    expect(ok).toBe(true)
  })

  it('builds notification and data messages', () => {
    expect(
      buildFcmMessage({ token: 'tk', title: 'Hi', channel: 'orders', data: { deeplink: 'tetrip://x', n: 3 } })
    ).toEqual({
      message: {
        token: 'tk',
        notification: { title: 'Hi' },
        data: { deeplink: 'tetrip://x', n: '3' },
        android: { priority: 'HIGH', notification: { channel_id: 'orders' } },
      },
    })
    expect(buildFcmMessage({ token: 'tk', data: { a: true }, priority: 'normal', channel: 'ignored' })).toEqual({
      message: { token: 'tk', data: { a: 'true' }, android: { priority: 'NORMAL' } },
    })
  })

  it('explains FCM errors', () => {
    const body = JSON.stringify({
      error: {
        code: 404,
        status: 'NOT_FOUND',
        message: 'Requested entity was not found.',
        details: [{ '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode: 'UNREGISTERED' }],
      },
    })
    const text = describeFcmError(404, body, 'demo-project')
    expect(text).toContain('FCM answered 404 UNREGISTERED: Requested entity was not found.')
    expect(text).toContain('waitForFcmToken()')
    expect(describeFcmError(502, 'Bad gateway', 'demo-project')).toBe('FCM answered 502: Bad gateway')
  })

  it('exchanges the JWT for an access token once and reuses it', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    let now = 0
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      if (url === ACCOUNT.token_uri) return new Response(JSON.stringify({ access_token: 'at-1', expires_in: 3600 }))
      return new Response(JSON.stringify({ name: 'projects/demo-project/messages/42' }))
    }) as typeof fetch
    const sender = new FcmSender(ACCOUNT, fetchImpl, () => now)

    expect(await sender.send({ token: 'tk', title: 'Hi' })).toBe('projects/demo-project/messages/42')
    now = 1_000_000
    await sender.send({ token: 'tk', data: { a: '1' } })

    expect(calls.map((c) => c.url)).toEqual([
      ACCOUNT.token_uri,
      'https://fcm.googleapis.com/v1/projects/demo-project/messages:send',
      'https://fcm.googleapis.com/v1/projects/demo-project/messages:send',
    ])
    expect(String(calls[0]!.init.body)).toContain('grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer')
    expect((calls[1]!.init.headers as Record<string, string>).authorization).toBe('Bearer at-1')

    now = 3_600_000
    await sender.send({ token: 'tk', title: 'again' })
    expect(calls.filter((c) => c.url === ACCOUNT.token_uri)).toHaveLength(2)
  })

  it('reads the token from a registration body', () => {
    const token = `dGVzdC1pbnN0YW5jZS1pZA:APA91b${'x'.repeat(120)}`
    expect(tokenFromBody(JSON.stringify({ token }))).toBe(token)
    expect(tokenFromBody(`token=${token}`)).toBe(token)
    expect(tokenFromBody('{}')).toBeNull()
  })

  it('rejects files that are not service account keys without printing them', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tetrip-fcm-'))
    const file = join(dir, 'google-services.json')
    writeFileSync(file, JSON.stringify({ project_info: { project_id: 'secret-ish' } }))
    expect(() => loadServiceAccount(file)).toThrow(/is not a Firebase service account key/)
    expect(() => loadServiceAccount(file)).not.toThrow(/secret-ish/)
    expect(() => loadServiceAccount(join(dir, 'missing.json'))).toThrow(/Could not read/)
  })
})
