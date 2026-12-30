#!/usr/bin/env node
// Static checks for ext-sidepad: manifest, code safety, assets, docs and workflow.
// Uses only Node.js built-ins so CI needs no dependency install.

import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const errors = []
const notes = []

function fail(message) {
  errors.push(message)
}

function ok(condition, message) {
  if (!condition) fail(message)
  return condition
}

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8')
}

function exists(rel) {
  return fs.existsSync(path.join(ROOT, rel))
}

function walk(dir, filter) {
  const result = []
  const full = path.join(ROOT, dir)
  if (!fs.existsSync(full)) return result
  for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
    const rel = path.posix.join(dir, entry.name)
    if (entry.isDirectory()) result.push(...walk(rel, filter))
    else if (!filter || filter(rel)) result.push(rel)
  }
  return result
}

// ---------------------------------------------------------------------------
// 1. Manifest

const manifestPath = path.join(ROOT, 'manifest.json')
let manifest = null
try {
  manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
} catch (error) {
  fail(`manifest.json is not valid JSON: ${error.message}`)
}

if (manifest) {
  ok(manifest.manifest_version === 3, 'manifest_version must be 3')
  ok(manifest.name === 'SidePad', `manifest name must be "SidePad" (got ${JSON.stringify(manifest.name)})`)
  ok(manifest.short_name === 'SidePad', `manifest short_name must be "SidePad" (got ${JSON.stringify(manifest.short_name)})`)
  ok(/^\d+\.\d+\.\d+$/.test(String(manifest.version || '')), 'manifest version must be semver x.y.z')
  ok(typeof manifest.description === 'string' && manifest.description.includes('SidePad'), 'manifest description must mention the display name SidePad')
  ok(manifest.description.trim().length > 0, 'manifest description is required')
  ok(Number(manifest.minimum_chrome_version) >= 116, 'minimum_chrome_version must be >= 116 for sidePanel.open')

  const expectedPermissions = ['storage', 'alarms', 'contextMenus', 'sidePanel']
  const permissions = Array.isArray(manifest.permissions) ? [...manifest.permissions].sort() : []
  ok(
    JSON.stringify(permissions) === JSON.stringify([...expectedPermissions].sort()),
    `permissions must be exactly ${expectedPermissions.join(', ')} (got ${permissions.join(', ') || 'none'})`,
  )
  ok(
    JSON.stringify(manifest.host_permissions) === JSON.stringify(['http://127.0.0.1:8654/*']),
    'host_permissions must keep only the default DataRoost address http://127.0.0.1:8654/*',
  )
  ok(
    JSON.stringify(manifest.optional_host_permissions) === JSON.stringify(['http://*/*', 'https://*/*']),
    'optional_host_permissions must allow arbitrary http/https DataRoost origins',
  )
  ok(!manifest.optional_permissions || manifest.optional_permissions.length === 0, 'no optional_permissions expected')
  ok(!manifest.externally_connectable, 'externally_connectable must not be declared')
  ok(!manifest.web_accessible_resources || manifest.web_accessible_resources.length === 0, 'no web_accessible_resources expected')

  ok(manifest.background?.service_worker === 'background.js', 'background.service_worker must be background.js')
  ok(manifest.background?.type === 'module', 'background.type must be module')
  ok(manifest.side_panel?.default_path === 'sidepanel.html', 'side_panel.default_path must be sidepanel.html')
  ok(manifest.options_page === 'options.html', 'options_page must be options.html')
  ok(manifest.action && !manifest.action.default_popup, 'action must not define default_popup (uses side panel)')
  ok(manifest.action?.default_title?.includes('SidePad'), 'action.default_title must use the display name SidePad')
  for (const size of ['16', '32', '48', '128']) {
    ok(manifest.icons?.[size] === `icons/icon${size}.png`, `icons.${size} must be icons/icon${size}.png`)
    ok(manifest.action?.default_icon?.[size] === `icons/icon${size}.png`, `action.default_icon.${size} must be icons/icon${size}.png`)
  }
  const command = manifest.commands?.['open-sidepad']
  ok(Boolean(command), 'commands.open-sidepad is required')
  ok(Boolean(command?.suggested_key?.default), 'open-sidepad command needs a default suggested key')
  ok(Boolean(command?.description && command.description.includes('SidePad')), 'open-sidepad command description must mention SidePad')
  const csp = manifest.content_security_policy?.extension_pages || ''
  ok(csp.includes("script-src 'self'"), "CSP extension_pages must include script-src 'self'")
  ok(!/unsafe-eval|unsafe-inline|https?:/i.test(csp), 'CSP must not allow unsafe-eval, unsafe-inline or remote scripts')
}

// ---------------------------------------------------------------------------
// 2. Runtime files, syntax and imports

const runtimeTop = [
  'background.js',
  'sidepanel.html',
  'sidepanel.css',
  'options.html',
  'options.css',
  'manifest.json',
]
for (const rel of runtimeTop) ok(exists(rel), `missing runtime file: ${rel}`)
for (const dir of ['css', 'js', 'lib', 'vendor', 'icons']) {
  ok(exists(dir), `missing runtime directory: ${dir}`)
}

const ownJs = ['background.js', ...walk('lib', (f) => f.endsWith('.js')), ...walk('js', (f) => f.endsWith('.js'))]
for (const rel of ownJs) {
  const res = spawnSync(process.execPath, ['--check', path.join(ROOT, rel)], { encoding: 'utf8' })
  if (res.status !== 0) fail(`syntax error in ${rel}: ${res.stderr || res.stdout}`)
}

// Custom controls policy: every dropdown uses the shared component, not native <select>.
ok(exists('js/dropdown.js'), 'missing shared custom dropdown component js/dropdown.js')
for (const rel of ['js/sidepanel.js', 'js/options.js']) {
  if (exists(rel)) ok(read(rel).includes("from './dropdown.js'"), `${rel} must use the shared custom dropdown component`)
}

const vendorJs = walk('vendor', (f) => f.endsWith('.js'))
const allJs = [...ownJs, ...vendorJs]
const importRe = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"](\.[^'"]+)['"]/g
for (const rel of [...ownJs, ...vendorJs]) {
  const text = read(rel)
  let match
  while ((match = importRe.exec(text))) {
    const target = path.posix.normalize(path.posix.join(path.posix.dirname(rel), match[1]))
    if (!exists(target)) fail(`${rel} imports missing file ${match[1]}`)
  }
}

// Forbidden dynamic code and direct network usage outside the vendored DataRoost SDK.
for (const rel of allJs) {
  const text = read(rel)
  ok(!/\beval\s*\(/.test(text), `${rel} must not use eval()`)
  ok(!/\bnew\s+Function\b/.test(text), `${rel} must not use new Function`)
}
for (const rel of ownJs) {
  const text = read(rel)
  ok(!/\bsetInterval\s*\(/.test(text), `${rel} must not use setInterval (use chrome.alarms in the service worker)`)
  ok(!/\bcreateElement\s*\(\s*['"]select['"]\s*\)/.test(text) && !/<select\b/i.test(text), `${rel} must not create native <select> controls; use js/dropdown.js`)
  ok(!/\bfetch\s*\(/.test(text), `${rel} must not call fetch() directly; network access belongs to the vendored DataRoost SDK`)
  ok(!/\bXMLHttpRequest\b/.test(text), `${rel} must not use XMLHttpRequest`)
  ok(!/\bWebSocket\b/.test(text), `${rel} must not use WebSocket`)
  ok(!/https?:\/\/(?!127\.0\.0\.1:8654|example\.invalid)/.test(text.replace(/\/\/[^\n]*/g, '')), `${rel} contains an unexpected remote URL`)
}

// Hardcoded tokens (long dr_ values) must never appear in runtime files or repo.
const tokenLike = /dr_[A-Za-z0-9_-]{24,}/g
const repoFiles = [
  ...runtimeTop,
  ...walk('css'),
  ...walk('js'),
  ...walk('lib'),
  ...walk('vendor'),
  'README.md',
  'CONTRIBUTING.md',
  'SECURITY.md',
  'CHANGELOG.md',
  'THIRD_PARTY_NOTICES.md',
  'package.json',
  ...walk('.github'),
].filter((rel) => exists(rel) && !rel.endsWith('.png'))
for (const rel of repoFiles) {
  const text = rel.endsWith('dataroost-sync.esm.js') ? '' : read(rel)
  const match = text.match(tokenLike)
  if (match) {
    // Regex literals in source look like dr_[A-Za-z0-9_-]+ and do not match 24+ chars.
    fail(`${rel} appears to contain a hardcoded DataRoost token (${match[0].slice(0, 6)}…)`)
  }
}

// Branding: only the plugin display name (manifest name/short_name and UI) uses SidePad;
// project, packaging and data-compatibility identifiers remain ext-sidepad.
if (exists('sidepanel.html')) {
  const html = read('sidepanel.html')
  ok(/<title>SidePad<\/title>/.test(html), 'sidepanel.html title must be SidePad')
  ok(/class="brand-name">SidePad</.test(html), 'sidepanel brand name must display SidePad')
}
if (exists('options.html')) {
  const html = read('options.html')
  ok(/<title>SidePad 设置<\/title>/.test(html), 'options.html title must be "SidePad 设置"')
  ok(/<h1>SidePad 设置<\/h1>/.test(html), 'options.html heading must be "SidePad 设置"')
  ok(html.includes('侧边栏文档编辑工具'), 'options.html must describe SidePad as 侧边栏文档编辑工具')
  ok(!html.includes('存入 ext-sidepad'), 'options.html must use SidePad in user-facing context menu text')
  ok(html.includes('id="interval-dropdown"'), 'options.html must render the shared custom dropdown for the sync interval')
  ok(
    !/<input[^>]*id="interval"/.test(html),
    'options.html sync interval must use the custom dropdown instead of a manual input',
  )
  ok(html.includes('role="tablist"'), 'options.html must provide a settings tablist')
  for (const tab of ['sync', 'backup', 'shortcuts', 'about']) {
    ok(
      html.includes(`data-tab="${tab}"`) && html.includes(`data-tab-panel="${tab}"`),
      `options.html must provide the ${tab} tab and panel`,
    )
  }
  ok(
    (html.match(/role="tab"/g) || []).length === 4 && (html.match(/role="tabpanel"/g) || []).length === 4,
    'options.html must render four tabs and four tabpanels',
  )
  const optionsCss = exists('options.css') ? read('options.css') : ''
  ok(
    optionsCss.includes('.settings-tabs') && optionsCss.includes('.tab-btn') && optionsCss.includes('.tab-panel[hidden]'),
    'options.css must style the settings tabs and hidden panels',
  )
}
if (exists('js/sidepanel.js')) {
  const sidepanel = read('js/sidepanel.js')
  ok(!sidepanel.includes('存入 ext-sidepad'), 'sidepanel.js must use SidePad in user-facing text')
  const debounce = sidepanel.match(/const SAVE_DEBOUNCE_MS = (\d+)/)
  ok(
    debounce && Number(debounce[1]) >= 2000,
    'sidepanel autosave debounce (SAVE_DEBOUNCE_MS) must be at least 2000ms',
  )
  ok(
    !/addEventListener\(\s*['"]blur['"][\s\S]{0,200}?flushSave\s*\(/.test(sidepanel),
    'autosave must not flush immediately on input blur',
  )
  ok(sidepanel.includes("from '../lib/editor.js'"), 'sidepanel.js must use the editor indentation helpers')
  ok(sidepanel.includes('editor-wrap-toggle'), 'sidepanel.js must render the auto-wrap toggle checkbox')
  ok(sidepanel.includes('editor-line-numbers-toggle'), 'sidepanel.js must render the line numbers toggle checkbox')
  ok(
    sidepanel.includes('editor-line-numbers') && sidepanel.includes('updateEditorLineNumbers'),
    'sidepanel.js must render line numbers aligned to the editor body',
  )
  ok(
    sidepanel.includes("h('div', { class: 'mode-actions' }, wrapLabel, lineNumbersLabel, copyFullButton)"),
    'sidepanel.js must place wrap/line-number toggles left of the copy button in the mode row',
  )
  ok(sidepanel.includes("text: '复制'") && !sidepanel.includes('复制全文'), 'sidepanel.js copy button label must be 复制')
  ok(sidepanel.includes('EDITOR_PREFS_KEY'), 'sidepanel.js must persist editor preferences')
  const sidepanelCss = exists('sidepanel.css') ? read('sidepanel.css') : ''
  ok(
    sidepanelCss.includes('.editor-input-shell') && sidepanelCss.includes('.line-numbers'),
    'sidepanel.css must style the editor input shell and line number gutter',
  )
  ok(sidepanelCss.includes('.mode-actions'), 'sidepanel.css must style the mode row actions group')
  ok(/\.mode-row\s*\{[^}]*flex-wrap:\s*nowrap/.test(sidepanelCss), 'mode-row must stay single-line (flex-wrap: nowrap)')
}
if (exists('lib/editor.js')) {
  const editorLib = read('lib/editor.js')
  ok(/export const TAB_INDENT = ' {4}'/.test(editorLib), 'lib/editor.js TAB_INDENT must be four spaces')
  ok(editorLib.includes('splitEditorLines'), 'lib/editor.js must expose splitEditorLines for line numbers')
}
if (exists('background.js')) {
  const background = read('background.js')
  ok(!background.includes("'将所选文本存入 ext-sidepad'"), 'context menu title must use SidePad')
  ok(!background.includes('scheduleDebouncedSync'), 'background.js must not trigger network sync on data changes (Plan A)')
  ok(background.includes('markLocalChangesPending()'), 'background.js must mark local edits as pending for the UI status')
  ok(background.includes('chrome.permissions') && background.includes('hasHostPermission'), 'background.js must check runtime optional host permission for any configured address')
  ok(
    background.includes('reorderCategoriesInternal') && background.includes('LIBRARY_REORDER_CATEGORIES'),
    'background.js must persist category drag ordering',
  )
}
if (exists('lib/query.js')) {
  const queryLib = read('lib/query.js')
  ok(queryLib.includes('a.order') && queryLib.includes('b.order'), 'visibleCategories must respect explicit category order')
}
if (exists('js/sidepanel.js')) {
  const sidepanel = read('js/sidepanel.js')
  ok(
    sidepanel.includes('category-drag-handle') && sidepanel.includes('LIBRARY_REORDER_CATEGORIES'),
    'sidepanel.js must support drag-sorting categories in the category dialog',
  )
}
if (exists('css/base.css')) {
  const baseCss = read('css/base.css')
  ok(
    baseCss.includes('.category-drag-handle') && baseCss.includes('.category-row.drop-before'),
    'css/base.css must style the category drag handle and drop indicators',
  )
}
if (exists('js/options.js')) {
  const optionsJs = read('js/options.js')
  ok(optionsJs.includes('requestHostPermission') && optionsJs.includes('chrome.permissions'), 'options.js must request runtime host permission for arbitrary addresses')
  ok(optionsJs.includes('removeHostPermission'), 'options.js must release the previous origin permission after switching addresses')
  ok(
    optionsJs.includes('function selectTab') &&
      optionsJs.includes("event.key === 'ArrowRight'") &&
      optionsJs.includes('data-tab-panel'),
    'options.js must implement accessible settings tab switching without removing panels',
  )
}
if (exists('lib/constants.js')) {
  ok(!read('lib/constants.js').includes('DEBOUNCE_MS'), 'lib/constants.js must not define a network sync debounce constant')
}
if (exists('lib/records.js')) {
  const records = read('lib/records.js')
  ok(records.includes('RESOURCE_ID_PREFIXES'), 'lib/records.js must define RESOURCE_ID_PREFIXES for doc collection resource IDs')
  ok(
    records.includes('[DOCUMENT_KIND]: DOCUMENT_KIND') && records.includes('[CATEGORY_KIND]: CATEGORY_KIND'),
    'resource ID prefixes must match the business kinds document/category',
  )
  ok(
    records.includes('resourceTypeFromId') && records.includes("id.indexOf('-')"),
    'resourceTypeFromId must infer the type only from the part before the first "-"',
  )
  ok(records.includes('createResourceId') && records.includes('randomUUID'), 'new resource IDs must use timestamp + random suffix')
  ok(!/\bcreateId\b/.test(records), 'lib/records.js must not keep the unprefixed createId helper')
}
if (exists('background.js')) {
  const background = read('background.js')
  ok(
    (background.match(/existing: library\.records/g) || []).length >= 3,
    'background.js must pass existing record IDs when creating documents/categories',
  )
  ok(background.includes('migrateLegacy: true'), 'background.js must migrate legacy unprefixed IDs when applying SDK records')
}
if (exists('tests/records.test.js')) {
  const recordsTest = read('tests/records.test.js')
  ok(
    recordsTest.includes('RESOURCE_ID_PREFIXES') && recordsTest.includes('resourceTypeFromId') && recordsTest.includes('LEGACY_UUID'),
    'tests/records.test.js must cover resource ID prefixes, type inference and legacy UUID rejection/migration',
  )
}

// HTML: no inline scripts, no remote assets, all local references exist.
for (const rel of ['sidepanel.html', 'options.html']) {
  const html = read(rel)
  ok(!/<script\b(?![^>]*\bsrc=)[^>]*>/i.test(html), `${rel} must not contain inline <script> blocks`)
  ok(!/<select\b/i.test(html), `${rel} must use the custom dropdown component instead of native <select>`)
  ok(!/\son[a-z]+\s*=\s*["']/i.test(html), `${rel} must not contain inline event handler attributes`)
  ok(!/ext-sidepad 设置/.test(html), `${rel} must not display the project id in the page heading`)
  ok(!/javascript:/i.test(html), `${rel} must not contain javascript: URLs`)
  ok(!/(?:src|href)\s*=\s*["']https?:/i.test(html), `${rel} must not load remote assets`)
  const refRe = /(?:src|href)\s*=\s*"([^"]+)"/g
  let match
  while ((match = refRe.exec(html))) {
    const ref = match[1]
    if (ref.startsWith('#') || ref.startsWith('data:')) continue
    ok(exists(ref), `${rel} references missing local asset: ${ref}`)
  }
}

// CSS: local url() references exist; no @import of remote resources.
for (const rel of [...walk('css'), 'sidepanel.css', 'options.css']) {
  const css = read(rel)
  ok(!/@import\s+(?:url\()?["']?https?:/i.test(css), `${rel} must not @import remote resources`)
  const urlRe = /url\(\s*["']?([^"')]+)["']?\s*\)/g
  let match
  while ((match = urlRe.exec(css))) {
    if (/^data:/i.test(match[1])) continue
    fail(`${rel} contains unexpected url() reference: ${match[1]}`)
  }
}

// ---------------------------------------------------------------------------
// 3. Icons and vendored libraries

for (const size of [16, 32, 48, 128]) {
  const rel = `icons/icon${size}.png`
  if (!ok(exists(rel), `missing icon ${rel}`)) continue
  const buf = fs.readFileSync(path.join(ROOT, rel))
  const isPng = buf.length > 26 && buf[0] === 0x89 && buf.subarray(1, 4).toString() === 'PNG'
  ok(isPng, `${rel} is not a PNG file`)
  if (isPng) {
    const width = buf.readUInt32BE(16)
    const height = buf.readUInt32BE(20)
    ok(width === size && height === size, `${rel} must be ${size}x${size} (got ${width}x${height})`)
    ok(buf[24] === 8 && buf[25] === 6, `${rel} must be 8-bit RGBA (bit depth ${buf[24]}, color type ${buf[25]})`)
    ok(buf.length > 300, `${rel} looks too small to be a rendered antialiased icon`)
  }
}
ok(exists('icons/icon.svg') && read('icons/icon.svg').includes('<svg'), 'missing vector icon master icons/icon.svg')
ok(exists('scripts/render-icons.mjs'), 'missing icon rendering script scripts/render-icons.mjs')
if (exists('package.json')) {
  try {
    const pkg = JSON.parse(read('package.json'))
    ok(pkg.scripts?.icons === 'node scripts/render-icons.mjs', 'package.json must define the icons rendering script')
  } catch {
    // JSON validity is reported by the docs section below.
  }
}

const vendorRequired = {
  'vendor/dataroost-sync.esm.js': 'vendor/LICENSE-dataroost-sync.txt',
  'vendor/marked.min.js': 'vendor/LICENSE-marked.txt',
  'vendor/purify.min.js': 'vendor/LICENSE-dompurify.txt',
  'vendor/js-yaml.min.js': 'vendor/LICENSE-js-yaml.txt',
  'vendor/highlight.min.js': 'vendor/LICENSE-highlight.js.txt',
  'vendor/smol-toml.min.js': 'vendor/LICENSE-smol-toml.txt',
}
for (const [file, license] of Object.entries(vendorRequired)) {
  ok(exists(file) && fs.statSync(path.join(ROOT, file)).size > 0, `missing vendored library ${file}`)
  ok(exists(license) && fs.statSync(path.join(ROOT, license)).size > 0, `missing license text ${license}`)
}
ok(exists('vendor/README.md'), 'missing vendor/README.md')
ok(exists('THIRD_PARTY_NOTICES.md'), 'missing THIRD_PARTY_NOTICES.md')

// ---------------------------------------------------------------------------
// 4. Open-source docs and project identity

const license = exists('LICENSE') ? read('LICENSE') : ''
ok(license.startsWith('MIT License'), 'LICENSE must be MIT')
for (const rel of [
  'README.md',
  'CONTRIBUTING.md',
  'SECURITY.md',
  'CHANGELOG.md',
  'CODE_OF_CONDUCT.md',
  'THIRD_PARTY_NOTICES.md',
  'package.json',
  '.gitignore',
  '.editorconfig',
  '.github/workflows/ci.yml',
]) {
  ok(exists(rel), `missing project file: ${rel}`)
}

if (exists('README.md')) {
  const readme = read('README.md')
  const firstLine = readme.split(/\r?\n/, 1)[0]
  ok(firstLine.replace(/\s+$/, '') === '# ext-sidepad', `README.md title must be "# ext-sidepad" (got ${JSON.stringify(firstLine)})`)
  ok(readme.includes('资源 ID 前缀约定'), 'README.md must document the resource ID prefix convention')
  ok(
    /\|\s*文档（`document`）\s*\|\s*`document`\s*\|/.test(readme) &&
      /\|\s*分类（`category`）\s*\|\s*`category`\s*\|/.test(readme),
    'README.md must contain the kind -> prefix table for document/category',
  )
  for (const shot of ['docs/screenshots/sidepanel-edit.png', 'docs/screenshots/sidepanel-preview.png']) {
    ok(readme.includes(shot), `README.md must reference screenshot ${shot}`)
    ok(exists(shot) && fs.statSync(path.join(ROOT, shot)).size > 1024, `missing README screenshot ${shot}`)
  }
}

if (exists('package.json')) {
  try {
    const pkg = JSON.parse(read('package.json'))
    ok(pkg.name === 'ext-sidepad', 'package.json name must be ext-sidepad')
    ok(pkg.license === 'MIT', 'package.json license must be MIT')
    ok(!('dependencies' in pkg) || Object.keys(pkg.dependencies || {}).length === 0, 'runtime dependencies must stay vendored (no npm dependencies)')
    ok(!('version' in pkg), 'package.json must not duplicate the version (manifest.json is the single source)')
    ok(pkg.scripts?.build === 'node scripts/build.mjs', 'package.json must define the build script (dist/ext-sidepad)')
    ok(pkg.scripts?.package === 'node scripts/package.mjs', 'package.json must define the package script')
  } catch (error) {
    fail(`package.json is not valid JSON: ${error.message}`)
  }
}

ok(exists('scripts/build.mjs'), 'missing build script scripts/build.mjs')
ok(exists('scripts/package.mjs'), 'missing package script scripts/package.mjs')
if (exists('scripts/build.mjs')) {
  const buildScript = read('scripts/build.mjs')
  ok(buildScript.includes("export const BUILD_DIR_NAME = 'ext-sidepad'"), 'build script must output dist/ext-sidepad (project directory name, no version)')
  ok(!/export const BUILD_DIR_NAME = 'SidePad'/.test(buildScript), 'build script must not use the display name as build directory')
  ok(buildScript.includes("name !== 'SidePad'"), 'build script must require manifest display name SidePad')
}
if (exists('scripts/package.mjs')) {
  const packageScript = read('scripts/package.mjs')
  ok(packageScript.includes('ext-sidepad-${version}.zip'), 'package script must name release archives ext-sidepad-<version>.zip')
  ok(!packageScript.includes('SidePad-${version}.zip'), 'package script must not name releases after the display name')
}

if (exists('.github/workflows/ci.yml')) {
  const ci = read('.github/workflows/ci.yml')
  ok(/pull_request/.test(ci), 'workflow must run on pull_request')
  ok(/tags:/.test(ci) && /v\*/.test(ci), 'workflow must trigger on v* tags')
  ok(/upload-artifact/.test(ci), 'workflow must upload the packaged extension artifact')
  ok(/gh release create/.test(ci), 'workflow must create a GitHub Release with the package attached')
  ok(/manifest\.json/.test(ci), 'workflow must read the version from manifest.json')
  ok(ci.includes('ext-sidepad-extension') && ci.includes('dist/ext-sidepad-'), 'workflow artifact must follow the directory-based project name ext-sidepad')
  ok(ci.includes('ext-sidepad-${VERSION}.zip') && ci.includes('ext-sidepad v${VERSION}'), 'workflow release asset/title must follow the directory-based project name ext-sidepad')
  ok(!ci.includes('SidePad-extension') && !ci.includes('dist/SidePad-'), 'workflow must not use the display name SidePad for packaging outputs')
}

// ---------------------------------------------------------------------------
// Result

if (errors.length > 0) {
  console.error(`validate: ${errors.length} error(s)`)
  for (const error of errors) console.error(`  - ${error}`)
  process.exit(1)
}
notes.push(`${manifest.name} v${manifest.version}`)
notes.push(`${ownJs.length} first-party JS files, ${vendorJs.length} vendored JS files`)
console.log(`validate: OK (${notes.join('; ')})`)
