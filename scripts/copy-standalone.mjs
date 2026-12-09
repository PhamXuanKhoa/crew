// Build tooling, not app or server code. `next build` with output:'standalone'
// emits a self-contained server but leaves out the static assets, which must be
// copied in before packaging (or before running the standalone server directly).
import { cp } from 'node:fs/promises'

await cp('.next/static', '.next/standalone/.next/static', { recursive: true, force: true })
await cp('public', '.next/standalone/public', { recursive: true, force: true })
