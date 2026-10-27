import { webcrypto } from 'crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import tls from 'tls'
import * as x509 from '@peculiar/x509'

// x509 is typed against the DOM's Crypto; Node's webcrypto is the same API.
x509.cryptoProvider.set(webcrypto as never)

const ALG = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' } as const
const DAY_MS = 86_400_000

/** Where this machine's CA lives: `~/.moblight`, or `MOBLIGHT_HOME`. */
export function moblightHome(): string {
  return process.env.MOBLIGHT_HOME || join(homedir(), '.moblight')
}

/** File name the app bundles the CA under (`res/raw/moblight_ca.pem` → `@raw/moblight_ca`). */
export const CA_FILE_NAME = 'moblight_ca.pem'

/**
 * The certificate authority behind proxy mode: one per machine, so one debug
 * build of an app (which bundles `moblight_ca.pem`) works with every test run
 * here. It signs a certificate for each host the proxy decrypts.
 */
export class CertificateAuthority {
  private readonly contexts = new Map<string, Promise<tls.SecureContext>>()

  private constructor(
    private readonly keys: webcrypto.CryptoKeyPair,
    readonly certificate: x509.X509Certificate,
    /** One key for every host certificate - only the certificate differs per host. */
    private readonly leafKeys: webcrypto.CryptoKeyPair,
    private readonly leafKeyPem: string
  ) {}

  /** Path of the CA certificate (PEM) - what the app's debug build bundles. */
  static get certificatePath(): string {
    return join(moblightHome(), CA_FILE_NAME)
  }

  /** Loads this machine's CA, creating it on first use. */
  static async load(): Promise<CertificateAuthority> {
    const dir = moblightHome()
    const certPath = join(dir, CA_FILE_NAME)
    const keyPath = join(dir, 'moblight_ca.key.json')
    let keys: webcrypto.CryptoKeyPair
    let certificate: x509.X509Certificate
    if (existsSync(certPath) && existsSync(keyPath)) {
      const { privateKey, publicKey } = JSON.parse(readFileSync(keyPath, 'utf8')) as Record<
        string,
        webcrypto.JsonWebKey
      >
      keys = {
        privateKey: await webcrypto.subtle.importKey('jwk', privateKey!, ALG, true, ['sign']),
        publicKey: await webcrypto.subtle.importKey('jwk', publicKey!, ALG, true, ['verify']),
      } as webcrypto.CryptoKeyPair
      certificate = new x509.X509Certificate(readFileSync(certPath, 'utf8'))
    } else {
      keys = (await webcrypto.subtle.generateKey(ALG, true, ['sign', 'verify'])) as webcrypto.CryptoKeyPair
      certificate = await x509.X509CertificateGenerator.createSelfSigned({
        serialNumber: randomSerial(),
        name: 'CN=moblight test CA, O=moblight',
        notBefore: new Date(Date.now() - DAY_MS),
        notAfter: new Date(Date.now() + 10 * 365 * DAY_MS),
        keys,
        signingAlgorithm: ALG,
        extensions: [
          new x509.BasicConstraintsExtension(true, 0, true),
          new x509.KeyUsagesExtension(x509.KeyUsageFlags.keyCertSign | x509.KeyUsageFlags.cRLSign, true),
          await x509.SubjectKeyIdentifierExtension.create(keys.publicKey),
        ],
      })
      mkdirSync(dir, { recursive: true })
      // The private key: anyone holding it can intercept this machine's test traffic.
      writeFileSync(
        keyPath,
        JSON.stringify({
          privateKey: await webcrypto.subtle.exportKey('jwk', keys.privateKey),
          publicKey: await webcrypto.subtle.exportKey('jwk', keys.publicKey),
        }),
        { mode: 0o600 }
      )
      writeFileSync(certPath, certificate.toString('pem'))
    }
    const leafKeys = (await webcrypto.subtle.generateKey(ALG, true, ['sign', 'verify'])) as webcrypto.CryptoKeyPair
    const leafKeyPem = x509.PemConverter.encode(
      await webcrypto.subtle.exportKey('pkcs8', leafKeys.privateKey),
      'PRIVATE KEY'
    )
    return new CertificateAuthority(keys, certificate, leafKeys, leafKeyPem)
  }

  /** A TLS context presenting a certificate for `host`, signed by this CA. Cached per host. */
  contextFor(host: string): Promise<tls.SecureContext> {
    let context = this.contexts.get(host)
    if (!context) {
      context = this.issue(host)
      this.contexts.set(host, context)
    }
    return context
  }

  private async issue(host: string): Promise<tls.SecureContext> {
    const cert = await x509.X509CertificateGenerator.create({
      serialNumber: randomSerial(),
      subject: `CN=${host}`,
      issuer: this.certificate.subject,
      notBefore: new Date(Date.now() - DAY_MS),
      // Android rejects server certificates valid for more than 825 days.
      notAfter: new Date(Date.now() + 365 * DAY_MS),
      signingAlgorithm: ALG,
      publicKey: this.leafKeys.publicKey,
      signingKey: this.keys.privateKey,
      extensions: [
        new x509.SubjectAlternativeNameExtension([{ type: isIp(host) ? 'ip' : 'dns', value: host }]),
        new x509.ExtendedKeyUsageExtension([x509.ExtendedKeyUsage.serverAuth]),
        new x509.BasicConstraintsExtension(false),
        await x509.AuthorityKeyIdentifierExtension.create(this.keys.publicKey),
      ],
    })
    return tls.createSecureContext({
      key: this.leafKeyPem,
      cert: `${cert.toString('pem')}\n${this.certificate.toString('pem')}`,
    })
  }
}

function randomSerial(): string {
  const bytes = webcrypto.getRandomValues(new Uint8Array(8))
  bytes[0]! &= 0x7f // positive
  return Buffer.from(bytes).toString('hex')
}

function isIp(host: string): boolean {
  return /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':')
}
