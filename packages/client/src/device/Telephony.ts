import { parseCallState } from '../platform/system.js'
import { DEFAULT_TIMEOUT, DeviceContext, emulatorConsole, pollShell, requireFeature } from './context.js'

/** `TelephonyManager.CALL_STATE_*`. */
const CALL_IDLE = 0
const CALL_OFFHOOK = 2

/** Incoming calls and SMS through the Android Emulator console. */
export class Telephony {
  constructor(private readonly ctx: DeviceContext) {}

  async simulateIncomingCall(stack: string, number: string): Promise<void> {
    requireFeature(this.ctx, 'emulator.console', 'simulateIncomingCall()', 'the Android Emulator console', stack)
    const startedAt = Date.now()
    await this.ctx.restore.register({ key: `call ${number}`, undo: [{ console: `gsm cancel ${number}` }] })
    await emulatorConsole(this.ctx).run(`gsm call ${number}`)
    // The radio reports the call ringing before Telecom has taken it - only then does the call button answer it.
    await pollShell(
      this.ctx,
      'dumpsys telecom | grep -m1 -E "Call id=[^,]*, state=RINGING"',
      (out) => out.includes('state=RINGING'),
      DEFAULT_TIMEOUT,
      `simulateIncomingCall(${number}): the call did not ring`,
      stack
    )
    this.ctx.emitSystem('simulateIncomingCall', number, startedAt)
  }

  async answerCall(stack: string): Promise<void> {
    const startedAt = Date.now()
    await this.ctx.tunnel.shell('input', 'keyevent', 'KEYCODE_CALL')
    await this.waitForCallState(CALL_OFFHOOK, 'answerCall(): the call was not answered - is one ringing?', stack)
    this.ctx.emitSystem('answerCall', undefined, startedAt)
  }

  async endCall(stack: string, number: string): Promise<void> {
    requireFeature(this.ctx, 'emulator.console', 'endCall()', 'the Android Emulator console', stack)
    const startedAt = Date.now()
    await emulatorConsole(this.ctx).run(`gsm cancel ${number}`)
    await this.waitForCallState(CALL_IDLE, `endCall(${number}): the call did not end`, stack)
    await this.ctx.restore.forget(`call ${number}`)
    this.ctx.emitSystem('endCall', number, startedAt)
  }

  async simulateSms(stack: string, number: string, text: string): Promise<void> {
    requireFeature(this.ctx, 'emulator.console', 'simulateSms()', 'the Android Emulator console', stack)
    const startedAt = Date.now()
    await emulatorConsole(this.ctx).run(`sms send ${number} ${text}`)
    this.ctx.emitSystem('simulateSms', `${number}: ${text}`, startedAt)
  }

  private waitForCallState(state: number, message: string, stack: string): Promise<void> {
    return pollShell(
      this.ctx,
      'dumpsys telephony.registry | grep -m1 mCallState=',
      (out) => parseCallState(out) === state,
      DEFAULT_TIMEOUT,
      message,
      stack
    )
  }
}
