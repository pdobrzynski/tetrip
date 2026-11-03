import { describe, it, expect } from 'vitest'
import { slug } from '../utils/slug.js'

// Trace zips are named with slug(); `moblight show-trace` finds them with the same function.
describe('slug', () => {
  it('turns a Vitest full name into the trace file name', () => {
    expect(slug('examples/individual/forms.individual.test.ts > Login > shows an error')).toBe(
      'examples_individual_forms_individual_test_ts_login_shows_an_error'
    )
  })

  it('trims separators and is stable on its own output', () => {
    expect(slug('  Ünïcode & spaces!  ')).toBe('n_code_spaces')
    expect(slug('emulator-5554')).toBe('emulator_5554')
    expect(slug(slug('a > b'))).toBe('a_b')
  })
})
