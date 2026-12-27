// Pure data model for documents, categories, soft deletion and JSON backups.
//
// Resource ID convention for the DataRoost `doc` collection (also documented in README):
//   - every record ID is "<type-prefix>-<unique-suffix>" (one "-" delimiter between prefix and suffix)
//   - prefix is the lowercase business type name used in code (`kind`), and is used ONLY at the
//     leading prefix position:
//       document -> document-<suffix>
//       category -> category-<suffix>
//   - to infer the resource type from an ID, only the part before the first "-" is parsed
//     (`resourceTypeFromId`). Types never share a prefix; unprefixed UUIDs / serials are rejected.
//   - new IDs are created once via createResourceId() with timestamp + random hex suffix and
//     persisted; rendering and sync retries never regenerate them. SDK conflict copies keep the
//     original prefix before the first "-" (e.g. document-<suffix>~conflict~<stamp>-<rand>).
//   - legacy (pre-prefix) IDs are migrated deterministically (<kind>-<oldId>, or "<kind>-h<hash>"
//     when too long) so the same record maps to the same ID across clients/retries.

import {
  APP_ID,
  BACKUP_SCHEMA_VERSION,
  CATEGORY_KIND,
  CATEGORY_NAME_MAX_LENGTH,
  DEFAULT_TITLE_MAX_LENGTH,
  DOCUMENT_KIND,
  SCHEMA_VERSION,
  TITLE_MAX_LENGTH,
} from './constants.js'

export class RecordError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'RecordError'
    this.code = code
  }
}

export class BackupError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'BackupError'
    this.code = code
  }
}

// Business type (code `kind`) -> leading ID prefix. Keep both lowercase and identical to `kind`.
export const RESOURCE_ID_PREFIXES = Object.freeze({
  [DOCUMENT_KIND]: DOCUMENT_KIND,
  [CATEGORY_KIND]: CATEGORY_KIND,
})

const RESOURCE_TYPES = new Set(Object.keys(RESOURCE_ID_PREFIXES))

export function nowIso(now = new Date()) {
  return now.toISOString()
}

export function emptyLibrary() {
  return { schemaVersion: SCHEMA_VERSION, records: {} }
}

export function cleanTitle(value) {
  const text = typeof value === 'string' ? value : String(value ?? '')
  return text.trim().slice(0, TITLE_MAX_LENGTH)
}

export function cleanBody(value) {
  return typeof value === 'string' ? value : String(value ?? '')
}

export function cleanCategoryName(value) {
  return (typeof value === 'string' ? value : String(value ?? ''))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, CATEGORY_NAME_MAX_LENGTH)
}

/** Non-negative integer category sort position; missing/invalid values mean "unordered". */
export function cleanCategoryOrder(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return undefined
  if (typeof value === 'string' && value.trim() === '') return undefined
  const order = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(order) || order < 0) return undefined
  return Math.trunc(order)
}

function pad2(number) {
  return String(number).padStart(2, '0')
}

export function formatLocalDateTime(date = new Date()) {
  return (
    `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ` +
    `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
  )
}

/** Default title: first non-empty line, otherwise a timestamped fallback. */
export function defaultTitleFromText(text, fallbackPrefix = '文档', date = new Date()) {
  const lines = cleanBody(text).split(/\r?\n/)
  for (const line of lines) {
    const trimmed = line.trim()
    if (trimmed) return trimmed.slice(0, DEFAULT_TITLE_MAX_LENGTH)
  }
  return `${fallbackPrefix} ${formatLocalDateTime(date)}`
}

function cleanIso(value, fallback) {
  if (typeof value === 'string') {
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString()
  }
  return fallback
}

/** Validate a DataRoost-compatible record ID (1-200 UTF-8 bytes, no '/', no control chars). */
export function isValidRecordId(value) {
  if (typeof value !== 'string' || value.length === 0) return false
  if (value.includes('/')) return false
  // Reject C0/C1 control characters.
  for (const ch of value) {
    const code = ch.codePointAt(0)
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return false
  }
  return new TextEncoder().encode(value).length <= 200
}

function assertRecordId(value) {
  if (!isValidRecordId(value)) {
    throw new RecordError('invalid_record', '记录 ID 不合法（需为 1-200 字节、不含 / 和控制字符）')
  }
  return value
}

export function resourcePrefixForType(type) {
  return RESOURCE_TYPES.has(type) ? RESOURCE_ID_PREFIXES[type] : ''
}

/** Infer resource type by parsing ONLY the part before the first "-". */
export function resourceTypeFromId(id) {
  if (typeof id !== 'string') return ''
  const dash = id.indexOf('-')
  if (dash <= 0) return ''
  const prefix = id.slice(0, dash)
  for (const [type, expectedPrefix] of Object.entries(RESOURCE_ID_PREFIXES)) {
    if (prefix === expectedPrefix) return type
  }
  return ''
}

export function isResourceIdForType(id, type) {
  if (typeof id !== 'string' || !RESOURCE_TYPES.has(type)) return false
  if (!isValidRecordId(id)) return false
  if (!id.startsWith(`${type}-`)) return false
  if (resourceTypeFromId(id) !== type) return false
  return id.length > type.length + 1
}

function assertResourceIdForType(id, type) {
  if (!isValidRecordId(id)) {
    throw new RecordError('invalid_record', '记录 ID 不合法（需为 1-200 字节、不含 / 和控制字符）')
  }
  if (!isResourceIdForType(id, type)) {
    throw new RecordError('invalid_record', `记录 ID 必须以 ${type}- 开头（资源 ID 前缀约定见 README）`)
  }
  return id
}

function stableHashHex(text) {
  const input = String(text)
  const fnv = (seed) => {
    let hash = seed >>> 0
    for (let i = 0; i < input.length; i += 1) {
      hash ^= input.charCodeAt(i)
      hash = Math.imul(hash, 0x01000193) >>> 0
    }
    return hash.toString(16).padStart(8, '0')
  }
  return `${fnv(0x811c9dc5)}${fnv(0x01000193 ^ 0x9e3779b9)}`
}

/**
 * Deterministically migrate a legacy/unprefixed ID to "<kind>-<suffix>".
 * - If the ID already uses the right prefix, it is returned unchanged.
 * - Short legacy IDs (UUIDs, old conflict-copy IDs) become "<kind>-<oldId>".
 * - IDs that would exceed DataRoost's 200-byte limit use a stable hash suffix instead.
 */
export function migrateLegacyResourceId(id, type) {
  assertRecordId(id)
  if (!RESOURCE_TYPES.has(type)) throw new RecordError('invalid_record', `未知资源类型：${type}`)
  if (isResourceIdForType(id, type)) return id
  const candidate = `${type}-${id}`
  if (isValidRecordId(candidate)) return candidate
  return `${type}-h${stableHashHex(id)}`
}

/**
 * Generate a new resource ID: "<type>-<hex timestamp><hex random segment>".
 * The suffix uses only [0-9a-f], so the type-prefix word only appears before the first "-".
 * Callers persist the result; it is never regenerated during rendering or sync retries.
 */
export function createResourceId(type, options = {}) {
  if (!RESOURCE_TYPES.has(type)) throw new RecordError('invalid_record', `未知资源类型：${type}`)
  const now = options.now instanceof Date ? options.now : new Date()
  const randomUUID =
    typeof options.randomUUID === 'function' ? options.randomUUID : () => globalThis.crypto.randomUUID()
  const existing = options.existing
  const isTaken = (id) => {
    if (!existing) return false
    if (existing instanceof Set) return existing.has(id)
    if (Array.isArray(existing)) return existing.includes(id)
    if (typeof existing === 'object') return Object.prototype.hasOwnProperty.call(existing, id)
    return false
  }
  const stamp = (Number.isFinite(now.getTime()) ? Math.max(0, Math.trunc(now.getTime())) : Date.now()).toString(16)
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const randomPart = String(randomUUID())
      .replace(/-/g, '')
      .replace(/[^0-9a-f]/gi, '')
      .toLowerCase()
    if (randomPart.length < 8) continue
    const id = `${type}-${stamp}${randomPart}`.slice(0, 200)
    if (isResourceIdForType(id, type) && !isTaken(id)) return id
  }
  throw new RecordError('invalid_record', '无法生成唯一资源 ID')
}

function resolveNewId(explicitId, type, options, now) {
  if (explicitId !== undefined && explicitId !== null) {
    return assertResourceIdForType(explicitId, type)
  }
  return createResourceId(type, {
    now,
    randomUUID: options.randomUUID,
    existing: options.existing,
  })
}

export function createDocument(input = {}, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date()
  const iso = nowIso(now)
  const id = resolveNewId(input.id ?? options.id, DOCUMENT_KIND, options, now)
  const title = input.title === undefined ? '' : cleanTitle(input.title)
  const body = cleanBody(input.body)
  return {
    id,
    kind: DOCUMENT_KIND,
    title,
    body,
    categoryId: typeof input.categoryId === 'string' && input.categoryId ? input.categoryId : null,
    pinned: Boolean(input.pinned),
    createdAt: cleanIso(input.createdAt, iso),
    updatedAt: cleanIso(input.updatedAt, iso),
    deleted: Boolean(input.deleted),
    deletedAt: input.deleted ? cleanIso(input.deletedAt, iso) : null,
    ...(typeof input.conflictOf === 'string' && input.conflictOf
      ? { conflictOf: input.conflictOf }
      : {}),
  }
}

export function createCategory(input = {}, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date()
  const iso = nowIso(now)
  const id = resolveNewId(input.id ?? options.id, CATEGORY_KIND, options, now)
  const name = cleanCategoryName(input.name)
  if (!name) throw new RecordError('invalid_category_name', '分类名称不能为空')
  const order = cleanCategoryOrder(input.order)
  return {
    id,
    kind: CATEGORY_KIND,
    name,
    ...(order !== undefined ? { order } : {}),
    createdAt: cleanIso(input.createdAt, iso),
    updatedAt: cleanIso(input.updatedAt, iso),
    deleted: Boolean(input.deleted),
    deletedAt: input.deleted ? cleanIso(input.deletedAt, iso) : null,
    ...(typeof input.conflictOf === 'string' && input.conflictOf
      ? { conflictOf: input.conflictOf }
      : {}),
  }
}

/**
 * Normalize a record loaded from storage/backups.
 * Strictly rejects IDs whose prefix does not match `kind`, unless migrateLegacy is true
 * (used by normalizeLibrary/parseBackup for deterministic migration of legacy IDs).
 */
export function normalizeStoredRecord(raw, options = {}) {
  const migrateLegacy = Boolean(options.migrateLegacy)
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new RecordError('invalid_record', '记录必须是对象')
  }
  const rawId = assertRecordId(raw.id)
  const kind = raw.kind
  if (kind !== DOCUMENT_KIND && kind !== CATEGORY_KIND) {
    throw new RecordError('invalid_record', `记录 ${rawId} 的 kind 不合法`)
  }
  let id = rawId
  if (!isResourceIdForType(id, kind)) {
    if (!migrateLegacy) {
      throw new RecordError('invalid_record', `记录 ID ${rawId} 必须以 ${kind}- 开头（资源 ID 前缀约定见 README）`)
    }
    id = migrateLegacyResourceId(rawId, kind)
    assertResourceIdForType(id, kind)
  }
  const updatedAtRaw = raw.updatedAt
  if (typeof updatedAtRaw !== 'string' || !Number.isFinite(Date.parse(updatedAtRaw))) {
    throw new RecordError('invalid_record', `记录 ${id} 缺少合法的 updatedAt`)
  }
  const updatedAt = new Date(Date.parse(updatedAtRaw)).toISOString()
  const createdAt = cleanIso(raw.createdAt, updatedAt)
  const deleted = Boolean(raw.deleted)
  const deletedAt = deleted ? cleanIso(raw.deletedAt, updatedAt) : null
  let conflictOf
  if (typeof raw.conflictOf === 'string' && raw.conflictOf) {
    if (isResourceIdForType(raw.conflictOf, kind)) {
      conflictOf = raw.conflictOf
    } else if (migrateLegacy && isValidRecordId(raw.conflictOf)) {
      conflictOf = migrateLegacyResourceId(raw.conflictOf, kind)
    }
    // Otherwise drop malformed conflict metadata instead of discarding the whole record.
  }
  const base = { id, kind, createdAt, updatedAt, deleted, deletedAt }
  if (conflictOf) base.conflictOf = conflictOf
  if (kind === CATEGORY_KIND) {
    const name = cleanCategoryName(raw.name)
    if (!name) throw new RecordError('invalid_record', `分类 ${id} 缺少名称`)
    const order = cleanCategoryOrder(raw.order)
    return { ...base, name, ...(order !== undefined ? { order } : {}) }
  }
  let categoryId = typeof raw.categoryId === 'string' && raw.categoryId ? raw.categoryId : null
  if (categoryId && !isValidRecordId(categoryId)) categoryId = null
  if (categoryId && !isResourceIdForType(categoryId, CATEGORY_KIND)) {
    categoryId = migrateLegacy ? migrateLegacyResourceId(categoryId, CATEGORY_KIND) : null
  }
  return {
    ...base,
    title: cleanTitle(raw.title),
    body: cleanBody(raw.body),
    categoryId,
    pinned: Boolean(raw.pinned),
  }
}

function normalizeRecordList(rawList, { migrateLegacy = false, skipInvalid = false } = {}) {
  const normalized = []
  const oldToNew = new Map()
  let migrated = false
  for (const raw of rawList) {
    try {
      const record = normalizeStoredRecord(raw, { migrateLegacy })
      if (raw && typeof raw === 'object' && typeof raw.id === 'string') {
        if (raw.id !== record.id) {
          oldToNew.set(raw.id, record.id)
          migrated = true
        }
      }
      normalized.push(record)
    } catch (error) {
      if (skipInvalid) continue
      throw error
    }
  }
  // Last record wins when duplicate IDs are present.
  const byNewId = new Map()
  for (const record of normalized) byNewId.set(record.id, record)
  const records = {}
  for (const record of byNewId.values()) {
    const next = { ...record }
    if (next.kind === DOCUMENT_KIND && next.categoryId) {
      if (oldToNew.has(next.categoryId)) {
        next.categoryId = oldToNew.get(next.categoryId)
        migrated = true
      } else if (!isResourceIdForType(next.categoryId, CATEGORY_KIND)) {
        if (migrateLegacy && isValidRecordId(next.categoryId)) {
          next.categoryId = migrateLegacyResourceId(next.categoryId, CATEGORY_KIND)
          migrated = true
        } else if (!migrateLegacy) {
          next.categoryId = null
        }
      }
    }
    if (next.conflictOf) {
      if (oldToNew.has(next.conflictOf)) {
        next.conflictOf = oldToNew.get(next.conflictOf)
        migrated = true
      } else if (!isResourceIdForType(next.conflictOf, next.kind)) {
        if (migrateLegacy && isValidRecordId(next.conflictOf)) {
          next.conflictOf = migrateLegacyResourceId(next.conflictOf, next.kind)
          migrated = true
        } else if (!migrateLegacy) {
          delete next.conflictOf
        }
      }
    }
    records[next.id] = next
  }
  return { records, migrated, oldToNew }
}

/** Normalize the whole library value read from chrome.storage.local, migrating legacy IDs. */
export function normalizeLibraryWithMeta(value) {
  const library = emptyLibrary()
  if (!value || typeof value !== 'object' || !value.records || typeof value.records !== 'object') {
    return { library, migrated: false, oldToNew: new Map() }
  }
  const result = normalizeRecordList(Object.values(value.records), {
    migrateLegacy: true,
    skipInvalid: true,
  })
  library.records = result.records
  return { library, migrated: result.migrated, oldToNew: result.oldToNew }
}

/** Convenience wrapper returning only the normalized (migrated) library. */
export function normalizeLibrary(value) {
  return normalizeLibraryWithMeta(value).library
}

export function listDocuments(records, { includeDeleted = false } = {}) {
  return Object.values(records).filter(
    (record) => record.kind === DOCUMENT_KIND && (includeDeleted || !record.deleted),
  )
}

export function listCategories(records, { includeDeleted = false } = {}) {
  return Object.values(records).filter(
    (record) => record.kind === CATEGORY_KIND && (includeDeleted || !record.deleted),
  )
}

function equalValue(a, b) {
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * Apply a field patch to a document or category.
 * Only known fields are copied; `updatedAt` changes only when something differs.
 */
export function updateRecord(record, patch, now = new Date()) {
  if (!record || typeof record !== 'object') {
    throw new RecordError('invalid_record', '记录不存在')
  }
  const raw = patch && typeof patch === 'object' ? patch : {}
  const next = { ...record }
  if (record.kind === DOCUMENT_KIND) {
    if (raw.title !== undefined) next.title = cleanTitle(raw.title)
    if (raw.body !== undefined) next.body = cleanBody(raw.body)
    if (raw.categoryId !== undefined) {
      next.categoryId = typeof raw.categoryId === 'string' && raw.categoryId ? raw.categoryId : null
    }
    if (raw.pinned !== undefined) next.pinned = Boolean(raw.pinned)
  } else if (record.kind === CATEGORY_KIND) {
    if (raw.name !== undefined) {
      const name = cleanCategoryName(raw.name)
      if (!name) throw new RecordError('invalid_category_name', '分类名称不能为空')
      next.name = name
    }
    if (raw.order !== undefined) {
      const order = cleanCategoryOrder(raw.order)
      if (order !== undefined) next.order = order
    }
  }
  const fields = ['title', 'body', 'categoryId', 'pinned', 'name', 'order']
  const changed = fields.some((field) => field in next && !equalValue(next[field], record[field]))
  if (!changed) return record
  next.updatedAt = nowIso(now)
  return next
}

export function softDeleteRecord(record, now = new Date()) {
  if (record.deleted) return record
  const iso = nowIso(now)
  return { ...record, deleted: true, deletedAt: iso, updatedAt: iso }
}

export function restoreRecord(record, now = new Date()) {
  if (!record.deleted) return record
  return { ...record, deleted: false, deletedAt: null, updatedAt: nowIso(now) }
}

function compareRecords(a, b) {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1
  if (a.id !== b.id) return a.id < b.id ? -1 : 1
  return 0
}

export function exportBackup(records, options = {}) {
  const exportedAt = nowIso(options.now instanceof Date ? options.now : new Date())
  const list = Object.values(records)
    .map((record) => normalizeStoredRecord(record, { migrateLegacy: true }))
    .sort(compareRecords)
  return {
    app: APP_ID,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt,
    records: list,
  }
}

export function parseBackup(text) {
  let data
  try {
    data = JSON.parse(String(text))
  } catch {
    throw new BackupError('invalid_backup', '文件不是有效的 JSON')
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new BackupError('invalid_backup', '备份文件格式不正确')
  }
  if (data.app !== APP_ID) {
    throw new BackupError('invalid_backup', `不是 ${APP_ID} 的备份文件（缺少 app 标识）`)
  }
  if (data.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    throw new BackupError('invalid_backup', `不支持的备份版本：${String(data.schemaVersion)}`)
  }
  if (!Array.isArray(data.records)) {
    throw new BackupError('invalid_backup', '备份文件缺少 records 数组')
  }
  let normalized
  try {
    normalized = normalizeRecordList(data.records, { migrateLegacy: true })
  } catch (error) {
    throw new BackupError('invalid_backup', `备份中存在无效记录：${error.message}`)
  }
  return { exportedAt: typeof data.exportedAt === 'string' ? data.exportedAt : null, records: normalized.records }
}

/**
 * Merge imported records into the current library.
 * Same id: keep whichever side has the newer updatedAt (ties keep current).
 */
export function mergeImportedRecords(currentRecords, importedRecords) {
  const next = { ...currentRecords }
  const changedIds = []
  let added = 0
  let updated = 0
  let skipped = 0
  for (const record of Object.values(importedRecords)) {
    const existing = next[record.id]
    if (!existing) {
      next[record.id] = record
      changedIds.push(record.id)
      added += 1
    } else if (Date.parse(record.updatedAt) > Date.parse(existing.updatedAt)) {
      next[record.id] = record
      changedIds.push(record.id)
      updated += 1
    } else {
      skipped += 1
    }
  }
  return { records: next, changedIds, added, updated, skipped }
}
