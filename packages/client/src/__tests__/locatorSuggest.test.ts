import { describe, it, expect } from 'vitest'
import { suggestLocators } from '../state/locatorSuggest.js'

describe('suggestLocators()', () => {
  it('names an input by its hint, not by what was typed into it', () => {
    const email = { className: 'android.widget.EditText', editable: true, text: 'a@b.c', hint: 'Email' }
    const title = { className: 'android.widget.TextView', text: 'Sign in' }
    expect(suggestLocators(email, [email, title])[0]).toMatchObject({ code: "getByText('Email')", unique: true })
  })

  it('counts a label and an input hint with the same text as two matches', () => {
    const label = { className: 'android.widget.TextView', text: 'Email' }
    const field = { className: 'android.widget.EditText', editable: true, hint: 'Email' }
    const text = suggestLocators(field, [label, field]).find((s) => s.field === 'text')
    expect(text).toMatchObject({ code: "getByText('Email')", unique: false, matches: 2 })
    const combo = suggestLocators(field, [label, field]).find((s) => s.field === 'className+text')
    expect(combo).toMatchObject({ code: "locator({ text: 'Email', className: 'EditText' })", unique: true })
  })

  it('ignores the hint of a node that is not an input', () => {
    const inner = { className: 'android.widget.TextView', hint: 'Search…' }
    expect(suggestLocators(inner, [inner])).toEqual([])
  })
})
