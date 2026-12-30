// ext-sidepad options page: DataRoost configuration, sync status/onboarding, backup.

import { CONFIG_KEY, DEFAULT_BASE_URL, MESSAGE, STATUS_KEY } from '../lib/constants.js'
import {
  hostPermissionCovers,
  minIntervalMinutesForUserAgent,
  originPatternFor,
} from '../lib/config.js'
import { createDropdown } from './dropdown.js'

const INTERVAL_OPTIONS = [
  { value: '1', label: '1 分钟' },
  { value: '5', label: '5 分钟' },
  { value: '15', label: '15 分钟' },
  { value: '30', label: '30 分钟' },
  { value: '60', label: '60 分钟' },
]

let intervalDropdown = null

const els = {
  versionBadge: document.getElementById('version-badge'),
  syncStateBadge: document.getElementById('sync-state-badge'),
  syncTabDot: document.getElementById('sync-tab-dot'),
  configForm: document.getElementById('config-form'),
  baseUrl: document.getElementById('base-url'),
  token: document.getElementById('token'),
  tokenToggle: document.getElementById('token-toggle'),
  collection: document.getElementById('collection'),
  intervalDropdown: document.getElementById('interval-dropdown'),
  tokenState: document.getElementById('token-state'),
  hostPermissionNote: document.getElementById('host-permission-note'),
  saveBtn: document.getElementById('save-config-btn'),
  syncNowBtn: document.getElementById('sync-now-btn'),
  disconnectBtn: document.getElementById('disconnect-btn'),
  configMessage: document.getElementById('config-message'),
  needsInitPanel: document.getElementById('needs-init-panel'),
  initMergeBtn: document.getElementById('init-merge-btn'),
  initServerWinsBtn: document.getElementById('init-server-wins-btn'),
  initBackupBtn: document.getElementById('init-backup-btn'),
  failedPanel: document.getElementById('failed-panel'),
  failedText: document.getElementById('failed-text'),
  retryFailedBtn: document.getElementById('retry-failed-btn'),
  conflictsPanel: document.getElementById('conflicts-panel'),
  conflictsList: document.getElementById('conflicts-list'),
  clearConflictsBtn: document.getElementById('clear-conflicts-btn'),
  syncErrorBox: document.getElementById('sync-error-box'),
  syncFacts: document.getElementById('sync-facts'),
  exportBackupBtn: document.getElementById('export-backup-btn'),
  importBackupBtn: document.getElementById('import-backup-btn'),
  importFileInput: document.getElementById('import-file-input'),
  backupMessage: document.getElementById('backup-message'),
  shortcutValue: document.getElementById('shortcut-value'),
  copyShortcutsUrlBtn: document.getElementById('copy-shortcuts-url-btn'),
  serverWinsDialog: document.getElementById('server-wins-dialog'),
  serverWinsAck: document.getElementById('server-wins-ack'),
  serverWinsCancel: document.getElementById('server-wins-cancel'),
  serverWinsConfirm: document.getElementById('server-wins-confirm'),
}

const state = {
  snapshot: null,
  formDirty: false,
}

const TAB_IDS = ['sync', 'backup', 'shortcuts', 'about']

function selectTab(tab, { focus = false, updateHash = true } = {}) {
  const target = TAB_IDS.includes(tab) ? tab : 'sync'
  for (const button of document.querySelectorAll('.settings-tabs [role="tab"]')) {
    const selected = button.dataset.tab === target
    button.setAttribute('aria-selected', selected ? 'true' : 'false')
    button.tabIndex = selected ? 0 : -1
    if (selected && focus) button.focus()
  }
  for (const panel of document.querySelectorAll('[data-tab-panel]')) {
    panel.hidden = panel.dataset.tabPanel !== target
  }
  if (updateHash) {
    try {
      history.replaceState(null, '', `#${target}`)
    } catch {
      // Ignore URL updates in restricted contexts.
    }
  }
}

function setupTabs() {
  const tablist = document.querySelector('.settings-tabs')
  if (!tablist) return
  tablist.addEventListener('click', (event) => {
    const button = event.target.closest('[role="tab"]')
    if (!button || !tablist.contains(button)) return
    selectTab(button.dataset.tab)
  })
  tablist.addEventListener('keydown', (event) => {
    const button = event.target.closest('[role="tab"]')
    if (!button) return
    const tabs = [...tablist.querySelectorAll('[role="tab"]')]
    const current = tabs.indexOf(button)
    if (current < 0) return
    let nextIndex = null
    if (event.key === 'ArrowRight') nextIndex = (current + 1) % tabs.length
    else if (event.key === 'ArrowLeft') nextIndex = (current - 1 + tabs.length) % tabs.length
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = tabs.length - 1
    if (nextIndex === null) return
    event.preventDefault()
    selectTab(tabs[nextIndex].dataset.tab, { focus: true })
  })
  const initial = location.hash.replace(/^#/, '')
  selectTab(TAB_IDS.includes(initial) ? initial : 'sync', { updateHash: false })
  window.addEventListener('hashchange', () => {
    const tab = location.hash.replace(/^#/, '')
    selectTab(TAB_IDS.includes(tab) ? tab : 'sync', { updateHash: false })
  })
}

const STATE_LABELS = {
  unconfigured: '本地（未配置）',
  idle: '待同步',
  pending: '待同步（有本地修改）',
  syncing: '同步中…',
  synced: '已同步',
  offline: '离线',
  needs_init: '待初始化',
  needs_reauth: '需重新配置 Token',
  permission_denied: '缺少访问权限',
  error: '同步异常',
  synced_with_errors: '部分记录同步失败',
}

const TRIGGER_LABELS = {
  config: '保存配置',
  install: '安装',
  startup: '启动',
  timer: '定时',
  manual: '手动',
  storage: '数据变化',
}

function send(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      const lastError = chrome.runtime.lastError
      if (lastError) {
        reject(new Error(lastError.message || '后台无响应'))
        return
      }
      if (!response) {
        reject(new Error('后台无响应'))
        return
      }
      if (!response.ok) {
        const error = new Error((response.error && response.error.message) || '操作失败')
        error.code = response.error && response.error.code
        reject(error)
        return
      }
      resolve(response)
    })
  })
}

function pad2(value) {
  return String(value).padStart(2, '0')
}

function formatTime(iso) {
  if (!iso) return '—'
  const time = Date.parse(iso)
  if (!Number.isFinite(time)) return String(iso)
  const date = new Date(time)
  return (
    `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ` +
    `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`
  )
}

function setMessage(element, text, tone = '') {
  element.textContent = text || ''
  element.className = `form-message${tone ? ` is-${tone}` : ''}`
}

function stateKey(snapshot) {
  const config = snapshot.config || {}
  if (!config.hasToken) return 'unconfigured'
  const value = snapshot.status && snapshot.status.state
  const key = value && STATE_LABELS[value] ? value : 'error'
  if (key === 'synced' && snapshot.status && snapshot.status.localChangesPending) return 'pending'
  return key
}

function setIntervalValue(value) {
  const numeric = Number(value)
  const text = Number.isFinite(numeric) && numeric > 0 ? String(numeric) : '5'
  const options = [...INTERVAL_OPTIONS]
  // Preserve a custom value from an older config as an extra option instead of overwriting it.
  if (!options.some((option) => option.value === text)) {
    options.push({ value: text, label: `${text} 分钟` })
  }
  intervalDropdown.setOptions(options, text)
}

function setTokenVisibility(visible) {
  els.token.type = visible ? 'text' : 'password'
  els.tokenToggle.classList.toggle('is-visible', visible)
  els.tokenToggle.setAttribute('aria-pressed', visible ? 'true' : 'false')
  els.tokenToggle.setAttribute('aria-label', visible ? '隐藏 Token' : '显示 Token')
  els.tokenToggle.title = visible ? '隐藏 Token' : '显示 Token'
}

function permissionPatternFor(rawUrl) {
  const text = String(rawUrl ?? '').trim()
  if (!/^https?:\/\/[^\s]+$/i.test(text)) return ''
  return originPatternFor(text)
}

function hasHostPermission(pattern) {
  return new Promise((resolve) => {
    if (!pattern || typeof chrome.permissions?.contains !== 'function') {
      resolve(false)
      return
    }
    try {
      chrome.permissions.contains({ origins: [pattern] }, (granted) => {
        const error = chrome.runtime.lastError
        resolve(!error && Boolean(granted))
      })
    } catch {
      resolve(false)
    }
  })
}

// Must be called synchronously inside a user gesture (e.g. the save button submit handler).
function requestHostPermission(pattern) {
  return new Promise((resolve) => {
    if (!pattern || typeof chrome.permissions?.request !== 'function') {
      resolve(false)
      return
    }
    try {
      chrome.permissions.request({ origins: [pattern] }, (granted) => {
        const error = chrome.runtime.lastError
        resolve(!error && Boolean(granted))
      })
    } catch {
      resolve(false)
    }
  })
}

function removeHostPermission(pattern) {
  return new Promise((resolve) => {
    if (!pattern || typeof chrome.permissions?.remove !== 'function') {
      resolve(false)
      return
    }
    try {
      chrome.permissions.remove({ origins: [pattern] }, (removed) => {
        void chrome.runtime.lastError
        resolve(Boolean(removed))
      })
    } catch {
      resolve(false)
    }
  })
}

function populateConfigForm(snapshot) {
  const config = snapshot.config || {}
  els.baseUrl.value = config.baseUrl || DEFAULT_BASE_URL
  els.collection.value = config.collection || ''
  setIntervalValue(config.intervalMinutes || 5)
  els.token.value = ''
  setTokenVisibility(false)
  void updateConfigHints()
}

let hintRequestSeq = 0

async function updateConfigHints() {
  const snapshot = state.snapshot
  if (!snapshot) return
  const config = snapshot.config || {}
  els.token.placeholder = config.hasToken ? '已保存，留空保持不变' : 'dr_...'
  els.tokenState.textContent = config.hasToken
    ? '当前已保存 Token（不回显；留空保持不变）'
    : '当前未配置 Token'

  const rawUrl = els.baseUrl.value.trim() || DEFAULT_BASE_URL
  const note = els.hostPermissionNote
  const pattern = permissionPatternFor(rawUrl)
  if (!pattern) {
    hintRequestSeq += 1
    note.hidden = false
    note.className = 'inline-note is-warning'
    note.textContent = '服务地址必须以 http:// 或 https:// 开头且为合法地址。'
    return
  }
  const seq = ++hintRequestSeq
  let granted = false
  try {
    granted = await hasHostPermission(pattern)
  } catch {
    granted = false
  }
  if (seq !== hintRequestSeq) return
  note.hidden = false
  if (granted) {
    note.className = 'inline-note is-ok'
    note.textContent = `已授权该服务地址的站点访问权限：${pattern}`
  } else {
    note.className = 'inline-note is-warning'
    note.textContent =
      `尚未授权 ${pattern}：点击「保存并连接」时浏览器会请求该来源的访问权限（仅申请当前地址，可随时在扩展管理页撤销）。`
  }
}

function addFact(label, value) {
  els.syncFacts.appendChild(document.createElement('dt')).textContent = label
  const dd = document.createElement('dd')
  if (value instanceof Node) dd.appendChild(value)
  else dd.textContent = value
  els.syncFacts.appendChild(dd)
}

function renderStatus() {
  const snapshot = state.snapshot
  if (!snapshot) return
  const config = snapshot.config || {}
  const status = snapshot.status || {}
  const key = stateKey(snapshot)
  els.syncStateBadge.dataset.state = key
  els.syncStateBadge.textContent = STATE_LABELS[key] || key
  if (els.syncTabDot) els.syncTabDot.dataset.state = key

  void updateConfigHints()

  // Needs-initialization panel
  const needsInit = Boolean(config.hasToken && (status.needsInit || status.state === 'needs_init'))
  els.needsInitPanel.hidden = !needsInit

  // Failed items panel
  const failedCount = Number(status.failedCount) || 0
  els.failedPanel.hidden = !(config.hasToken && failedCount > 0)
  if (failedCount > 0) {
    const lastError = status.lastError
    els.failedText.textContent =
      `${lastError && lastError.message ? `${lastError.message}。` : ''}` +
      `当前有 ${failedCount} 条记录未能同步（如单条内容超过 512 KiB 或载荷不合法，会停止自动重试）。` +
      '修改或删除对应记录后会在下一次同步时重试，也可以点击下方按钮立即重试。'
  }

  // Conflict notices
  const conflicts = Array.isArray(status.conflicts) ? status.conflicts : []
  els.conflictsPanel.hidden = conflicts.length === 0
  els.conflictsList.replaceChildren(
    ...conflicts.map((entry) => {
      const li = document.createElement('li')
      const label = entry.status === 'deleted_conflict' ? '删除冲突' : '内容冲突'
      li.textContent =
        `${label} · 原记录 ${entry.id}` +
        `${entry.conflictId ? ` → 冲突副本 ${entry.conflictId}` : ''} · ${formatTime(entry.at)}`
      li.title = `原记录：${entry.id}${entry.conflictId ? `\n冲突副本：${entry.conflictId}` : ''}`
      return li
    }),
  )

  // Error box
  const lastError = status.lastError
  const showError =
    config.hasToken &&
    lastError &&
    ['needs_reauth', 'permission_denied', 'error', 'offline', 'synced_with_errors'].includes(key)
  els.syncErrorBox.hidden = !showError
  if (showError) {
    els.syncErrorBox.textContent = [lastError.message, lastError.hint].filter(Boolean).join(' ')
  }

  // Facts grid
  els.syncFacts.replaceChildren()
  const permissionGranted = Boolean(
    snapshot.hostPermission && snapshot.hostPermission.granted && config.hasToken,
  )
  addFact(
    '服务地址',
    config.baseUrl
      ? `${config.baseUrl}（站点权限：${
          !config.hasToken ? '未配置' : permissionGranted ? '已授权' : '未授权，请在设置页重新保存并允许访问'
        }）`
      : '—',
  )
  addFact('集合名 / 模式', `${config.collection || '—'} / doc`)
  addFact(
    '同步状态',
    `${STATE_LABELS[key] || key} · 初始化：${
      !config.hasToken ? '未配置' : status.initialized ? '已完成' : needsInit ? '待选择策略' : '未完成'
    }`,
  )
  addFact(
    '最近同步',
    status.lastSyncAt
      ? `${formatTime(status.lastSyncAt)}（${TRIGGER_LABELS[status.trigger] || status.trigger || '—'}）`
      : '尚未同步',
  )
  const minRuntime = snapshot.runtimeMinIntervalMinutes || minIntervalMinutesForUserAgent(navigator.userAgent)
  addFact(
    '定时同步（chrome.alarms）',
    config.hasToken
      ? snapshot.scheduled
        ? `已设置，每 ${snapshot.alarmPeriodMinutes} 分钟；已触发 ${Number(status.timerSyncCount) || 0} 次`
        : `未设置；配置间隔 ${config.intervalMinutes} 分钟（运行时最小 ${minRuntime} 分钟）`
      : '未配置',
  )
  addFact('上次定时触发', status.lastTimerAt ? formatTime(status.lastTimerAt) : '—')
  addFact('待推送 / 失败记录（上次同步）', `${Number(status.pendingCount) || 0} / ${failedCount}`)
  addFact(
    '本地待同步修改',
    !config.hasToken
      ? '未配置'
      : status.localChangesPending
        ? '有（等待定时同步或点击「立即同步」）'
        : '无',
  )
  const summary = status.lastSummary
  const initSummary = status.lastInitialize
  const summaryParts = []
  if (summary) {
    summaryParts.push(
      `拉取 ${Number(summary.pulled) || 0}`,
      `推送 ${Number(summary.pushed) || 0}`,
      `冲突 ${Number(summary.conflicts) || 0}`,
      `重同步 ${summary.resynced ? '是' : '否'}`,
    )
  }
  if (initSummary) {
    summaryParts.push(
      `初始化(localOnlyUploaded=${Number(initSummary.localOnlyUploaded) || 0}, conflictCopies=${Number(initSummary.conflictCopies) || 0})`,
    )
  }
  addFact('最近同步结果', summaryParts.length ? summaryParts.join('，') : '—')
  addFact(
    'SDK 本地记录 / 墓碑',
    `${Number(status.recordCount) || 0} / ${Number(status.tombstoneCount) || 0}`,
  )
  addFact('快捷键', '在 chrome://extensions/shortcuts 中自定义')
  addFact('不含 Token 的状态', '本页与同步状态均不包含 Token；Token 仅保存在 chrome.storage.local 的配置键中')
}

function applySnapshot(snapshot, { populateForm = false } = {}) {
  if (!snapshot) return
  state.snapshot = snapshot
  if (populateForm) {
    state.formDirty = false
    populateConfigForm(snapshot)
  }
  renderStatus()
}

async function refreshState(options = {}) {
  try {
    const snapshot = await send({ type: MESSAGE.DATAROOST_GET_STATE })
    applySnapshot(snapshot, { populateForm: options.populateForm || !state.formDirty })
  } catch (error) {
    setMessage(els.configMessage, `读取状态失败：${error.message}`, 'error')
  }
}

function describeResult(snapshot) {
  const key = stateKey(snapshot)
  const status = snapshot.status || {}
  const conflicts = Array.isArray(status.conflicts) ? status.conflicts : []
  const conflictNote = conflicts.length ? ` 检测到 ${conflicts.length} 条冲突，已保留冲突副本。` : ''
  switch (key) {
    case 'synced':
      return { text: `已连接并完成同步。${conflictNote}`, tone: 'ok' }
    case 'pending':
      return {
        text: `有本地修改等待同步，将在下一次定时同步或点击「立即同步」时推送。${conflictNote}`,
        tone: 'warning',
      }
    case 'needs_init':
      return { text: '配置已保存：本地与服务器都有数据，请在下方选择「合并」或「以服务器为准」。', tone: 'warning' }
    case 'needs_reauth':
      return { text: `Token 无效、已过期或被吊销：请重新填写有效 Token 并保存。${status.lastError?.hint || ''}`, tone: 'error' }
    case 'offline':
      return { text: '配置已保存，但暂时无法连接 DataRoost 服务；本地编辑不受影响并进入待同步队列，将在下一次定时/手动同步时重试。', tone: 'warning' }
    case 'permission_denied':
      return { text: `配置已保存，但缺少站点访问权限：${status.lastError?.message || '请在设置页重新保存服务地址并允许浏览器访问'}`, tone: 'error' }
    case 'synced_with_errors':
      return { text: `已连接，但有 ${Number(status.failedCount) || 0} 条记录同步失败，请查看下方说明。${conflictNote}`, tone: 'warning' }
    case 'error':
      return { text: `同步失败：${[status.lastError?.message, status.lastError?.hint].filter(Boolean).join(' ') || '未知错误'}`, tone: 'error' }
    default:
      return { text: '操作完成。', tone: '' }
  }
}

async function withButtonBusy(button, task) {
  if (button) button.disabled = true
  try {
    await task()
  } catch (error) {
    const message = error.message || '操作失败'
    setMessage(els.configMessage, message, 'error')
  } finally {
    if (button) button.disabled = false
  }
}

async function saveConfig(event) {
  event.preventDefault()
  const snapshot = state.snapshot
  const existingHasToken = Boolean(snapshot && snapshot.config && snapshot.config.hasToken)
  const token = els.token.value.trim()
  if (!token && !existingHasToken) {
    setMessage(els.configMessage, '请填写客户端 Token（dr_ 开头）', 'error')
    els.token.focus()
    return
  }
  const baseUrl = els.baseUrl.value.trim()
  const pattern = permissionPatternFor(baseUrl)
  if (!pattern) {
    setMessage(els.configMessage, '服务地址必须以 http:// 或 https:// 开头且为合法地址', 'error')
    els.baseUrl.focus()
    return
  }
  const previousBaseUrl = snapshot?.config?.baseUrl || ''
  const previousPattern = permissionPatternFor(previousBaseUrl)
  const manifestHosts = chrome.runtime.getManifest().host_permissions || []
  // Default host_permissions are already granted; only other origins need a runtime prompt.
  const requiredCovered = hostPermissionCovers(manifestHosts, baseUrl)
  // Start the optional host permission request synchronously while the submit user gesture is active.
  const permissionPromise = requiredCovered ? Promise.resolve(true) : requestHostPermission(pattern)
  const config = {
    baseUrl,
    token,
    collection: els.collection.value.trim(),
    intervalMinutes: Number(intervalDropdown.getValue()),
  }
  await withButtonBusy(els.saveBtn, async () => {
    setMessage(els.configMessage, '正在请求站点访问权限…', '')
    const granted = await permissionPromise
    if (!granted) {
      setMessage(
        els.configMessage,
        `未获得访问 ${pattern} 的站点权限，配置未保存。请重新点击「保存并连接」并在浏览器弹窗中允许访问。`,
        'error',
      )
      return
    }
    setMessage(els.configMessage, '正在保存并尝试连接…', '')
    const res = await send({ type: MESSAGE.DATAROOST_SAVE_CONFIG, config })
    applySnapshot(res, { populateForm: true })
    const result = describeResult(res)
    setMessage(els.configMessage, result.text, result.tone)
    if (
      previousPattern &&
      previousPattern !== pattern &&
      !hostPermissionCovers(manifestHosts, previousBaseUrl)
    ) {
      void removeHostPermission(previousPattern)
    }
  })
}

async function syncNow() {
  await withButtonBusy(els.syncNowBtn, async () => {
    setMessage(els.configMessage, '正在同步…', '')
    const res = await send({ type: MESSAGE.DATAROOST_SYNC_NOW })
    applySnapshot(res, { populateForm: !state.formDirty })
    const result = describeResult(res)
    setMessage(
      els.configMessage,
      stateKey(res) === 'synced' ? `同步完成。${result.text.replace(/^已连接并完成同步。/, '')}` : result.text,
      result.tone,
    )
  })
}

async function disconnect() {
  const ok = window.confirm('确定断开 DataRoost 并清除本机保存的 Token 与同步配置吗？本地文档与分类不会被删除。')
  if (!ok) return
  await withButtonBusy(els.disconnectBtn, async () => {
    const res = await send({ type: MESSAGE.DATAROOST_DISCONNECT })
    applySnapshot(res, { populateForm: true })
    setMessage(els.configMessage, '已断开并清除 DataRoost 配置；本地文档与分类不受影响。', 'ok')
  })
}

async function initializeWithStrategy(strategy) {
  setMessage(els.configMessage, strategy === 'merge' ? '正在合并两侧数据…' : '正在以服务器为准覆盖本地…', '')
  const res = await send({ type: MESSAGE.DATAROOST_INITIALIZE, strategy })
  applySnapshot(res, { populateForm: !state.formDirty })
  const result = describeResult(res)
  if (stateKey(res) === 'synced') {
    const conflicts = (res.status && res.status.conflicts) || []
    setMessage(
      els.configMessage,
      strategy === 'merge'
        ? `已完成合并并同步。${conflicts.length ? `生成 ${conflicts.length} 条冲突副本，原记录采用服务器版本。` : ''}`
        : '已按服务器快照覆盖本地并完成同步。',
      conflicts.length ? 'warning' : 'ok',
    )
  } else {
    setMessage(els.configMessage, result.text, result.tone)
  }
}

function openServerWinsDialog() {
  els.serverWinsAck.checked = false
  els.serverWinsConfirm.disabled = true
  els.serverWinsDialog.showModal()
}

async function confirmServerWins() {
  if (!els.serverWinsAck.checked) return
  els.serverWinsDialog.close()
  await withButtonBusy(els.initServerWinsBtn, async () => {
    await initializeWithStrategy('server-wins')
  })
}

async function retryFailed() {
  await withButtonBusy(els.retryFailedBtn, async () => {
    setMessage(els.configMessage, '正在重试失败项…', '')
    const res = await send({ type: MESSAGE.DATAROOST_RETRY_FAILED })
    applySnapshot(res, { populateForm: !state.formDirty })
    const result = describeResult(res)
    setMessage(els.configMessage, result.text, result.tone)
  })
}

async function clearConflicts() {
  await withButtonBusy(els.clearConflictsBtn, async () => {
    const res = await send({ type: MESSAGE.DATAROOST_CLEAR_CONFLICTS })
    applySnapshot(res, { populateForm: false })
    setMessage(els.configMessage, '已清除冲突提示；冲突副本文档仍保留在资料库中。', 'ok')
  })
}

async function exportBackup() {
  let succeeded = false
  await withButtonBusy(els.exportBackupBtn, async () => {
    const res = await send({ type: MESSAGE.BACKUP_EXPORT })
    const blob = new Blob([res.content], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = res.filename
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
    setMessage(els.backupMessage, `已导出备份：${res.filename}`, 'ok')
    succeeded = true
  })
  return succeeded
}

async function importBackupFile(file) {
  if (!file) return
  setMessage(els.backupMessage, `正在导入 ${file.name}…`, '')
  try {
    const text = await file.text()
    const res = await send({ type: MESSAGE.BACKUP_IMPORT, text })
    setMessage(
      els.backupMessage,
      `已导入 ${file.name}：新增 ${res.added}，更新 ${res.updated}，跳过 ${res.skipped}（共 ${res.total} 条记录；同 ID 以更新时间较新者为准）`,
      'ok',
    )
    void refreshState({ populateForm: false })
  } catch (error) {
    setMessage(els.backupMessage, `导入失败：${error.message}`, 'error')
  } finally {
    els.importFileInput.value = ''
  }
}

async function copyShortcutsUrl() {
  try {
    await navigator.clipboard.writeText('chrome://extensions/shortcuts')
    const original = els.copyShortcutsUrlBtn.textContent
    els.copyShortcutsUrlBtn.textContent = '已复制'
    setTimeout(() => {
      els.copyShortcutsUrlBtn.textContent = original
    }, 1500)
  } catch {
    window.prompt('请手动复制以下地址并在新标签页打开：', 'chrome://extensions/shortcuts')
  }
}

function loadShortcut() {
  try {
    chrome.commands.getAll((commands) => {
      const command = (commands || []).find((item) => item.name === 'open-sidepad')
      els.shortcutValue.textContent = command && command.shortcut ? command.shortcut : '未设置（可在 chrome://extensions/shortcuts 设置）'
    })
  } catch {
    els.shortcutValue.textContent = '未设置'
  }
}

// Event bindings

els.baseUrl.addEventListener('input', () => {
  state.formDirty = true
  void updateConfigHints()
})
els.collection.addEventListener('input', () => {
  state.formDirty = true
})
els.token.addEventListener('input', () => {
  state.formDirty = true
})
els.tokenToggle.addEventListener('click', () => {
  setTokenVisibility(els.token.type === 'password')
})
els.configForm.addEventListener('submit', (event) => void saveConfig(event))
els.syncNowBtn.addEventListener('click', () => void syncNow())
els.disconnectBtn.addEventListener('click', () => void disconnect())
els.initMergeBtn.addEventListener('click', () => {
  void withButtonBusy(els.initMergeBtn, () => initializeWithStrategy('merge'))
})
els.initServerWinsBtn.addEventListener('click', openServerWinsDialog)
els.initBackupBtn.addEventListener('click', () => {
  void exportBackup().then((ok) => {
    if (ok) selectTab('backup')
  })
})
els.serverWinsAck.addEventListener('change', () => {
  els.serverWinsConfirm.disabled = !els.serverWinsAck.checked
})
els.serverWinsCancel.addEventListener('click', () => els.serverWinsDialog.close())
els.serverWinsConfirm.addEventListener('click', () => void confirmServerWins())
els.retryFailedBtn.addEventListener('click', () => void retryFailed())
els.clearConflictsBtn.addEventListener('click', () => void clearConflicts())
els.exportBackupBtn.addEventListener('click', () => void exportBackup())
els.importBackupBtn.addEventListener('click', () => els.importFileInput.click())
els.importFileInput.addEventListener('change', () => {
  const file = els.importFileInput.files && els.importFileInput.files[0]
  void importBackupFile(file)
})
els.copyShortcutsUrlBtn.addEventListener('click', () => void copyShortcutsUrl())

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') return
  if (changes[STATUS_KEY] || changes[CONFIG_KEY]) {
    void refreshState({ populateForm: !state.formDirty })
  }
})

function onHostPermissionsChanged() {
  void updateConfigHints()
  void refreshState({ populateForm: !state.formDirty })
}
if (typeof chrome.permissions?.onAdded?.addListener === 'function') {
  chrome.permissions.onAdded.addListener(onHostPermissionsChanged)
}
if (typeof chrome.permissions?.onRemoved?.addListener === 'function') {
  chrome.permissions.onRemoved.addListener(onHostPermissionsChanged)
}

async function boot() {
  els.versionBadge.textContent = `v${chrome.runtime.getManifest().version}`
  setupTabs()
  intervalDropdown = createDropdown({
    id: 'interval-dropdown-control',
    block: true,
    ariaLabel: '定时同步间隔',
    options: INTERVAL_OPTIONS,
    value: '5',
    onChange: () => {
      state.formDirty = true
    },
  })
  els.intervalDropdown.replaceChildren(intervalDropdown.element)
  loadShortcut()
  await refreshState({ populateForm: true })
}

void boot()
