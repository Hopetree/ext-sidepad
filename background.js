// ext-sidepad Background Service Worker (MV3, module).
// Owns the local library, all DataRoost SDK state, chrome.alarms sync,
// context menu saving and message handling for the side panel and options page.

import { createClient, adapters } from './vendor/dataroost-sync.esm.js'
import {
  ALARM_NAME,
  CATEGORY_KIND,
  CONFIG_KEY,
  CONTEXT_MENU_ID,
  DOCUMENT_KIND,
  LIBRARY_KEY,
  MESSAGE,
  PENDING_PURGES_KEY,
  SCHEMA_VERSION,
  SDK_ADAPTER_PREFIX,
  SDK_STATE_PREFIX,
  STATUS_KEY,
} from './lib/constants.js'
import {
  ConfigError,
  adapterNameFor,
  defaultConfig,
  effectiveIntervalMinutes,
  isConfigured,
  minIntervalMinutesForUserAgent,
  normalizeConfig,
  originPatternFor,
  validateConfigInput,
} from './lib/config.js'
import {
  cleanCategoryName,
  createCategory,
  createDocument,
  defaultTitleFromText,
  exportBackup,
  mergeImportedRecords,
  migrateLegacyResourceId,
  normalizeLibrary,
  normalizeStoredRecord,
  nowIso,
  parseBackup,
  resourceTypeFromId,
  restoreRecord,
  softDeleteRecord,
  updateRecord,
} from './lib/records.js'

// ---------------------------------------------------------------------------
// Small utilities

function codeError(code, message) {
  const error = new Error(message)
  error.code = code
  return error
}

function errorInfo(error) {
  return {
    code: error && error.code ? String(error.code) : 'error',
    message: error && error.message ? String(error.message) : String(error),
  }
}

const ERROR_HINTS = {
  auth_error:
    'Token 无效、已过期、被吊销或已轮换：请在设置页重新填写有效 Token 并保存（本地数据不受影响）。',
  forbidden:
    '当前 Token 无权访问该集合：请在 DataRoost 管理台调整客户端集合白名单，或更换 Token/集合名。',
  collection_mode_mismatch:
    '同名集合已存在但模式不是 doc（集合模式创建后不可修改）：请更换集合名。',
  protocol_mismatch: '内置同步 SDK 与 DataRoost 服务协议不兼容，请升级扩展。',
  network_error:
    '无法连接 DataRoost 服务：请确认服务已启动、地址正确且网络可用；本地编辑不受影响并进入待同步队列，将在下一次定时或手动同步时重试。',
  timeout: '连接 DataRoost 服务超时：本地编辑不受影响，将在下一次定时或手动同步时重试。',
  host_permission_missing:
    '缺少该服务地址的站点访问权限：请在设置页重新保存服务地址并在浏览器弹窗中允许访问，或检查扩展管理页的站点访问权限。',
  payload_too_large: '单条记录超过服务端 512 KiB 限制：请精简内容后重试。',
  invalid_payload: '记录不是合法的 JSON 载荷：请检查内容后重试。',
  config_missing: '尚未配置 DataRoost：请在设置页填写 Token、集合名并保存。',
  strategy_required: '本地与服务器都有数据：请在设置页选择「合并」或「以服务器为准」。',
  not_initialized: '集合尚未完成首次接入初始化：请在设置页选择接入策略。',
}

function withHint(info) {
  const hint = ERROR_HINTS[info.code]
  return hint ? { ...info, hint } : info
}

// All state-changing operations and syncs are serialized in this promise chain.
let opChain = Promise.resolve()
function enqueue(task) {
  const run = opChain.then(task, task)
  opChain = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

// ---------------------------------------------------------------------------
// Local storage helpers

async function readLibrary() {
  const stored = await chrome.storage.local.get(LIBRARY_KEY)
  return normalizeLibrary(stored[LIBRARY_KEY])
}

async function writeLibrary(library) {
  await chrome.storage.local.set({ [LIBRARY_KEY]: library })
}

function recordsEqual(a, b) {
  const aKeys = Object.keys(a)
  const bKeys = Object.keys(b)
  if (aKeys.length !== bKeys.length) return false
  for (const key of aKeys) {
    if (!(key in b)) return false
    if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) return false
  }
  return true
}

async function readConfig() {
  const stored = await chrome.storage.local.get(CONFIG_KEY)
  return normalizeConfig(stored[CONFIG_KEY])
}

async function readPendingPurges() {
  const stored = await chrome.storage.local.get(PENDING_PURGES_KEY)
  const value = stored[PENDING_PURGES_KEY]
  return Array.isArray(value) ? value.filter((item) => typeof item === 'string' && item) : []
}

async function writePendingPurges(ids) {
  await chrome.storage.local.set({ [PENDING_PURGES_KEY]: Array.from(new Set(ids)) })
}

function baseStatus(config) {
  const configured = isConfigured(config)
  return {
    state: configured ? 'idle' : 'unconfigured',
    configured,
    initialized: false,
    needsInit: false,
    needsReauth: false,
    localChangesPending: false,
    baseUrl: config.baseUrl,
    collection: config.collection,
    intervalMinutes: config.intervalMinutes,
    effectiveIntervalMinutes: effectiveIntervalMinutes(config.intervalMinutes, navigator.userAgent),
    trigger: null,
    lastSyncAt: null,
    timerSyncCount: 0,
    lastTimerAt: null,
    lastSummary: null,
    lastInitialize: null,
    pendingCount: 0,
    failedCount: 0,
    recordCount: 0,
    tombstoneCount: 0,
    conflicts: [],
    lastError: null,
    updatedAt: nowIso(),
  }
}

async function writeStatus(status) {
  await chrome.storage.local.set({ [STATUS_KEY]: status })
}

async function readStoredStatus(config) {
  const stored = await chrome.storage.local.get(STATUS_KEY)
  const raw = stored[STATUS_KEY]
  const base = baseStatus(config)
  if (!raw || typeof raw !== 'object') return base
  if (raw.baseUrl !== config.baseUrl || raw.collection !== config.collection) return base
  return {
    ...base,
    ...raw,
    configured: isConfigured(config),
    baseUrl: config.baseUrl,
    collection: config.collection,
    intervalMinutes: config.intervalMinutes,
    effectiveIntervalMinutes: effectiveIntervalMinutes(config.intervalMinutes, navigator.userAgent),
  }
}

// ---------------------------------------------------------------------------
// DataRoost SDK runtime (single client/handle owned by this Service Worker)

// { fingerprint, adapterName, client, handle, events: [] } | null
let sdkRuntime = null

function configFingerprint(config) {
  return `${config.baseUrl}|${config.token}|${config.collection}`
}

function publicConfig(config) {
  return {
    baseUrl: config.baseUrl,
    collection: config.collection,
    intervalMinutes: config.intervalMinutes,
    hasToken: isConfigured(config),
  }
}

// Runtime optional host permission for an explicit origin pattern, e.g. https://host:port/*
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

async function getSdkHandle(config) {
  if (!isConfigured(config)) {
    throw codeError('config_missing', '尚未配置客户端 Token，请在设置页保存 DataRoost 配置')
  }
  const pattern = originPatternFor(config.baseUrl)
  if (!pattern || !(await hasHostPermission(pattern))) {
    throw codeError(
      'host_permission_missing',
      `缺少对 ${pattern || config.baseUrl} 的访问权限：请在设置页重新保存服务地址并在浏览器弹窗中允许访问，或检查扩展管理页的站点访问权限`,
    )
  }
  const fingerprint = configFingerprint(config)
  if (sdkRuntime && sdkRuntime.fingerprint === fingerprint) {
    return sdkRuntime.handle
  }

  const adapterName = adapterNameFor(config.baseUrl, config.collection)
  const client = await createClient({
    baseUrl: config.baseUrl,
    token: config.token,
    storage: adapters.chromeStorage({ name: adapterName }),
    collections: { [config.collection]: 'doc' },
    maxRetries: 1,
    retryBaseDelayMs: 400,
    requestTimeoutMs: 8000,
  })
  const handle = client.collection(config.collection)
  const runtime = { fingerprint, adapterName, client, handle, events: [] }
  client.subscribe((event) => {
    if (!event || typeof event !== 'object') return
    runtime.events.push(event)
    if (runtime.events.length > 200) runtime.events.shift()
  })
  sdkRuntime = runtime
  return handle
}

async function seedLocalRecords(handle) {
  const library = await readLibrary()
  for (const record of Object.values(library.records)) {
    await pushLocalRecordIfNeeded(handle, record)
  }
}

async function pushLocalRecordIfNeeded(handle, record) {
  const existing = await handle.getRecord(record.id)
  if (!existing) {
    await handle.put(record.id, record)
    return
  }
  if (existing.deleted) return
  const payload = existing.payload
  const existingUpdated =
    payload && typeof payload === 'object' && typeof payload.updatedAt === 'string'
      ? payload.updatedAt
      : ''
  if (!existingUpdated || record.updatedAt > existingUpdated) {
    await handle.put(record.id, record)
  }
}

async function pushLocalChanges(handle) {
  const library = await readLibrary()
  for (const record of Object.values(library.records)) {
    await pushLocalRecordIfNeeded(handle, record)
  }
}

async function flushPendingPurges(handle) {
  const ids = await readPendingPurges()
  if (ids.length === 0) return
  const remaining = []
  for (const id of ids) {
    try {
      await handle.delete(id)
    } catch (error) {
      console.warn('[ext-sidepad] 处理待彻底删除记录失败', errorInfo(error).code)
      remaining.push(id)
    }
  }
  await writePendingPurges(remaining)
}

async function applySdkRecordsToLibrary(handle, { replace = false } = {}) {
  const sdkRecords = await handle.listRecords()
  const library = await readLibrary()
  const next = replace ? {} : { ...library.records }
  for (const sdkRecord of sdkRecords) {
    if (!sdkRecord || typeof sdkRecord.id !== 'string') continue
    if (sdkRecord.deleted) {
      // SDK tombstone: permanently deleted record. Legacy unprefixed IDs migrate to prefixed keys.
      delete next[sdkRecord.id]
      if (!resourceTypeFromId(sdkRecord.id)) {
        try {
          delete next[migrateLegacyResourceId(sdkRecord.id, DOCUMENT_KIND)]
          delete next[migrateLegacyResourceId(sdkRecord.id, CATEGORY_KIND)]
        } catch {
          // Ignore malformed legacy tombstone IDs.
        }
      }
      continue
    }
    const payload = sdkRecord.payload
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) continue
    try {
      const input = { ...payload, id: sdkRecord.id }
      if (sdkRecord.id !== payload.id) {
        input.conflictOf = payload.conflictOf || payload.id
      } else if (payload.conflictOf === undefined) {
        delete input.conflictOf
      }
      const normalized = normalizeStoredRecord(input, { migrateLegacy: true })
      if (
        normalized.kind === CATEGORY_KIND &&
        sdkRecord.id !== payload.id &&
        !normalized.name.endsWith('（冲突副本）')
      ) {
        normalized.name = `${normalized.name.slice(0, 34)}（冲突副本）`
      }
      next[normalized.id] = normalized
    } catch {
      // Ignore unexpected payloads that do not belong to the SidePad schema.
    }
  }
  if (!recordsEqual(library.records, next)) {
    await writeLibrary({ schemaVersion: SCHEMA_VERSION, records: next })
  }
}

// Mirror a local mutation into the already-created SDK handle (local write + outbox).
// If no SDK runtime exists yet, the next sync pushes the local library via pushLocalChanges().
async function mirrorRecordToSdk(record) {
  try {
    const config = await readConfig()
    if (!isConfigured(config)) return false
    if (!sdkRuntime || sdkRuntime.fingerprint !== configFingerprint(config)) return false
    await sdkRuntime.handle.put(record.id, record)
    return true
  } catch (error) {
    console.warn('[ext-sidepad] 写入本地同步镜像失败', errorInfo(error).code)
    return false
  }
}

async function tryDeleteFromSdk(id) {
  try {
    const config = await readConfig()
    if (!isConfigured(config)) return false
    if (!sdkRuntime || sdkRuntime.fingerprint !== configFingerprint(config)) return false
    await sdkRuntime.handle.delete(id)
    return true
  } catch (error) {
    console.warn('[ext-sidepad] 删除本地同步镜像失败', errorInfo(error).code)
    return false
  }
}

function mergeConflictEntries(previous, events) {
  const list = Array.isArray(previous) ? previous.slice() : []
  const seen = new Set(list.map((entry) => `${entry.id}|${entry.conflictId || ''}|${entry.status}`))
  for (const event of events) {
    const entry = {
      id: String(event.id ?? ''),
      conflictId: event.conflictId ? String(event.conflictId) : null,
      status: event.status === 'deleted_conflict' ? 'deleted_conflict' : 'conflict',
      at: typeof event.at === 'string' ? event.at : nowIso(),
    }
    const key = `${entry.id}|${entry.conflictId || ''}|${entry.status}`
    if (!seen.has(key)) {
      seen.add(key)
      list.unshift(entry)
    }
  }
  return list.slice(0, 50)
}

// ---------------------------------------------------------------------------
// Sync core (must be called inside enqueue)

async function syncInternal(trigger, options = {}) {
  const strategy = options.strategy === 'merge' || options.strategy === 'server-wins' ? options.strategy : null
  const config = await readConfig()
  const previous = await readStoredStatus(config)
  if (!isConfigured(config)) {
    const status = baseStatus(config)
    await writeStatus(status)
    return status
  }
  if (previous.needsReauth) {
    return previous
  }

  const startedAt = new Date()
  const prepared = {
    ...previous,
    state: 'syncing',
    configured: true,
    baseUrl: config.baseUrl,
    collection: config.collection,
    intervalMinutes: config.intervalMinutes,
    effectiveIntervalMinutes: effectiveIntervalMinutes(config.intervalMinutes, navigator.userAgent),
    trigger,
    updatedAt: nowIso(startedAt),
    ...(trigger === 'timer'
      ? {
          timerSyncCount: (Number(previous.timerSyncCount) || 0) + 1,
          lastTimerAt: nowIso(startedAt),
        }
      : {}),
  }
  await writeStatus(prepared)

  try {
    const handle = await getSdkHandle(config)
    const runtime = sdkRuntime
    runtime.events.length = 0
    let stats = await handle.stats()
    let initSummary = null

    if (strategy) {
      if (!stats.initialized) await seedLocalRecords(handle)
      if (strategy === 'merge') {
        await flushPendingPurges(handle)
      } else {
        // server-wins discards local pending changes, including local purges.
        await writePendingPurges([])
      }
      initSummary = await handle.initialize({ strategy })
    } else if (!stats.initialized) {
      await seedLocalRecords(handle)
      try {
        // Do not pass a strategy: one-sided data auto-merges, two-sided data raises strategy_required.
        initSummary = await handle.initialize()
      } catch (error) {
        if (error && error.code === 'strategy_required') {
          const status = {
            ...prepared,
            state: 'needs_init',
            initialized: false,
            needsInit: true,
            needsReauth: false,
            lastError: null,
            updatedAt: nowIso(),
          }
          await writeStatus(status)
          return status
        }
        throw error
      }
    } else {
      await flushPendingPurges(handle)
      await pushLocalChanges(handle)
    }

    const summary = await handle.sync()
    await applySdkRecordsToLibrary(handle, { replace: strategy === 'server-wins' })
    stats = await handle.stats()

    const events = runtime.events.slice()
    const conflictEvents = events.filter((event) => event && event.type === 'conflict')
    const errorEvents = events.filter((event) => event && event.type === 'error')
    const conflicts = mergeConflictEntries(previous.conflicts, conflictEvents)
    const failedCount = Number(stats.failedCount) || 0
    let lastError = null
    if (errorEvents.length > 0) {
      const first = (errorEvents[0] && errorEvents[0].error) || {}
      lastError = withHint({
        code: first.code ? String(first.code) : 'sync_item_error',
        message: first.message ? String(first.message) : '有记录同步失败',
      })
    } else if (failedCount > 0) {
      lastError = {
        code: 'failed_items',
        message: `有 ${failedCount} 条记录同步失败`,
        hint: '请修改或删除对应记录后重试，或点击「重试失败项」。',
      }
    }

    const finishedAt = nowIso()
    const pendingCount = Number(stats.pendingCount) || 0
    const status = {
      ...prepared,
      state: failedCount > 0 ? 'synced_with_errors' : 'synced',
      configured: true,
      initialized: Boolean(stats.initialized),
      needsInit: false,
      needsReauth: false,
      localChangesPending: pendingCount > 0,
      trigger,
      lastSyncAt: finishedAt,
      lastSummary: summary || null,
      lastInitialize: initSummary || null,
      pendingCount,
      failedCount,
      recordCount: Number(stats.recordCount) || 0,
      tombstoneCount: Number(stats.tombstoneCount) || 0,
      conflicts,
      lastError,
      updatedAt: finishedAt,
    }
    await writeStatus(status)
    console.log('[ext-sidepad] 同步完成', trigger, summary || {})
    return status
  } catch (error) {
    const info = withHint(errorInfo(error))
    if (info.code === 'auth_error') {
      // Clear cached client so the next attempt requires fresh configuration.
      sdkRuntime = null
    }
    const needsInit = info.code === 'strategy_required' || info.code === 'not_initialized'
    const needsReauth = info.code === 'auth_error'
    let state = 'error'
    if (needsInit) state = 'needs_init'
    else if (needsReauth) state = 'needs_reauth'
    else if (info.code === 'network_error' || info.code === 'timeout') state = 'offline'
    else if (info.code === 'host_permission_missing' || info.code === 'permission_denied') {
      state = 'permission_denied'
    }
    const status = {
      ...prepared,
      state,
      needsInit,
      needsReauth,
      lastError: { ...info, at: nowIso() },
      updatedAt: nowIso(),
    }
    await writeStatus(status)
    console.warn('[ext-sidepad] 同步失败', trigger, info.code, info.message)
    return status
  }
}

async function enqueueSync(trigger, options) {
  return enqueue(() => syncInternal(trigger, options))
}

// Local edits only persist locally and into the SDK outbox. They never trigger
// a network sync; this flag lets the UI show "待同步" until the next scheduled,
// manual, startup/install or config-triggered sync completes.
async function markLocalChangesPending() {
  try {
    const config = await readConfig()
    if (!isConfigured(config)) return
    const status = await readStoredStatus(config)
    if (status.localChangesPending) return
    await writeStatus({ ...status, localChangesPending: true, updatedAt: nowIso() })
  } catch (error) {
    console.warn('[ext-sidepad] 更新待同步状态失败', errorInfo(error).code)
  }
}

async function ensureAlarm(config, { force = false } = {}) {
  if (!isConfigured(config)) {
    try {
      await chrome.alarms.clear(ALARM_NAME)
    } catch {
      // ignore
    }
    return
  }
  const period = effectiveIntervalMinutes(config.intervalMinutes, navigator.userAgent)
  try {
    const existing = await chrome.alarms.get(ALARM_NAME)
    if (force || !existing || existing.periodInMinutes !== period) {
      await chrome.alarms.create(ALARM_NAME, { delayInMinutes: period, periodInMinutes: period })
      console.log('[ext-sidepad] 已设置定时同步，周期（分钟）：', period)
    }
  } catch (error) {
    console.warn('[ext-sidepad] 设置定时同步失败', errorInfo(error).code)
  }
}

async function removeSdkStateKeys(keepKey) {
  try {
    const all = await chrome.storage.local.get(null)
    const prefix = `${SDK_STATE_PREFIX}${SDK_ADAPTER_PREFIX}`
    const remove = Object.keys(all).filter(
      (key) => key.startsWith(prefix) && key.endsWith(':state') && key !== keepKey,
    )
    if (remove.length > 0) await chrome.storage.local.remove(remove)
  } catch (error) {
    console.warn('[ext-sidepad] 清理旧同步缓存失败', errorInfo(error).code)
  }
}

async function cleanupOldSdkStates(currentAdapterName) {
  await removeSdkStateKeys(`${SDK_STATE_PREFIX}${currentAdapterName}:state`)
}

// ---------------------------------------------------------------------------
// Library operations (called inside enqueue)

function normalizeCategoryId(library, value) {
  if (typeof value !== 'string' || !value) return null
  const category = library.records[value]
  return category && category.kind === CATEGORY_KIND && !category.deleted ? value : null
}

async function createDocumentInternal(input) {
  const raw = input && typeof input === 'object' ? input : {}
  const library = await readLibrary()
  const record = createDocument(
    {
      title: raw.title ?? '',
      body: raw.body ?? '',
      categoryId: normalizeCategoryId(library, raw.categoryId),
      pinned: Boolean(raw.pinned),
    },
    { existing: library.records },
  )
  library.records[record.id] = record
  await writeLibrary(library)
  await mirrorRecordToSdk(record)
  await markLocalChangesPending()
  return { record }
}

async function updateRecordInternal(message) {
  const raw = message && typeof message === 'object' ? message : {}
  const id = typeof raw.id === 'string' ? raw.id : ''
  const patch = raw.patch && typeof raw.patch === 'object' ? raw.patch : {}
  const library = await readLibrary()
  const record = library.records[id]
  if (!record) throw codeError('not_found', '记录不存在')
  if (record.deleted) throw codeError('record_deleted', '记录已在回收站中，无法编辑')

  let nextPatch
  if (record.kind === CATEGORY_KIND) {
    nextPatch = {}
    if (patch.name !== undefined) {
      const name = cleanCategoryName(patch.name)
      if (!name) throw codeError('invalid_category_name', '分类名称不能为空')
      const duplicate = Object.values(library.records).some(
        (item) =>
          item.kind === CATEGORY_KIND &&
          !item.deleted &&
          item.id !== record.id &&
          item.name.toLowerCase() === name.toLowerCase(),
      )
      if (duplicate) throw codeError('duplicate_category', `已存在同名分类「${name}」`)
      nextPatch.name = name
    }
  } else if (record.kind === DOCUMENT_KIND) {
    nextPatch = {}
    if (patch.title !== undefined) nextPatch.title = patch.title
    if (patch.body !== undefined) nextPatch.body = patch.body
    if (patch.pinned !== undefined) nextPatch.pinned = patch.pinned
    if (patch.categoryId !== undefined) {
      nextPatch.categoryId = normalizeCategoryId(library, patch.categoryId)
    }
  } else {
    throw codeError('invalid_request', '未知记录类型')
  }

  const next = updateRecord(record, nextPatch, new Date())
  if (next === record) return { record, changed: false }
  library.records[id] = next
  await writeLibrary(library)
  await mirrorRecordToSdk(next)
  await markLocalChangesPending()
  return { record: next, changed: true }
}

async function softDeleteInternal(id) {
  const library = await readLibrary()
  const record = library.records[id]
  if (!record) throw codeError('not_found', '记录不存在')
  if (record.kind !== DOCUMENT_KIND) throw codeError('invalid_request', '只能删除文档')
  if (record.deleted) return { record }
  const next = softDeleteRecord(record, new Date())
  library.records[id] = next
  await writeLibrary(library)
  await mirrorRecordToSdk(next)
  await markLocalChangesPending()
  return { record: next }
}

async function restoreInternal(id) {
  const library = await readLibrary()
  const record = library.records[id]
  if (!record) throw codeError('not_found', '记录不存在')
  if (record.kind !== DOCUMENT_KIND) throw codeError('invalid_request', '只能恢复文档')
  if (!record.deleted) return { record }
  let next = restoreRecord(record, new Date())
  if (next.categoryId && !normalizeCategoryId(library, next.categoryId)) {
    next = { ...next, categoryId: null }
  }
  library.records[id] = next
  await writeLibrary(library)
  await mirrorRecordToSdk(next)
  await markLocalChangesPending()
  return { record: next }
}

async function purgeInternal(id) {
  const library = await readLibrary()
  const record = library.records[id]
  if (!record) return { id, purged: false }
  delete library.records[id]
  const pending = await readPendingPurges()
  pending.push(id)
  await writePendingPurges(pending)
  await writeLibrary(library)
  if (await tryDeleteFromSdk(id)) {
    await writePendingPurges((await readPendingPurges()).filter((item) => item !== id))
  }
  await markLocalChangesPending()
  return { id, purged: true }
}

async function emptyTrashInternal() {
  const library = await readLibrary()
  const ids = Object.values(library.records)
    .filter((record) => record.kind === DOCUMENT_KIND && record.deleted)
    .map((record) => record.id)
  if (ids.length === 0) return { purged: 0 }
  for (const id of ids) delete library.records[id]
  const pending = await readPendingPurges()
  await writePendingPurges([...pending, ...ids])
  await writeLibrary(library)
  const remaining = []
  for (const id of ids) {
    if (!(await tryDeleteFromSdk(id))) remaining.push(id)
  }
  const pendingAfter = await readPendingPurges()
  await writePendingPurges(pendingAfter.filter((id) => !ids.includes(id) || remaining.includes(id)))
  await markLocalChangesPending()
  return { purged: ids.length }
}

async function reorderCategoriesInternal(message) {
  const rawIds = message && Array.isArray(message.ids) ? message.ids : null
  if (!rawIds) throw codeError('invalid_request', '缺少分类顺序列表')
  const ids = []
  const seen = new Set()
  for (const id of rawIds) {
    if (typeof id !== 'string' || !id || seen.has(id)) {
      throw codeError('invalid_request', '分类顺序列表不合法')
    }
    ids.push(id)
    seen.add(id)
  }
  const library = await readLibrary()
  const activeIds = Object.values(library.records)
    .filter((record) => record.kind === CATEGORY_KIND && !record.deleted)
    .map((record) => record.id)
  if (ids.length !== activeIds.length || activeIds.some((id) => !seen.has(id))) {
    throw codeError('invalid_request', '分类列表已变化，请刷新后重试')
  }
  const now = new Date()
  const changed = []
  for (let index = 0; index < ids.length; index += 1) {
    const record = library.records[ids[index]]
    if (record.order === index) continue
    const next = updateRecord(record, { order: index }, now)
    if (next !== record) {
      library.records[next.id] = next
      changed.push(next)
    }
  }
  if (changed.length === 0) return { changed: 0, records: [] }
  await writeLibrary(library)
  for (const record of changed) await mirrorRecordToSdk(record)
  await markLocalChangesPending()
  return { changed: changed.length, records: changed }
}

async function createCategoryInternal(input) {
  const raw = input && typeof input === 'object' ? input : {}
  const name = cleanCategoryName(raw.name)
  if (!name) throw codeError('invalid_category_name', '分类名称不能为空')
  const library = await readLibrary()
  const duplicate = Object.values(library.records).some(
    (item) =>
      item.kind === CATEGORY_KIND &&
      !item.deleted &&
      item.name.toLowerCase() === name.toLowerCase(),
  )
  if (duplicate) throw codeError('duplicate_category', `已存在同名分类「${name}」`)
  const record = createCategory({ name }, { existing: library.records })
  library.records[record.id] = record
  await writeLibrary(library)
  await mirrorRecordToSdk(record)
  await markLocalChangesPending()
  return { record }
}

async function deleteCategoryInternal(id) {
  const now = new Date()
  const library = await readLibrary()
  const category = library.records[id]
  if (!category || category.kind !== CATEGORY_KIND) throw codeError('not_found', '分类不存在')
  if (category.deleted) return { id, unassigned: 0 }
  const changed = []
  const nextCategory = softDeleteRecord(category, now)
  library.records[id] = nextCategory
  changed.push(nextCategory)
  let unassigned = 0
  for (const record of Object.values(library.records)) {
    if (record.kind !== DOCUMENT_KIND || record.deleted) continue
    if (record.categoryId !== id) continue
    const next = updateRecord(record, { categoryId: null }, now)
    library.records[record.id] = next
    changed.push(next)
    unassigned += 1
  }
  await writeLibrary(library)
  for (const record of changed) await mirrorRecordToSdk(record)
  await markLocalChangesPending()
  return { id, unassigned }
}

async function exportBackupInternal() {
  const library = await readLibrary()
  const backup = exportBackup(library.records)
  const date = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  const stamp =
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  return {
    filename: `ext-sidepad-backup-${stamp}.json`,
    content: `${JSON.stringify(backup, null, 2)}\n`,
  }
}

async function importBackupInternal(input) {
  const raw = input && typeof input === 'object' ? input : {}
  if (typeof raw.text !== 'string') throw codeError('invalid_request', '缺少备份文件内容')
  const parsed = parseBackup(raw.text)
  const library = await readLibrary()
  const merged = mergeImportedRecords(library.records, parsed.records)
  const total = Object.keys(parsed.records).length
  if (merged.changedIds.length === 0) {
    return { added: 0, updated: 0, skipped: merged.skipped, total }
  }
  await writeLibrary({ schemaVersion: SCHEMA_VERSION, records: merged.records })
  for (const id of merged.changedIds) {
    const record = merged.records[id]
    if (record) await mirrorRecordToSdk(record)
  }
  await markLocalChangesPending()
  return { added: merged.added, updated: merged.updated, skipped: merged.skipped, total }
}

// ---------------------------------------------------------------------------
// DataRoost configuration operations (called inside enqueue)

async function saveConfigInternal(input) {
  const existing = await readConfig()
  const raw = input && typeof input === 'object' ? input : {}
  const candidate = {
    baseUrl: raw.baseUrl,
    token: typeof raw.token === 'string' && raw.token.trim() ? raw.token : existing.token,
    collection: raw.collection,
    intervalMinutes: raw.intervalMinutes,
  }
  let validated
  try {
    validated = validateConfigInput(candidate)
  } catch (error) {
    if (error instanceof ConfigError) throw error
    throw new ConfigError('invalid_config', error.message || '配置不合法')
  }
  await chrome.storage.local.set({ [CONFIG_KEY]: validated })
  sdkRuntime = null
  await cleanupOldSdkStates(adapterNameFor(validated.baseUrl, validated.collection))
  const initialStatus = baseStatus(validated)
  // Existing local records are pending until the first sync/initialization completes.
  const library = await readLibrary()
  if (Object.keys(library.records).length > 0) initialStatus.localChangesPending = true
  await writeStatus(initialStatus)
  await ensureAlarm(validated, { force: true })
  await syncInternal('config')
  return getStateSnapshotInternal()
}

async function disconnectInternal() {
  sdkRuntime = null
  await chrome.storage.local.remove([CONFIG_KEY, PENDING_PURGES_KEY])
  await removeSdkStateKeys(null)
  await chrome.alarms.clear(ALARM_NAME).catch(() => undefined)
  const config = defaultConfig()
  await writeStatus(baseStatus(config))
  return getStateSnapshotInternal()
}

async function initializeWithStrategyInternal(strategy) {
  if (strategy !== 'merge' && strategy !== 'server-wins') {
    throw codeError('invalid_request', '初始化策略必须是 merge 或 server-wins')
  }
  const config = await readConfig()
  if (!isConfigured(config)) throw codeError('config_missing', '尚未配置 DataRoost，请先在设置页保存配置')
  const status = await readStoredStatus(config)
  if (status.needsReauth) throw codeError('auth_error', 'Token 无效或已过期，请重新填写 Token 并保存')
  await ensureAlarm(config, { force: false })
  await syncInternal('manual', { strategy })
  return getStateSnapshotInternal()
}

async function retryFailedInternal() {
  const config = await readConfig()
  if (!isConfigured(config)) throw codeError('config_missing', '尚未配置 DataRoost')
  const status = await readStoredStatus(config)
  if (status.needsReauth) throw codeError('auth_error', 'Token 无效或已过期，请重新填写 Token 并保存')
  const handle = await getSdkHandle(config)
  await handle.retryFailed()
  await syncInternal('manual')
  return getStateSnapshotInternal()
}

async function clearConflictsInternal() {
  const config = await readConfig()
  const status = await readStoredStatus(config)
  await writeStatus({ ...status, conflicts: [], updatedAt: nowIso() })
  return getStateSnapshotInternal()
}

async function manualSyncInternal() {
  const config = await readConfig()
  if (!isConfigured(config)) throw codeError('config_missing', '尚未配置 DataRoost，请先在设置页保存配置')
  await ensureAlarm(config, { force: false })
  await syncInternal('manual')
  return getStateSnapshotInternal()
}

async function getStateSnapshotInternal() {
  const config = await readConfig()
  const status = await readStoredStatus(config)
  let alarm = null
  try {
    alarm = await chrome.alarms.get(ALARM_NAME)
  } catch {
    alarm = null
  }
  const pattern = originPatternFor(config.baseUrl)
  return {
    config: publicConfig(config),
    status,
    scheduled: Boolean(alarm),
    alarmPeriodMinutes: alarm ? alarm.periodInMinutes : null,
    effectiveIntervalMinutes: effectiveIntervalMinutes(config.intervalMinutes, navigator.userAgent),
    runtimeMinIntervalMinutes: minIntervalMinutesForUserAgent(navigator.userAgent),
    hostPermission: {
      pattern,
      granted: Boolean(pattern) && (await hasHostPermission(pattern)),
    },
    optionalHostPermissions: chrome.runtime.getManifest().optional_host_permissions || [],
  }
}

// ---------------------------------------------------------------------------
// Messaging

async function handleMessage(message) {
  if (!message || typeof message.type !== 'string') {
    throw codeError('invalid_request', '未知消息')
  }
  switch (message.type) {
    case MESSAGE.LIBRARY_CREATE_DOCUMENT:
      return enqueue(() => createDocumentInternal(message))
    case MESSAGE.LIBRARY_UPDATE_RECORD:
      return enqueue(() => updateRecordInternal(message))
    case MESSAGE.LIBRARY_SOFT_DELETE:
      return enqueue(() => softDeleteInternal(message.id))
    case MESSAGE.LIBRARY_RESTORE:
      return enqueue(() => restoreInternal(message.id))
    case MESSAGE.LIBRARY_PURGE:
      return enqueue(() => purgeInternal(message.id))
    case MESSAGE.LIBRARY_EMPTY_TRASH:
      return enqueue(() => emptyTrashInternal())
    case MESSAGE.LIBRARY_CREATE_CATEGORY:
      return enqueue(() => createCategoryInternal(message))
    case MESSAGE.LIBRARY_REORDER_CATEGORIES:
      return enqueue(() => reorderCategoriesInternal(message))
    case MESSAGE.LIBRARY_DELETE_CATEGORY:
      return enqueue(() => deleteCategoryInternal(message.id))
    case MESSAGE.BACKUP_EXPORT:
      return enqueue(() => exportBackupInternal())
    case MESSAGE.BACKUP_IMPORT:
      return enqueue(() => importBackupInternal(message))
    case MESSAGE.DATAROOST_GET_STATE:
      return getStateSnapshotInternal()
    case MESSAGE.DATAROOST_SAVE_CONFIG:
      return enqueue(() => saveConfigInternal(message.config))
    case MESSAGE.DATAROOST_DISCONNECT:
      return enqueue(() => disconnectInternal())
    case MESSAGE.DATAROOST_SYNC_NOW:
      return enqueue(() => manualSyncInternal())
    case MESSAGE.DATAROOST_INITIALIZE:
      return enqueue(() => initializeWithStrategyInternal(message.strategy))
    case MESSAGE.DATAROOST_RETRY_FAILED:
      return enqueue(() => retryFailedInternal())
    case MESSAGE.DATAROOST_CLEAR_CONFLICTS:
      return enqueue(() => clearConflictsInternal())
    case MESSAGE.UI_READY:
      try {
        await chrome.action.setBadgeText({ text: '' })
      } catch {
        // ignore
      }
      return {}
    default:
      throw codeError('invalid_request', `未知消息类型：${message.type}`)
  }
}

// ---------------------------------------------------------------------------
// Side panel, context menu, shortcut, lifecycle listeners
// Registered synchronously at top level so MV3 wake-ups never miss an event.

async function ensureSidePanelBehavior() {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })
  } catch (error) {
    console.warn('[ext-sidepad] 设置侧边栏行为失败', errorInfo(error).code)
  }
}

function setupContextMenus() {
  return new Promise((resolve) => {
    try {
      chrome.contextMenus.removeAll(() => {
        try {
          chrome.contextMenus.create({
            id: CONTEXT_MENU_ID,
            title: '将所选文本存入 SidePad',
            contexts: ['selection'],
          })
        } catch (error) {
          console.warn('[ext-sidepad] 创建右键菜单失败', errorInfo(error).code)
        }
        resolve()
      })
    } catch (error) {
      console.warn('[ext-sidepad] 清理右键菜单失败', errorInfo(error).code)
      resolve()
    }
  })
}

async function handleContextSave(info, tab) {
  const text = String((info && info.selectionText) || '')
    .replace(/\r\n/g, '\n')
    .replace(/\s+$/, '')
  if (!text.trim()) return
  try {
    await enqueue(async () => {
      const library = await readLibrary()
      const record = createDocument(
        {
          title: defaultTitleFromText(text, '文档'),
          body: text,
          categoryId: null,
          pinned: false,
        },
        { existing: library.records },
      )
      library.records[record.id] = record
      await writeLibrary(library)
      await mirrorRecordToSdk(record)
      await markLocalChangesPending()
      return record
    })
    try {
      await chrome.action.setBadgeBackgroundColor({ color: '#0d6e64' })
      await chrome.action.setBadgeText({ text: '新' })
    } catch {
      // ignore
    }
  } catch (error) {
    console.warn('[ext-sidepad] 右键保存失败', errorInfo(error).code)
  }
  void tab
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!info || info.menuItemId !== CONTEXT_MENU_ID) return
  // sidePanel.open needs the user gesture, so call it before any await.
  if (tab && Number.isInteger(tab.id)) {
    try {
      chrome.sidePanel.open({ tabId: tab.id }).catch(() => undefined)
    } catch {
      // ignore
    }
  }
  void handleContextSave(info, tab)
})

chrome.commands.onCommand.addListener((command, tab) => {
  if (command !== 'open-sidepad') return
  try {
    if (tab && Number.isInteger(tab.windowId)) {
      chrome.sidePanel.open({ windowId: tab.windowId }).catch((error) => {
        console.warn('[ext-sidepad] 快捷键打开侧边栏失败', errorInfo(error).code)
      })
    } else {
      void chrome.tabs
        .query({ active: true, lastFocusedWindow: true })
        .then(async ([active]) => {
          if (active && Number.isInteger(active.windowId)) {
            await chrome.sidePanel.open({ windowId: active.windowId })
          }
        })
        .catch((error) => console.warn('[ext-sidepad] 快捷键打开侧边栏失败', errorInfo(error).code))
    }
  } catch (error) {
    console.warn('[ext-sidepad] 快捷键打开侧边栏失败', errorInfo(error).code)
  }
})

chrome.alarms.onAlarm.addListener((alarm) => {
  if (!alarm || alarm.name !== ALARM_NAME) return
  void (async () => {
    const config = await readConfig()
    if (!isConfigured(config)) return
    const status = await readStoredStatus(config)
    if (status.needsReauth || status.needsInit) return
    await enqueueSync('timer').catch(() => undefined)
  })()
})

chrome.runtime.onInstalled.addListener((details) => {
  void (async () => {
    await ensureSidePanelBehavior()
    await setupContextMenus()
    try {
      const config = await readConfig()
      await ensureAlarm(config, { force: true })
      if (!isConfigured(config)) {
        await writeStatus(baseStatus(config))
      } else {
        const status = await readStoredStatus(config)
        if (!status.needsReauth && !status.needsInit) {
          await enqueueSync('install').catch(() => undefined)
        }
      }
    } catch (error) {
      console.warn('[ext-sidepad] 安装初始化失败', errorInfo(error).code)
    }
    if (details && details.reason === 'install') {
      try {
        await chrome.runtime.openOptionsPage()
      } catch {
        // Opening the options page is a convenience; ignore failures.
      }
    }
  })()
})

chrome.runtime.onStartup.addListener(() => {
  void (async () => {
    await ensureSidePanelBehavior()
    await setupContextMenus()
    try {
      const config = await readConfig()
      await ensureAlarm(config, { force: false })
      if (!isConfigured(config)) {
        const stored = await chrome.storage.local.get(STATUS_KEY)
        if (!stored[STATUS_KEY]) await writeStatus(baseStatus(config))
      } else {
        const status = await readStoredStatus(config)
        if (!status.needsReauth && !status.needsInit) {
          await enqueueSync('startup').catch(() => undefined)
        }
      }
    } catch (error) {
      console.warn('[ext-sidepad] 启动初始化失败', errorInfo(error).code)
    }
  })()
})

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  handleMessage(message)
    .then((result) => sendResponse({ ok: true, ...(result || {}) }))
    .catch((error) => {
      const info = errorInfo(error)
      sendResponse({ ok: false, error: info })
    })
  return true
})

async function bootOnWake() {
  try {
    await ensureSidePanelBehavior()
    const config = await readConfig()
    await ensureAlarm(config, { force: false })
    const stored = await chrome.storage.local.get(STATUS_KEY)
    if (!isConfigured(config)) {
      const raw = stored[STATUS_KEY]
      if (!raw || raw.configured) await writeStatus(baseStatus(config))
    }
  } catch (error) {
    console.warn('[ext-sidepad] 后台唤醒初始化失败', errorInfo(error).code)
  }
}

void bootOnWake()
