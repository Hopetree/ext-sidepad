#!/usr/bin/env node
// Build the unpacked extension into dist/ext-sidepad (project/directory name, no version).
// Only runtime files are copied; manifest.json stays at the directory root.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const BUILD_DIR_NAME = 'ext-sidepad'
const LEGACY_BUILD_DIR_NAME = 'SidePad'

// Runtime allowlist: keep the build directory and release zip minimal.
export const RUNTIME_ENTRIES = [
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

const REQUIRED_IN_BUILD = [
  'manifest.json',
  'background.js',
  'sidepanel.html',
  'options.html',
  'js/dropdown.js',
  'vendor/dataroost-sync.esm.js',
  'LICENSE',
]

const FORBIDDEN_IN_BUILD = ['tests', 'scripts', '.github', '.git', 'package.json', 'dist', 'node_modules']

function copyRecursive(sourceRoot, targetRoot, rel) {
  const src = path.join(sourceRoot, rel)
  const dest = path.join(targetRoot, rel)
  const stat = fs.statSync(src)
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true })
    for (const name of fs.readdirSync(src)) {
      if (name === '.DS_Store') continue
      copyRecursive(sourceRoot, targetRoot, path.posix.join(rel, name))
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.copyFileSync(src, dest)
  }
}

function countFiles(dir) {
  let count = 0
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) count += countFiles(path.join(dir, entry.name))
    else count += 1
  }
  return count
}

export function readManifest(root = ROOT) {
  const manifestPath = path.join(root, 'manifest.json')
  let manifest
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  } catch (error) {
    throw new Error(`cannot read manifest.json: ${error.message}`)
  }
  if (!/^\d+\.\d+\.\d+$/.test(String(manifest.version || ''))) {
    throw new Error('manifest.json version must be semver x.y.z')
  }
  if (manifest.name !== 'SidePad') throw new Error(`unexpected manifest name: ${manifest.name}`)
  return manifest
}

/**
 * Rebuild dist/ext-sidepad from the runtime allowlist.
 * Stale versioned release archives (and legacy SidePad-named build artifacts) in
 * dist/ are removed so only the freshly built directory (and, after
 * `npm run package`, the current zip) remain.
 */
export function buildUnpacked({ quiet = false } = {}) {
  const manifest = readManifest()
  const distDir = path.join(ROOT, 'dist')
  const outDir = path.join(distDir, BUILD_DIR_NAME)
  fs.mkdirSync(distDir, { recursive: true })

  // Remove release archives from older versions (every change bumps the version).
  for (const name of fs.readdirSync(distDir)) {
    if (/^(?:ext-sidepad|SidePad)-.*\.zip(\.sha256)?$/.test(name)) {
      fs.rmSync(path.join(distDir, name), { force: true })
    }
  }
  // Remove the legacy build directory from the old directory-name-based convention.
  fs.rmSync(path.join(distDir, LEGACY_BUILD_DIR_NAME), { recursive: true, force: true })

  fs.rmSync(outDir, { recursive: true, force: true })
  fs.mkdirSync(outDir, { recursive: true })

  for (const entry of RUNTIME_ENTRIES) {
    if (!fs.existsSync(path.join(ROOT, entry))) {
      throw new Error(`missing runtime entry: ${entry}`)
    }
    copyRecursive(ROOT, outDir, entry)
  }

  // Verify the build directory layout.
  for (const required of REQUIRED_IN_BUILD) {
    if (!fs.existsSync(path.join(outDir, required))) {
      throw new Error(`build directory is missing ${required}`)
    }
  }
  for (const forbidden of FORBIDDEN_IN_BUILD) {
    if (fs.existsSync(path.join(outDir, forbidden))) {
      throw new Error(`build directory unexpectedly contains ${forbidden}`)
    }
  }
  const builtManifest = JSON.parse(fs.readFileSync(path.join(outDir, 'manifest.json'), 'utf8'))
  if (builtManifest.name !== manifest.name || builtManifest.version !== manifest.version) {
    throw new Error('built manifest name/version does not match source manifest')
  }

  const files = countFiles(outDir)
  if (!quiet) {
    console.log(`build: OK -> dist/${BUILD_DIR_NAME}`)
    console.log(`  manifest: ${manifest.name} v${manifest.version} (manifest.json at directory root)`)
    console.log(`  files: ${files}`)
  }
  return { distDir, outDir, manifest, version: manifest.version, files }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  try {
    buildUnpacked()
  } catch (error) {
    console.error(`build: ${error.message}`)
    process.exit(1)
  }
}
