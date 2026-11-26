import { describe, it, expect } from 'vitest'
import { assignPorts, parseForwards } from '../ports'

const PHONE = 'adb-R5CW92ELKTY-1xfs6z._adb-tls-connect._tcp'
const EMU = 'emulator-5554'

describe('parseForwards', () => {
  it('reads `adb forward --list` and skips other forward kinds', () => {
    const out = `${PHONE} tcp:7777 tcp:7777\r\n${EMU} tcp:7778 tcp:7777\n${EMU} localabstract:foo tcp:1\n\n`
    expect(parseForwards(out)).toEqual([
      { serial: PHONE, local: 7777, remote: 7777 },
      { serial: EMU, local: 7778, remote: 7777 },
    ])
  })
})

describe('assignPorts', () => {
  it('gives each device base + its position when nothing is forwarded', () => {
    expect(assignPorts([PHONE, EMU], 7777, 7777, [])).toEqual([7777, 7778])
  })

  it("does not take another device's port when one device is targeted", () => {
    const forwards = [{ serial: PHONE, local: 7777, remote: 7777 }]
    expect(assignPorts([EMU], 7777, 7777, forwards)).toEqual([7778])
  })

  it('keeps the port a device is already forwarded on', () => {
    const forwards = [
      { serial: PHONE, local: 7777, remote: 7777 },
      { serial: EMU, local: 7778, remote: 7777 },
    ]
    expect(assignPorts([EMU], 7777, 7777, forwards)).toEqual([7778])
    expect(assignPorts([EMU, PHONE], 7777, 7777, forwards)).toEqual([7778, 7777])
  })

  it('skips ports forwarded to something other than the daemon', () => {
    const forwards = [{ serial: EMU, local: 7777, remote: 8080 }]
    expect(assignPorts([EMU], 7777, 7777, forwards)).toEqual([7778])
  })

  it('never hands the same port to two devices', () => {
    const forwards = [{ serial: EMU, local: 7778, remote: 7777 }]
    expect(assignPorts([PHONE, 'other', EMU], 7777, 7777, forwards)).toEqual([7777, 7779, 7778])
  })
})
