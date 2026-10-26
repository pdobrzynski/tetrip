import type { RestoreRegistry } from '../platform/Restore.js'
import { settingValue } from '../platform/system.js'

/** Restore key of the device's HTTP proxy. */
export const HTTP_PROXY_KEY = 'http proxy'

/**
 * Points the device's global HTTP proxy at `127.0.0.1:<port>` (the mock
 * server, through `adb reverse`); apps pick the change up while running. Put
 * back when `restore` runs - or on the next connection, if the process dies
 * first. Does nothing when already pointed there by this registry.
 */
export async function pointProxyAt(
  shell: (...args: string[]) => Promise<string>,
  restore: RestoreRegistry,
  port: number
): Promise<void> {
  if (restore.has(HTTP_PROXY_KEY)) return
  const previous = settingValue(await shell('settings', 'get', 'global', 'http_proxy'))
  await restore.register({
    key: HTTP_PROXY_KEY,
    undo:
      previous && previous !== ':0'
        ? [{ shell: ['settings', 'put', 'global', 'http_proxy', previous] }]
        : [
            // ':0' makes ConnectivityService drop the proxy it copied into
            // global_http_proxy_*; deleting http_proxy alone leaves that copy live.
            { shell: ['settings', 'put', 'global', 'http_proxy', ':0'] },
            { shell: ['settings', 'delete', 'global', 'http_proxy'] },
            { shell: ['settings', 'delete', 'global', 'global_http_proxy_host'] },
            { shell: ['settings', 'delete', 'global', 'global_http_proxy_port'] },
            { shell: ['settings', 'delete', 'global', 'global_http_proxy_exclusion_list'] },
          ],
  })
  await shell('settings', 'put', 'global', 'http_proxy', `127.0.0.1:${port}`)
}
