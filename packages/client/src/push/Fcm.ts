import { createSign } from 'crypto'
import { readFileSync } from 'fs'

/** The fields of a Firebase service account key that sending needs. */
export interface ServiceAccount {
  project_id: string
  client_email: string
  private_key: string
  token_uri: string
}

/**
 * A push message for `device.sendPush()`.
 *
 * - With `title` or `body` it is a **notification message**: the system shows
 *   it while the app is in the background; in the foreground the app's
 *   `onMessageReceived` gets it.
 * - With only `data` it is a **data message**: always delivered to the app's
 *   `onMessageReceived`, which decides what to show.
 */
export interface PushMessage {
  /** The device's FCM registration token (see `device.waitForFcmToken()`). */
  token: string
  title?: string
  body?: string
  /** Key-value payload; values are sent as strings. */
  data?: Record<string, string | number | boolean>
  /** Android notification channel for notification messages. */
  channel?: string
  /** `'high'` (default) wakes the device and delivers at once; `'normal'` may be delayed while it dozes. */
  priority?: 'high' | 'normal'
}

const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging'
const DEFAULT_TOKEN_URI = 'https://oauth2.googleapis.com/token'

/** Reads a service account key file. Errors name the file, never its contents. */
export function loadServiceAccount(file: string): ServiceAccount {
  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
  } catch (err) {
    throw new Error(`Could not read the FCM service account key ${file}: ${(err as Error).message}`)
  }
  const missing = ['project_id', 'client_email', 'private_key'].filter((k) => typeof parsed[k] !== 'string')
  if (parsed.type !== 'service_account' || missing.length) {
    throw new Error(
      `${file} is not a Firebase service account key` +
        (missing.length ? ` (missing ${missing.join(', ')})` : '') +
        '. Create one in Firebase console → Project settings → Service accounts → Generate new private key.'
    )
  }
  return {
    project_id: parsed.project_id as string,
    client_email: parsed.client_email as string,
    private_key: parsed.private_key as string,
    token_uri: typeof parsed.token_uri === 'string' ? parsed.token_uri : DEFAULT_TOKEN_URI,
  }
}

const base64url = (data: string | Buffer) => Buffer.from(data).toString('base64url')

/** A signed RS256 JWT asking for an FCM access token (Google's OAuth 2.0 service account flow). */
export function signJwt(account: ServiceAccount, nowSeconds: number): string {
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const claims = base64url(
    JSON.stringify({
      iss: account.client_email,
      scope: SCOPE,
      aud: account.token_uri,
      iat: nowSeconds,
      exp: nowSeconds + 3600,
    })
  )
  const signature = createSign('RSA-SHA256').update(`${header}.${claims}`).sign(account.private_key)
  return `${header}.${claims}.${base64url(signature)}`
}

/** The FCM HTTP v1 request body for `message`. */
export function buildFcmMessage(message: PushMessage): Record<string, unknown> {
  const { token, title, body, data, channel, priority = 'high' } = message
  const isNotification = title !== undefined || body !== undefined
  return {
    message: {
      token,
      ...(isNotification && {
        notification: { ...(title !== undefined && { title }), ...(body !== undefined && { body }) },
      }),
      ...(data && { data: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, String(v)])) }),
      android: {
        priority: priority === 'high' ? 'HIGH' : 'NORMAL',
        ...(isNotification && channel && { notification: { channel_id: channel } }),
      },
    },
  }
}

/** What went wrong, from an FCM v1 error response, with the likely fix. */
export function describeFcmError(status: number, body: string, projectId: string): string {
  let error: { status?: string; message?: string; details?: Array<{ errorCode?: string }> } = {}
  try {
    error = (JSON.parse(body) as { error?: typeof error }).error ?? {}
  } catch {
    // not JSON
  }
  const code = error.details?.find((d) => d.errorCode)?.errorCode ?? error.status
  const hint: Record<string, string> = {
    UNREGISTERED:
      'the token is no longer valid - the app was reinstalled or its data cleared. Get a fresh one with device.waitForFcmToken()',
    SENDER_ID_MISMATCH: `the token belongs to a different Firebase project than the service account (${projectId}); check the app's google-services.json`,
    INVALID_ARGUMENT: 'the message or the token is malformed',
    PERMISSION_DENIED: `the Firebase Cloud Messaging API (V1) is disabled for ${projectId}, or the service account lacks the Firebase Cloud Messaging API Admin role`,
    QUOTA_EXCEEDED: 'too many messages - FCM is throttling this project or device',
  }
  const message = error.message ?? body.slice(0, 200)
  const likely = code && hint[code]
  return `FCM answered ${status}${code ? ` ${code}` : ''}: ${message}${likely ? `\n  Likely cause: ${likely}` : ''}`
}

type Fetch = typeof fetch

/** Sends messages through FCM HTTP v1 with a service account; caches the access token until shortly before it expires. */
export class FcmSender {
  private accessToken: { value: string; expiresAt: number } | null = null

  constructor(
    readonly account: ServiceAccount,
    private readonly fetchImpl: Fetch = fetch,
    private readonly now: () => number = Date.now
  ) {}

  /** Sends `message`; resolves with FCM's message name (`projects/<id>/messages/<n>`). */
  async send(message: PushMessage): Promise<string> {
    const res = await this.fetchImpl(
      `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(this.account.project_id)}/messages:send`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${await this.token()}`, 'content-type': 'application/json' },
        body: JSON.stringify(buildFcmMessage(message)),
      }
    )
    const body = await res.text()
    if (!res.ok) throw new Error(describeFcmError(res.status, body, this.account.project_id))
    return (JSON.parse(body) as { name: string }).name
  }

  private async token(): Promise<string> {
    if (this.accessToken && this.now() < this.accessToken.expiresAt) return this.accessToken.value
    const res = await this.fetchImpl(this.account.token_uri, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: signJwt(this.account, Math.floor(this.now() / 1000)),
      }).toString(),
    })
    const body = await res.text()
    if (!res.ok) {
      throw new Error(
        `Google refused the FCM service account (${res.status}): ${body.slice(0, 200)}. Is the key revoked, or the machine's clock off?`
      )
    }
    const { access_token, expires_in } = JSON.parse(body) as { access_token: string; expires_in: number }
    this.accessToken = { value: access_token, expiresAt: this.now() + (expires_in - 60) * 1000 }
    return access_token
  }
}

/** An FCM registration token, e.g. in a request body or a log line. */
export const FCM_TOKEN_PATTERN = /[\w-]{11,}:[\w-]{100,}/

/** The token from a `POST /push-token` body: its `token` field, or the first token-shaped string. */
export function tokenFromBody(body: string): string | null {
  try {
    const json = JSON.parse(body) as unknown
    if (json && typeof json === 'object' && typeof (json as { token?: unknown }).token === 'string') {
      return (json as { token: string }).token
    }
  } catch {
    // not JSON
  }
  return FCM_TOKEN_PATTERN.exec(body)?.[0] ?? null
}
