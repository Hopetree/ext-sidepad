#!/usr/bin/env node
// Rasterize the SidePad icon from per-size SVG sources with a local Chromium browser.
// Each target size is rendered directly at its own pixel grid (never by downscaling another PNG).
// Usage: npm run icons   (override browser with CHROME_PATH=/path/to/chrome)

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ICONS_DIR = path.join(ROOT, 'icons')

const BG = '#0d6e64'
const SIDEBAR = '#99f6e4'
const WHITE = '#ffffff'

// 128px master vector (also copied to icons/icon.svg as the editable design source).
const SVG_128 = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">
  <rect width="128" height="128" rx="28" fill="${BG}"/>
  <rect x="20" y="20" width="26" height="88" rx="7" fill="${SIDEBAR}"/>
  <g fill="${BG}">
    <rect x="27" y="28" width="12" height="12" rx="2.5"/>
    <rect x="27" y="48" width="12" height="12" rx="2.5"/>
    <rect x="27" y="68" width="12" height="12" rx="2.5"/>
    <rect x="27" y="88" width="12" height="12" rx="2.5"/>
  </g>
  <g fill="${WHITE}">
    <rect x="60" y="32" width="48" height="12" rx="4"/>
    <rect x="60" y="52" width="36" height="12" rx="4"/>
    <rect x="60" y="72" width="42" height="12" rx="4"/>
    <rect x="60" y="92" width="28" height="12" rx="4"/>
  </g>
</svg>
`

// 48px: pixel-snapped geometry tuned for 1x display (panel edges on integer pixels).
const SVG_48 = `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48">
  <rect width="48" height="48" rx="11" fill="${BG}"/>
  <rect x="7" y="7" width="10" height="34" rx="3" fill="${SIDEBAR}"/>
  <g fill="${BG}">
    <rect x="10" y="11" width="4" height="4" rx="1"/>
    <rect x="10" y="18" width="4" height="4" rx="1"/>
    <rect x="10" y="25" width="4" height="4" rx="1"/>
    <rect x="10" y="32" width="4" height="4" rx="1"/>
  </g>
  <g fill="${WHITE}">
    <rect x="22" y="11" width="19" height="4" rx="1.5"/>
    <rect x="22" y="19" width="14" height="4" rx="1.5"/>
    <rect x="22" y="27" width="16" height="4" rx="1.5"/>
    <rect x="22" y="35" width="11" height="4" rx="1.5"/>
  </g>
</svg>
`

// 32px: four aligned rows on the 32px grid.
const SVG_32 = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
  <rect width="32" height="32" rx="7" fill="${BG}"/>
  <rect x="6" y="5" width="7" height="22" rx="2" fill="${SIDEBAR}"/>
  <g fill="${BG}">
    <rect x="8" y="8" width="3" height="3" rx="0.8"/>
    <rect x="8" y="12" width="3" height="3" rx="0.8"/>
    <rect x="8" y="16" width="3" height="3" rx="0.8"/>
    <rect x="8" y="20" width="3" height="3" rx="0.8"/>
  </g>
  <g fill="${WHITE}">
    <rect x="15" y="8" width="11" height="3" rx="1"/>
    <rect x="15" y="12" width="8" height="3" rx="1"/>
    <rect x="15" y="16" width="10" height="3" rx="1"/>
    <rect x="15" y="20" width="6" height="3" rx="1"/>
  </g>
</svg>
`

// 16px: optical simplification (3 crisp pixel-aligned rows) for toolbar readability.
const SVG_16 = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16">
  <rect width="16" height="16" rx="4" fill="${BG}"/>
  <rect x="2" y="2" width="4" height="12" rx="1" fill="${SIDEBAR}"/>
  <g fill="${BG}">
    <rect x="3" y="3" width="2" height="2"/>
    <rect x="3" y="7" width="2" height="2"/>
    <rect x="3" y="11" width="2" height="2"/>
  </g>
  <g fill="${WHITE}">
    <rect x="8" y="3" width="6" height="2" rx="1"/>
    <rect x="8" y="7" width="4" height="2" rx="1"/>
    <rect x="8" y="11" width="6" height="2" rx="1"/>
  </g>
</svg>
`

const TARGETS = [
  { size: 16, svg: SVG_16 },
  { size: 32, svg: SVG_32 },
  { size: 48, svg: SVG_48 },
  { size: 128, svg: SVG_128 },
]

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean)
  const found = candidates.find((candidate) => fs.existsSync(candidate))
  if (!found) {
    throw new Error('cannot find Chrome/Edge; set CHROME_PATH to a Chromium executable')
  }
  return found
}

async function waitForTargets(port, timeoutMs = 15000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`)
      if (response.ok) {
        const targets = await response.json()
        const page = targets.find((target) => target.type === 'page')
        if (page) return page
      }
    } catch {
      // Browser is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  throw new Error('timed out waiting for Chromium debugging endpoint')
}

function connectCdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl)
    let id = 0
    const pending = new Map()
    ws.onopen = () => {
      resolve({
        send(method, params = {}) {
          const callId = (id += 1)
          return new Promise((res, rej) => {
            pending.set(callId, { res, rej })
            ws.send(JSON.stringify({ id: callId, method, params }))
          })
        },
        close() {
          ws.close()
        },
      })
    }
    ws.onerror = (event) => reject(event.error || new Error('WebSocket error'))
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data)
      if (!message.id || !pending.has(message.id)) return
      const { res, rej } = pending.get(message.id)
      pending.delete(message.id)
      if (message.error) rej(new Error(message.error.message || 'CDP error'))
      else res(message.result)
    }
  })
}

async function renderIcons() {
  const browserPath = findBrowser()
  const port = 19400 + Math.floor(Math.random() * 400)
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-sidepad-icons-'))
  const browser = spawn(
    browserPath,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      `--user-data-dir=${profileDir}`,
      `--remote-debugging-port=${port}`,
      'about:blank',
    ],
    { stdio: 'ignore' },
  )
  try {
    const target = await waitForTargets(port)
    const cdp = await connectCdp(target.webSocketDebuggerUrl)
    try {
      const result = await cdp.send('Runtime.evaluate', {
        awaitPromise: true,
        returnByValue: true,
        expression: `(async () => {
          const tasks = ${JSON.stringify(TARGETS.map(({ size, svg }) => ({ size, svg })))};
          const render = async ({ size, svg }) => {
            const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
            try {
              const img = new Image();
              await new Promise((resolve, reject) => {
                img.onload = resolve;
                img.onerror = () => reject(new Error('SVG load failed for ' + size));
                img.src = url;
              });
              const canvas = document.createElement('canvas');
              canvas.width = size;
              canvas.height = size;
              const ctx = canvas.getContext('2d');
              ctx.clearRect(0, 0, size, size);
              ctx.drawImage(img, 0, 0, size, size);
              return canvas.toDataURL('image/png');
            } finally {
              URL.revokeObjectURL(url);
            }
          };
          const out = {};
          for (const task of tasks) out[task.size] = await render(task);
          return out;
        })()`,
      })
      if (result.exceptionDetails) {
        throw new Error(result.exceptionDetails.exception?.description || 'icon rendering failed')
      }
      for (const { size } of TARGETS) {
        const dataUrl = result.result.value[String(size)]
        if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png;base64,')) {
          throw new Error(`unexpected render output for icon${size}`)
        }
        const file = path.join(ICONS_DIR, `icon${size}.png`)
        fs.writeFileSync(file, Buffer.from(dataUrl.slice('data:image/png;base64,'.length), 'base64'))
        console.log(`rendered icons/icon${size}.png`)
      }
      fs.writeFileSync(path.join(ICONS_DIR, 'icon.svg'), SVG_128)
      console.log('wrote icons/icon.svg (128px vector master)')
    } finally {
      cdp.close()
    }
  } finally {
    browser.kill('SIGTERM')
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        browser.kill('SIGKILL')
        resolve()
      }, 3000)
      browser.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
    })
    fs.rmSync(profileDir, { recursive: true, force: true })
  }
}

try {
  await renderIcons()
} catch (error) {
  console.error(`render-icons: ${error.message}`)
  process.exit(1)
}
