import { describe, it, expect } from 'vitest'

// Smoke-test: a user test file does
//   import { test, expect } from '@moblight/client/fixtures'
// which Vitest resolves to the compiled dist/fixtures.js. After the ESM
// migration this should load cleanly under Vitest 4 (which rejects
// require('vitest') from CJS callers). If this test ever breaks, our
// published fixtures bundle is unloadable for end users.
describe('compiled fixtures bundle loads under current Vitest', () => {
  it('loads via the published exports map (ESM import)', async () => {
    const mod = await import('@moblight/client/fixtures')
    expect(typeof mod.makeTest).toBe('function')
    expect(typeof mod.test).toBe('function')
    expect(typeof mod.expect).toBe('function')
    expect(typeof mod.configureTest).toBe('function')
    expect(typeof mod.defaultShouldRetry).toBe('function')
  })
})
