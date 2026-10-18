import { describe, it, expect, afterEach } from 'vitest'
import { envNumber } from '../utils/env.js'

describe('envNumber', () => {
  afterEach(() => {
    delete process.env.MOBLIGHT_TEST_TIMEOUT
  })

  it('falls back when the variable is unset or empty', () => {
    expect(envNumber('MOBLIGHT_TEST_TIMEOUT', 5000)).toBe(5000)
    process.env.MOBLIGHT_TEST_TIMEOUT = ' '
    expect(envNumber('MOBLIGHT_TEST_TIMEOUT', 5000)).toBe(5000)
  })

  it('reads integers and decimals', () => {
    process.env.MOBLIGHT_TEST_TIMEOUT = '12000'
    expect(envNumber('MOBLIGHT_TEST_TIMEOUT', 5000)).toBe(12000)
    process.env.MOBLIGHT_TEST_TIMEOUT = '0.05'
    expect(envNumber('MOBLIGHT_TEST_TIMEOUT', 0.1)).toBe(0.05)
  })

  it('rejects values that would become NaN or negative', () => {
    process.env.MOBLIGHT_TEST_TIMEOUT = '10s'
    expect(() => envNumber('MOBLIGHT_TEST_TIMEOUT', 5000)).toThrow(
      /MOBLIGHT_TEST_TIMEOUT must be a non-negative number, got '10s'/
    )
    process.env.MOBLIGHT_TEST_TIMEOUT = '-1'
    expect(() => envNumber('MOBLIGHT_TEST_TIMEOUT', 5000)).toThrow(/non-negative/)
  })
})
