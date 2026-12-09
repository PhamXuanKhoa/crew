'use strict'

// Build tooling. Runs after electron-builder packs the app, to place the Next
// standalone server next to it.
//
// This is done by hand rather than with electron-builder's extraResources:
// that path copied the project's entire node_modules (dev dependencies
// included) into resources/app-server. Starting from a clean directory each
// time guarantees the result is exactly what `next build` traced.
const { cp, rm } = require('node:fs/promises')
const path = require('node:path')

async function afterPack(context) {
  const resourcesDir =
    context.electronPlatformName === 'darwin'
      ? path.join(
          context.appOutDir,
          `${context.packager.appInfo.productFilename}.app`,
          'Contents',
          'Resources'
        )
      : path.join(context.appOutDir, 'resources')

  const from = path.join(context.packager.projectDir, '.next', 'standalone')
  const to = path.join(resourcesDir, 'app-server')

  // Defensive: a stray copy of the app's dependencies is dead weight, since the
  // Electron shell only loads `electron` and Node builtins.
  await rm(path.join(resourcesDir, 'node_modules'), { recursive: true, force: true })

  await rm(to, { recursive: true, force: true })
  await cp(from, to, { recursive: true })
}

module.exports = afterPack
module.exports.default = afterPack
