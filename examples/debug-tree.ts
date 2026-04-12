// /**
//  * Tree debugger — logs every node in the accessibility tree so you can see
//  * exactly what locator strategies are available.
//  *
//  * Run:  npx ts-node examples/debug-tree.ts
//  * Prereq: mob connect (daemon running, port 7777 forwarded)
//  */

// import { Device } from '../packages/client/src'
// import { AccessibilityNode } from '../packages/client/src'
// import { describe, it, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'


// // ── printer ───────────────────────────────────────────────────────────────────

// function printNode(node: AccessibilityNode, depth = 0): void {
//   const indent = '  '.repeat(depth)
//   const parts: string[] = []

//   // ── text-based locators ───────────────────────────────────────────────────
//   if (node.text)         parts.push(`text:        "${node.text}"`)
//   if (node.content_desc) parts.push(`contentDesc: "${node.content_desc}"`)

//   // ── id-based locators ─────────────────────────────────────────────────────
//   if (node.resource_id)  parts.push(`resourceId:  "${node.resource_id}"`)

//   // ── class (useful for filtering input fields, buttons, etc.) ─────────────
//   if (node.class_name)   parts.push(`className:   "${node.class_name}"`)

//   // ── state flags ───────────────────────────────────────────────────────────
//   const flags: string[] = []
//   if (node.visible)   flags.push('visible')
//   if (!node.visible)  flags.push('HIDDEN')
//   if (node.enabled)   flags.push('enabled')
//   if (!node.enabled)  flags.push('DISABLED')
//   if (node.clickable) flags.push('clickable')
//   if (node.focused)   flags.push('focused')
//   if (node.checked)   flags.push('checked')
//   if (flags.length)   parts.push(`flags:       [${flags.join(', ')}]`)

//   // ── bounds ────────────────────────────────────────────────────────────────
//   const b = node.bounds
//   const w = b.right - b.left
//   const h = b.bottom - b.top
//   parts.push(`bounds:      (${b.left},${b.top}) ${w}×${h}px`)
//   // Copy-paste ready — paste either form directly into getByBounds()
//   parts.push(`getByBounds: { left: ${b.left}, top: ${b.top}, width: ${w}, height: ${h} }`)
//   parts.push(`           | { left: ${b.left}, top: ${b.top}, right: ${b.right}, bottom: ${b.bottom} }`)

//   if (parts.length === 0) {
//     // Node has no identifiable properties — still show class so tree shape is visible
//     parts.push(`className: "${node.class_name}" (no text / id)`)
//   }

//   console.log(`${indent}┌ ${parts[0]}`)
//   for (const p of parts.slice(1)) {
//     console.log(`${indent}│ ${p}`)
//   }

//   for (const child of node.children ?? []) {
//     printNode(child, depth + 1)
//   }
// }

// function printTree(nodes: AccessibilityNode[]): void {
//   console.log('\n══ Accessibility Tree ══════════════════════════════════════════\n')
//   for (const n of nodes) printNode(n, 0)
//   console.log('\n════════════════════════════════════════════════════════════════\n')
// }

// // ── scenario ──────────────────────────────────────────────────────────────────

// // it('grab locators', async () => {
// //   const device = await Device.connect()
// //   printTree((await device['grpc'].getTree()).nodes)
// //   const saveBtn = device.getByText('Save')
// //   const firstName = device.getByText('First name')
// //   const lastName = device.getByText('Last name')
// //   const phone = device.getByText('Phone')

// //   await device.batch()
// //   .typeInto(firstName, 'John')
// //   .typeInto(lastName, 'Doe')
// //   .typeInto(phone, '123456789')
// //   .tap(saveBtn)
// //   .run()

// //   await device.disconnect()
// // })
//   // const device = await Device.connect()
//   // console.log('Connected.\n')

//   // ── Step 1: login screen ─────────────────────────────────────────────────
//   // await device.waitFor(tree => tree.nodes.some(n => n.text === 'Log in'), 10_000)
//   // console.log('=== LOGIN SCREEN ===')
//   // printTree((await device['grpc'].getTree()).nodes)

//   // ── Step 2: submit with valid credentials ─────────────────────────────────
//   // await device.typeIntoNth(0, 'user@nova.test')
//   // await device.typeIntoNth(1, 'password123')
//   // await device.tapByText('Log in')

//   // ── Step 3: spinner ───────────────────────────────────────────────────────
//   // Brief window — catch it if you can
//   // await device.waitFor(tree => tree.nodes.some(n => n.resource_id?.endsWith('spinner_login')), 3_000)
//   //   .catch(() => { /* spinner may already be gone */ })
//   // console.log('=== LOADING SPINNER (if visible) ===')
//   // printTree((await device['grpc'].getTree()).nodes)

//   // ── Step 4: dashboard ─────────────────────────────────────────────────────
//   // await device.waitFor(tree => tree.nodes.some(n => n.text === 'Dashboard'), 10_000)
//   // console.log('=== DASHBOARD ===')
//   // printTree((await device['grpc'].getTree()).nodes)

//   //console.log('=== LIST ===')
//   // await device.tapByText('List')
//   // await device.waitFor(tree => tree.nodes.some(n => n.text === 'Item 1'), 10_000)
//   // printTree((await device['grpc'].getTree()).nodes)

//   // await device.disconnect()


// //main().catch(err => { console.error(err); process.exit(1) })
