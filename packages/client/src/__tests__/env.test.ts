import { describe, it, expect, afterEach } from 'vitest'
import { envNumber } from '../utils/env.js'

describe('envNumber', () => {
  afterEach(() => {
    delete process.env.TETRIP_TEST_TIMEOUT
  })

  it('falls back when the variable is unset or empty', () => {
    expect(envNumber('TETRIP_TEST_TIMEOUT', 5000)).toBe(5000)
    process.env.TETRIP_TEST_TIMEOUT = ' '
    expect(envNumber('TETRIP_TEST_TIMEOUT', 5000)).toBe(5000)
  })

  it('reads integers and decimals', () => {
    process.env.TETRIP_TEST_TIMEOUT = '12000'
    expect(envNumber('TETRIP_TEST_TIMEOUT', 5000)).toBe(12000)
    process.env.TETRIP_TEST_TIMEOUT = '0.05'
    expect(envNumber('TETRIP_TEST_TIMEOUT', 0.1)).toBe(0.05)
  })

  it('rejects values that would become NaN or negative', () => {
    process.env.TETRIP_TEST_TIMEOUT = '10s'
    expect(() => envNumber('TETRIP_TEST_TIMEOUT', 5000)).toThrow(
      /TETRIP_TEST_TIMEOUT must be a non-negative number, got '10s'/
    )
    process.env.TETRIP_TEST_TIMEOUT = '-1'
    expect(() => envNumber('TETRIP_TEST_TIMEOUT', 5000)).toThrow(/non-negative/)
  })
})
