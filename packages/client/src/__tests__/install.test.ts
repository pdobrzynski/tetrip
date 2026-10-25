import { describe, it, expect } from 'vitest'
import { explainInstallFailure, parseInstallResult } from '../platform/install.js'

describe('adb install output', () => {
  it('recognises success', () => {
    expect(parseInstallResult('Performing Streamed Install\nSuccess\n')).toEqual({ ok: true })
  })

  it('reads the failure code and detail', () => {
    expect(
      parseInstallResult(
        'Performing Streamed Install\nadb: failed to install app.apk: Failure [INSTALL_FAILED_VERSION_DOWNGRADE: Downgrade detected: Update version code 1 is older than current 2]'
      )
    ).toEqual({
      ok: false,
      code: 'INSTALL_FAILED_VERSION_DOWNGRADE',
      detail: 'Downgrade detected: Update version code 1 is older than current 2',
    })
    expect(parseInstallResult('Failure [INSTALL_FAILED_INSUFFICIENT_STORAGE]')).toEqual({
      ok: false,
      code: 'INSTALL_FAILED_INSUFFICIENT_STORAGE',
      detail: '',
    })
  })

  it('finds codes printed without the Failure [] wrapper', () => {
    expect(
      parseInstallResult(
        'adb: failed to install a.apk: INSTALL_FAILED_UPDATE_INCOMPATIBLE: Existing package signatures do not match'
      )
    ).toMatchObject({ ok: false, code: 'INSTALL_FAILED_UPDATE_INCOMPATIBLE' })
  })

  it('keeps the last lines of unknown output', () => {
    expect(parseInstallResult('adb: device offline')).toEqual({
      ok: false,
      code: 'UNKNOWN',
      detail: 'adb: device offline',
    })
  })

  it('explains the common failures', () => {
    expect(explainInstallFailure('INSTALL_FAILED_VERSION_DOWNGRADE')).toContain('downgrade: true')
    expect(explainInstallFailure('INSTALL_FAILED_UPDATE_INCOMPATIBLE')).toContain('different key')
    expect(explainInstallFailure('INSTALL_FAILED_SOMETHING_NEW')).toBeNull()
  })
})
