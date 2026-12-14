// Starts Vitest. Use this (via `npm run test`) instead of calling `vitest` directly.
//
// Why it exists: on Windows, Vitest 5.1 loads two copies of itself when it is started through a
// path with a lower-case drive letter (`d:\...` instead of `D:\...`), which is what some shells
// and editor terminals hand to child processes. Node treats the two spellings as different
// modules, the test files then talk to a copy that was never set up, and every file fails with
// "TypeError: Cannot read properties of undefined (reading 'config')" before a single test runs.
// Starting Vitest through an upper-case drive letter avoids it. See docs/DECISIONS.md, D15.
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const upperCaseDrive = (file) => file.replace(/^[a-z]:/, (drive) => drive.toUpperCase())

const root = upperCaseDrive(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'))
const entry = path.join(root, 'node_modules', 'vitest', 'vitest.mjs')

const result = spawnSync(process.execPath, [entry, ...process.argv.slice(2)], { cwd: root, stdio: 'inherit' })
if (result.error) throw result.error
process.exit(result.status ?? 1)
