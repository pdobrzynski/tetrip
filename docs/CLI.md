# CLI reference

The `tetrip` command sets up projects, prepares devices and runs tests. Run it with `npx tetrip <command>` from the folder that holds `tetrip.config.ts`.

| Command | Description |
|---|---|
| [`tetrip init`](#tetrip-init) | Create a config and an example test |
| [`tetrip install`](#tetrip-install) | Install the daemon APK on devices |
| [`tetrip connect`](#tetrip-connect) | Start the daemon and open port forwards |
| [`tetrip disconnect`](#tetrip-disconnect) | Stop the daemon and remove port forwards |
| [`tetrip run`](#tetrip-run-patterns) | Run the tests |
| [`tetrip show-trace`](#tetrip-show-trace-target) | Open the trace viewer |
| [`tetrip serve`](#tetrip-serve) | Open the live inspector |
| [`tetrip doctor`](#tetrip-doctor) | Show which features work on each device |
| [`tetrip ca`](#tetrip-ca) | Show the certificate authority for proxy mode |

## Project

### tetrip init

Writes `tetrip.config.ts` and `tests/example.test.ts` in the current folder.

| Option | Description |
|---|---|
| `--examples` | Also copy the example tests to `./examples` |
| `--force` | Overwrite existing files |

## Device

### tetrip install

Installs the daemon APK on connected devices.

| Option | Description |
|---|---|
| `-s, --serial <serial>` | Install on one device |

With no serial, installs on the devices from the config, or on every device from `adb devices`. Set `daemon.apkPath` in the config to install a custom APK.

If the daemon on the device was signed with another key, the command uninstalls it and installs it again.

### tetrip connect

Starts the daemon on connected devices and opens the ADB port forwards.

| Option | Description |
|---|---|
| `-s, --serial <serial>` | Connect one device |
| `--timeout <ms>` | Time to wait for each daemon. Default: `15000` |

If an earlier test run crashed or was stopped before it undid its device changes, such as dark mode or the network, the command undoes them and prints which.

### tetrip disconnect

Stops the daemon and removes the port forward. It also undoes device changes left by a crashed run and turns off the daemon's notification listener. Android then turns off the daemon's keyboard hider, so the on-screen keyboard shows as usual.

| Option | Description |
|---|---|
| `-s, --serial <serial>` | Disconnect one device |

### tetrip doctor

Shows what each connected device can do: the kind of device, its Android API level, the connection, Google Play services, and which features work there. On devices with Play services it also shows whether Play Protect checks installs over adb. When it does, `installApp()` can be held by a prompt on the device.

| Option | Description |
|---|---|
| `-s, --serial <serial>` | Check one device |
| `-a, --app <package>` | Also show an installed app: its version, whether it is debuggable, and which installer installed it |

```
emulator-5554  Google sdk_gphone64_x86_64, API 34
  kind           emulator (console reachable)
  connection     usb / local
  Play services  yes
  verify adb installs  off
  features
    ✓ emulator.console
    ✓ network.offline
    ✓ network.throttle
    ✗ push.fcm  - TETRIP_FCM_SERVICE_ACCOUNT is not set (path to the Firebase service account key)
```

See [Device capabilities](/docs#device-capabilities) for what each feature needs.

## Testing

### tetrip run [patterns...]

Checks the daemons and runs the tests with Vitest.

| Option | Description |
|---|---|
| `-s, --serial <serials>` | Comma-separated device serials |
| `--no-device` | Run without devices, even if one is connected. Tests that use a device are skipped |
| `-w, --workers <n>` | Number of workers. Default: one per device |
| `-t, --test-name-pattern <pattern>` | Run only tests whose name matches the regular expression |
| `--reporter <names>` | Comma-separated Vitest reporters, such as `verbose` or `json`, in place of the config's |
| `--auto-connect` | Start daemons that are not reachable |
| `--skip-check` | Do not check the daemons before the run |

Put options before the paths. Paths are passed to Vitest as filters.

When no device is found, the command still runs the tests. Tests that use a device fail. With `--no-device`, they are skipped instead, and the command lists them at the end. It doesn't look for devices or check daemons. See [Which devices are used](/docs#which-devices-are-used).

With `animations: false` in the config, the command turns off animations on every device for the run and turns them back on after it, also when you stop it with Ctrl+C.

The command exits with code `1` when a test fails.

## Tools

### tetrip show-trace [target]

Opens the trace viewer.

| Option | Description |
|---|---|
| `-d, --dir <dir>` | Trace folder. Default: `results/traces` |
| `-p, --port <port>` | Viewer port. Default: `4444` |

### tetrip serve

Opens the live inspector for a connected device.

| Option | Description |
|---|---|
| `-p, --port <port>` | Inspector port. Default: `4445` |
| `-g, --grpc-port <port>` | Local port of the device. Default: `7777` |
| `-s, --serial <serial>` | Device serial. Default: the device forwarded to `--grpc-port` |
| `--app <package>` | Show this app's requests first in the network panel. Default: `TETRIP_APP`, then `app` from the config |
| `--inspect <hosts>` | Comma-separated hosts to decrypt and show in full in the network panel |
| `--no-network` | Leave the device's HTTP proxy alone. The network panel stays empty |

The network panel sets the device's HTTP proxy while the inspector runs, and sets it back when it stops. Requests to the hosts in `--inspect` and in `api.proxy` of the config are decrypted when the app trusts the [Tetrip CA](/docs#trust-the-tetrip-ca). For other hosts, the panel shows only the host.

### tetrip ca

Shows where the certificate authority for [proxy mode](/docs#proxy-mode) is, and the network security config that makes an app's debug build trust it. Tetrip creates it on first use, in `~/.tetrip` or `TETRIP_HOME`.

| Option | Description |
|---|---|
| `-o, --out <dir>` | Copy the certificate into this folder, for example `app/src/debug/res/raw` |

```bash
npx tetrip ca --out app/src/debug/res/raw
```
