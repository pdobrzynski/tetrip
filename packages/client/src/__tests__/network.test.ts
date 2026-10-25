import { describe, it, expect } from 'vitest'
import { consoleNetworkCommands, networkShape, parseActiveNetwork } from '../platform/system.js'

describe('network conditions', () => {
  it('reads whether the device has a default network', () => {
    expect(parseActiveNetwork('Active default network: 104\n')).toBe('104')
    expect(parseActiveNetwork('Active default network: none\n')).toBeNull()
  })

  it('maps profiles to emulator console commands', () => {
    expect(consoleNetworkCommands(networkShape('edge'))).toEqual(['network speed 473.6:473.6', 'network delay 80:400'])
    expect(consoleNetworkCommands(networkShape('full'))).toEqual(['network speed full', 'network delay none'])
  })

  it('accepts custom shapes, leaving unset limits unlimited', () => {
    expect(consoleNetworkCommands(networkShape({ downKbps: 256, latencyMs: 300 }))).toEqual([
      'network speed full:256',
      'network delay 300:300',
    ])
  })

  it('rejects unknown profile names', () => {
    expect(() => networkShape('5g' as never)).toThrow("Unknown network profile '5g'")
  })
})
