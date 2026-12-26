#!/usr/bin/env node
// Build dist/ext-sidepad, then zip it into dist/ext-sidepad-<manifest version>.zip.
// Packaging names follow the project directory name; the plugin display name is SidePad.
// The archive contains only runtime files with manifest.json at the archive root.

import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { RUNTIME_ENTRIES, buildUnpacked, ROOT } from './build.mjs'

function die(message) {
  console.error(`package: ${message}`)
  process.exit(1)
}

try {
  const built = buildUnpacked({ quiet: true })
  const version = built.version
  const zipName = `ext-sidepad-${version}.zip`
  const zipPath = path.join(built.distDir, zipName)

  const zip = spawnSync('zip', ['-r', '-X', '-q', zipPath, ...RUNTIME_ENTRIES], {
    cwd: built.outDir,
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
  for (const required of ['manifest.json', 'background.js', 'sidepanel.html', 'options.html', 'js/dropdown.js', 'vendor/dataroost-sync.esm.js', 'LICENSE']) {
    if (!entries.includes(required)) die(`archive is missing ${required}`)
  }
  for (const forbidden of ['tests/', 'scripts/', '.github/', '.git/', 'package.json', 'dist/']) {
    if (entries.some((entry) => entry === forbidden || entry.startsWith(forbidden))) {
      die(`archive unexpectedly contains ${forbidden}`)
    }
  }

  // Extract the archive and verify it is directly loadable as an unpacked extension.
  const extracted = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-sidepad-verify-'))
  const unzip = spawnSync('unzip', ['-q', zipPath, '-d', extracted], { encoding: 'utf8' })
  if (unzip.status !== 0) die(`unzip verification failed: ${unzip.stderr || unzip.stdout}`)
  const extractedManifest = JSON.parse(fs.readFileSync(path.join(extracted, 'manifest.json'), 'utf8'))
  if (extractedManifest.name !== built.manifest.name || extractedManifest.version !== built.manifest.version) {
    die('extracted manifest name/version does not match source manifest')
  }
  for (const required of ['background.js', 'sidepanel.html', 'options.html', 'js/sidepanel.js', 'js/dropdown.js']) {
    if (!fs.existsSync(path.join(extracted, required))) die(`extracted archive is missing ${required}`)
  }
  fs.rmSync(extracted, { recursive: true, force: true })

  const bytes = fs.readFileSync(zipPath)
  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex')
  console.log(`package: OK -> dist/ext-sidepad/ + dist/${zipName}`)
  console.log(`  manifest: ${built.manifest.name} v${version} (manifest.json at directory/archive root)`)
  console.log(`  build files: ${built.files}, zip entries: ${entries.length}, zip size: ${bytes.length} bytes`)
  console.log(`  sha256: ${sha256}`)
} catch (error) {
  die(error.message)
}
