#!/usr/bin/env node
// Package the load-unpacked extension into dist/ext-sidepad-<manifest version>.zip.
// The archive contains only runtime files, with manifest.json at the archive root.

import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function die(message) {
  console.error(`package: ${message}`)
  process.exit(1)
}

const manifestPath = path.join(ROOT, 'manifest.json')
let manifest
try {
  manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
} catch (error) {
  die(`cannot read manifest.json: ${error.message}`)
}
if (!/^\d+\.\d+\.\d+$/.test(String(manifest.version || ''))) die('manifest.json version must be semver')
if (manifest.name !== 'ext-sidepad') die(`unexpected manifest name: ${manifest.name}`)

// Runtime allowlist: keep the archive minimal and free of dev/CI files.
const ENTRIES = [
  'manifest.json',
  'background.js',
  'sidepanel.html',
  'sidepanel.css',
  'options.html',
  'options.css',
  'css',
  'js',
  'lib',
  'vendor',
  'icons',
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
  'README.md',
]

for (const entry of ENTRIES) {
  if (!fs.existsSync(path.join(ROOT, entry))) die(`missing runtime entry: ${entry}`)
}

const version = manifest.version
const zipName = `ext-sidepad-${version}.zip`
const distDir = path.join(ROOT, 'dist')
const zipPath = path.join(distDir, zipName)
fs.mkdirSync(distDir, { recursive: true })
fs.rmSync(zipPath, { force: true })

const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-sidepad-package-'))

function copyRecursive(sourceRel) {
  const src = path.join(ROOT, sourceRel)
  const dest = path.join(staging, sourceRel)
  const stat = fs.statSync(src)
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true })
    for (const name of fs.readdirSync(src)) {
      if (name === '.DS_Store') continue
      copyRecursive(path.posix.join(sourceRel, name))
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.copyFileSync(src, dest)
  }
}

try {
  for (const entry of ENTRIES) copyRecursive(entry)

  const zip = spawnSync('zip', ['-r', '-X', '-q', zipPath, ...ENTRIES], {
    cwd: staging,
    encoding: 'utf8',
  })
  if (zip.error) die(`failed to run zip: ${zip.error.message}`)
  if (zip.status !== 0) die(`zip exited with ${zip.status}: ${zip.stderr || zip.stdout}`)

  // Verify the archive layout.
  const list = spawnSync('unzip', ['-Z1', zipPath], { encoding: 'utf8' })
  if (list.error) die(`failed to run unzip: ${list.error.message}`)
  if (list.status !== 0) die(`unzip -Z1 failed: ${list.stderr || list.stdout}`)
  const entries = list.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (!entries.includes('manifest.json')) die('manifest.json is not at the archive root')
  if (entries.some((entry) => entry.startsWith('./') || entry.startsWith('/') || entry.includes('..'))) {
    die('archive contains unexpected path prefixes')
  }
  for (const required of ['manifest.json', 'background.js', 'sidepanel.html', 'options.html', 'vendor/dataroost-sync.esm.js', 'LICENSE']) {
    if (!entries.includes(required)) die(`archive is missing ${required}`)
  }
  for (const forbidden of ['tests/', 'scripts/', '.github/', '.git/', 'package.json', 'dist/']) {
    if (entries.some((entry) => entry === forbidden || entry.startsWith(forbidden))) {
      die(`archive unexpectedly contains ${forbidden}`)
    }
  }

  // Cross-check extracted manifest against the source manifest.
  const extracted = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-sidepad-verify-'))
  const unzip = spawnSync('unzip', ['-q', zipPath, '-d', extracted], { encoding: 'utf8' })
  if (unzip.status !== 0) die(`unzip verification failed: ${unzip.stderr || unzip.stdout}`)
  const extractedManifest = JSON.parse(fs.readFileSync(path.join(extracted, 'manifest.json'), 'utf8'))
  if (extractedManifest.name !== manifest.name || extractedManifest.version !== manifest.version) {
    die('extracted manifest name/version does not match source manifest')
  }
  fs.rmSync(extracted, { recursive: true, force: true })

  const bytes = fs.readFileSync(zipPath)
  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex')
  console.log(`package: OK -> dist/${zipName}`)
  console.log(`  manifest: ${manifest.name} v${version} (manifest.json at archive root)`)
  console.log(`  entries: ${entries.length}, size: ${bytes.length} bytes`)
  console.log(`  sha256: ${sha256}`)
} finally {
  fs.rmSync(staging, { recursive: true, force: true })
}
