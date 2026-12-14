import { app, BrowserWindow, dialog, shell } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { appendFileSync, chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/**
 * The packaged app runs the Next server in production mode, so chat history
 * (localStorage) and the model-profile cookie are keyed to this origin. It must
 * stay identical between launches, otherwise both look wiped on every restart.
 */
const SERVER_HOST = '127.0.0.1'
const SERVER_PORT = 3210
const SERVER_ORIGIN = `http://${SERVER_HOST}:${SERVER_PORT}`

/** Used only when the Next dev server is already running on port 3000. */
const DEV_ORIGIN = 'http://localhost:3000'

const SECRET_FILE_NAME = 'model-credentials.secret'
const LOG_FILE_NAME = 'crew-desktop.log'
const MIN_SECRET_LENGTH = 32

const isDev = process.argv.includes('--dev')

let serverProcess: ChildProcess | null = null

function logPath(): string {
  return path.join(app.getPath('userData'), LOG_FILE_NAME)
}

/**
 * A packaged app has no console, so stdout/stderr are invisible. Everything
 * goes to a file in the user data directory instead.
 */
function log(message: string): void {
  const line = `[${new Date().toISOString()}] ${message}\n`
  try {
    appendFileSync(logPath(), line)
  } catch {
    // Nothing else we can do if even the log is unwritable.
  }
}

process.on('uncaughtException', (error) => log(`uncaughtException: ${String(error)}`))
process.on('unhandledRejection', (reason) => log(`unhandledRejection: ${String(reason)}`))

function standaloneRoot(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'app-server')
    : path.join(app.getAppPath(), '.next', 'standalone')
}

/**
 * MODEL_CREDENTIALS_SECRET derives the AES key that encrypts stored model API
 * keys, so it must survive for the life of the install: a new value makes every
 * saved key undecryptable. Generate it once on first run and keep it in the
 * user data directory.
 */
function findLegacySecretPath(): string | null {
  // The pre-rename app stored its secret in a user data folder named after
  // the old product (packaged builds) or package (dev builds).
  const appData = app.getPath('appData')
  for (const folder of ['Dots', 'dots']) {
    const candidate = path.join(appData, folder, SECRET_FILE_NAME)
    if (existsSync(candidate)) return candidate
  }
  return null
}

function getOrCreateSecret(): string {
  const secretPath = path.join(app.getPath('userData'), SECRET_FILE_NAME)

  if (existsSync(secretPath)) {
    const existing = readFileSync(secretPath, 'utf8').trim()
    if (existing.length >= MIN_SECRET_LENGTH) return existing
  }

  // Pre-rename migration: reuse the secret kept by the old install so model
  // credentials encrypted before the rename stay decryptable.
  const legacyPath = findLegacySecretPath()
  if (legacyPath) {
    const legacy = readFileSync(legacyPath, 'utf8').trim()
    if (legacy.length >= MIN_SECRET_LENGTH) {
      try {
        writeFileSync(secretPath, legacy, { mode: 0o600 })
        try {
          chmodSync(secretPath, 0o600)
        } catch {
          // Best effort: not every filesystem honours POSIX permission bits.
        }
      } catch {
        // Best effort: the secret is still returned and used this launch.
      }
      return legacy
    }
  }

  const secret = randomBytes(32).toString('hex')
  writeFileSync(secretPath, secret, { mode: 0o600 })
  try {
    chmodSync(secretPath, 0o600)
  } catch {
    // Best effort: not every filesystem honours POSIX permission bits.
  }
  return secret
}

function startServer(): void {
  const root = standaloneRoot()
  const entry = path.join(root, 'server.js')

  log(`Starting embedded server: ${entry}`)
  log(`Server entry exists: ${existsSync(entry)}`)

  serverProcess = spawn(process.execPath, [entry], {
    cwd: root,
    env: {
      ...process.env,
      // Run Electron's bundled runtime as a plain Node process for the server.
      ELECTRON_RUN_AS_NODE: '1',
      NODE_ENV: 'production',
      PORT: String(SERVER_PORT),
      HOSTNAME: SERVER_HOST,
      MODEL_CREDENTIALS_SECRET: getOrCreateSecret(),
      // A desktop app is expected to reach the user's own local model runners
      // (Ollama, LM Studio). The endpoint guard blocks private addresses in
      // production unless this is set.
      ALLOW_PRIVATE_MODEL_ENDPOINTS: 'true',
    },
    // Piped, not inherited: a packaged GUI app has no console to inherit, and
    // the server's own output is the main clue when startup goes wrong.
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })

  serverProcess.on('spawn', () => {
    log(`Server process spawned (pid ${serverProcess?.pid ?? 'unknown'}).`)
  })
  serverProcess.on('error', (error) => {
    log(`Server process failed to start: ${error.message}`)
  })
  serverProcess.stdout?.on('data', (chunk: Buffer) => {
    log(`[server] ${chunk.toString().trimEnd()}`)
  })
  serverProcess.stderr?.on('data', (chunk: Buffer) => {
    log(`[server:err] ${chunk.toString().trimEnd()}`)
  })
  serverProcess.on('exit', (code, signal) => {
    log(`Server process exited (code ${code}, signal ${signal}).`)
    serverProcess = null
  })
}

async function waitForServer(timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs

  while (Date.now() < deadline) {
    try {
      const response = await fetch(SERVER_ORIGIN, { redirect: 'manual' })
      if (response.ok) return
    } catch {
      // Not accepting connections yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 200))
  }

  throw new Error(`The embedded Next server was not ready within ${timeoutMs}ms.`)
}

function createWindow(): void {
  const origin = isDev ? DEV_ORIGIN : SERVER_ORIGIN

  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#0a0a0a',
    // Shown immediately rather than on 'ready-to-show': a renderer that never
    // paints then leaves an invisible window running with no way to tell why.
    show: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  log(`Window created, loading ${origin}`)

  win.webContents.on('did-finish-load', () => {
    log('Renderer finished loading.')
  })

  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    log(`Renderer failed to load ${validatedURL}: ${errorDescription} (${errorCode})`)
  })

  win.webContents.on('render-process-gone', (_event, details) => {
    log(`Renderer process gone: ${details.reason}`)
  })

  // The renderer is the app's own origin and nothing else: no navigations out,
  // and real links open in the OS browser rather than an Electron window.
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(origin)) event.preventDefault()
  })

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      void shell.openExternal(url)
    }
    return { action: 'deny' }
  })

  win.loadURL(origin).catch((error: unknown) => {
    log(`loadURL rejected: ${String(error)}`)
  })
}

function shutdown(): void {
  serverProcess?.kill()
  serverProcess = null
}

if (!app.requestSingleInstanceLock()) {
  // Another instance already holds the lock; this one exits silently by design.
  app.quit()
} else {
  app.on('second-instance', () => {
    const [existing] = BrowserWindow.getAllWindows()
    if (existing) {
      if (existing.isMinimized()) existing.restore()
      existing.focus()
    }
  })

  app
    .whenReady()
    .then(async () => {
      log(`App ready (dev=${isDev}, packaged=${app.isPackaged}).`)
      log(`userData: ${app.getPath('userData')}`)

      if (!isDev) {
        startServer()
        try {
          await waitForServer()
          log('Embedded server is ready.')
        } catch (error) {
          log(`Startup failed: ${String(error)}`)
          dialog.showErrorBox(
            'Crew failed to start',
            `The embedded server did not become ready.\n\nLog file:\n${logPath()}`
          )
          app.quit()
          return
        }
      }

      createWindow()

      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow()
      })
    })
    .catch((error: unknown) => {
      log(`Unable to start the desktop app: ${String(error)}`)
      app.quit()
    })

  app.on('window-all-closed', () => {
    shutdown()
    app.quit()
  })

  app.on('before-quit', shutdown)
}
