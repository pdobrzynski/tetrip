/**
 * Shared setup for the examples. Every test starts from a cold app launch, so
 * a test that fails half-way never leaves the next one on the wrong screen.
 */

import type { Device } from '../../packages/client/src/Device'

export const APP = 'com.tetrip.testapp'

/**
 * Dismisses a permission dialog left open by an earlier test. It belongs to the
 * system's permission controller, so it survives a force-stop of the app.
 */
async function dismissLeftoverDialog(device: Device): Promise<void> {
  const deny = device.getById('permission_deny_button')
  if (await deny.isVisible()) await deny.tap()
}

/**
 * Closes "isn't responding" dialogs of other apps - on a slow emulator the
 * launcher often freezes, and its dialog hides the app from the tree. Closes
 * one that is already open and every one that appears later.
 */
export async function closeSystemAnrs(device: Device): Promise<void> {
  device.on('anr', (dialog) => {
    if (dialog.appLabel !== 'Tetrip Test App') dialog.close().catch(() => {})
  })
  const close = device.getById('aerr_close')
  if (await close.isVisible()) await close.tap()
}

/**
 * Cold-starts the app straight on `screen` through its `tetrip://open/<screen>`
 * link, with the dashboard behind it as after a login - much faster than logging
 * in. Resolves once `screenId` is on screen.
 */
export async function openAt(device: Device, screen: string, screenId: string): Promise<void> {
  await dismissLeftoverDialog(device)
  await device.stopApp(APP)
  await device.openDeepLink(`tetrip://open/${screen}`, APP)
  await device.getById(screenId).waitFor({ timeout: 15_000 })
}

/** Cold-starts the app (keeping its data and permissions); resolves on the login screen. */
export async function openLogin(device: Device): Promise<void> {
  await dismissLeftoverDialog(device)
  await device.launchApp(APP, { restart: true })
  await device.getById('input_email').waitFor({ timeout: 15_000 })
}

/**
 * Cold-starts the app already logged in: its debug build reads the session
 * token from the `authToken` launch extra. Resolves on the dashboard.
 */
export async function openLoggedIn(device: Device, token: string): Promise<void> {
  await dismissLeftoverDialog(device)
  await device.launchApp(APP, { restart: true, extras: { authToken: token } })
  await device.getByContentDesc('Dashboard screen').waitFor({ timeout: 15_000 })
}

/** Logs in from the login screen; resolves on the dashboard. */
export async function login(device: Device): Promise<void> {
  await device.getById('input_email').type('user@tetrip.test')
  await device.getById('input_password').type('password123')
  await device.getById('btn_login').tap()
  await device.getByContentDesc('Dashboard screen').waitFor({ timeout: 10_000 })
}

/** From the dashboard, opens a screen via its navigation button and waits for its root node. */
export async function openScreen(device: Device, navContentDesc: string, screenId: string): Promise<void> {
  await device.getByContentDesc(navContentDesc).tap()
  await device.getById(screenId).waitFor({ timeout: 5_000 })
}
