import { Command } from 'commander'
import { copyFileSync, mkdirSync } from 'fs'
import path from 'path'

const NETWORK_SECURITY_CONFIG = `<!-- src/debug/res/xml/network_security_config.xml -->
<network-security-config>
    <debug-overrides>
        <trust-anchors>
            <certificates src="system" />
            <certificates src="@raw/moblight_ca" />
        </trust-anchors>
    </debug-overrides>
</network-security-config>

<!-- src/debug/AndroidManifest.xml -->
<application android:networkSecurityConfig="@xml/network_security_config" />`

export const caCommand = new Command('ca')
  .description("Print (or copy) this machine's moblight CA - what an app's debug build trusts for api.proxy")
  .option('-o, --out <dir>', 'Copy the certificate into this directory, e.g. app/src/debug/res/raw')
  .action(async (opts: { out?: string }) => {
    const { CertificateAuthority, CA_FILE_NAME } = await import('@moblight/client/internal')
    await CertificateAuthority.load()
    const source = CertificateAuthority.certificatePath
    console.log(`moblight CA: ${source}`)
    if (opts.out) {
      mkdirSync(opts.out, { recursive: true })
      const target = path.join(opts.out, CA_FILE_NAME)
      copyFileSync(source, target)
      console.log(`Copied to:   ${target}`)
    } else {
      console.log(`Copy it into the app's debug resources:  moblight ca --out app/src/debug/res/raw`)
    }
    console.log(
      `\nThen let the debug build trust it (debug-overrides apply to debuggable builds only):\n\n${NETWORK_SECURITY_CONFIG}\n` +
        `\nIf the app already has a network_security_config.xml, add the <debug-overrides> block to it` +
        `\ninstead, and keep the manifest's existing android:networkSecurityConfig.\n` +
        `\nThe CA is this machine's: a debug build that bundles it works with tests run here. Its private key` +
        `\nstays next to it - anyone holding it could read this machine's test traffic.`
    )
  })
