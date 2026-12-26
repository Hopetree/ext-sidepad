// Pure data model for documents, categories, soft deletion and JSON backups.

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

export function createId(randomUUID = () => globalThis.crypto.randomUUID()) {
  return randomUUID()
}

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

/** Validate and normalize a DataRoost-compatible record ID (1-200 UTF-8 bytes, no '/'). */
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

export function createDocument(input = {}, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date()
  const iso = nowIso(now)
  const id = assertRecordId(input.id ?? options.id ?? createId(options.randomUUID))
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
  const id = assertRecordId(input.id ?? options.id ?? createId(options.randomUUID))
  const name = cleanCategoryName(input.name)
  if (!name) throw new RecordError('invalid_category_name', '分类名称不能为空')
  return {
    id,
    kind: CATEGORY_KIND,
    name,
    createdAt: cleanIso(input.createdAt, iso),
    updatedAt: cleanIso(input.updatedAt, iso),
    deleted: Boolean(input.deleted),
    deletedAt: input.deleted ? cleanIso(input.deletedAt, iso) : null,
    ...(typeof input.conflictOf === 'string' && input.conflictOf
      ? { conflictOf: input.conflictOf }
      : {}),
  }
}

/** Normalize a record loaded from storage/import; throws RecordError when invalid. */
export function normalizeStoredRecord(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new RecordError('invalid_record', '记录必须是对象')
  }
  const id = assertRecordId(raw.id)
  const kind = raw.kind
  if (kind !== DOCUMENT_KIND && kind !== CATEGORY_KIND) {
    throw new RecordError('invalid_record', `记录 ${id} 的 kind 不合法`)
  }
  const updatedAtRaw = raw.updatedAt
  if (typeof updatedAtRaw !== 'string' || !Number.isFinite(Date.parse(updatedAtRaw))) {
    throw new RecordError('invalid_record', `记录 ${id} 缺少合法的 updatedAt`)
  }
  const updatedAt = new Date(Date.parse(updatedAtRaw)).toISOString()
  const createdAt = cleanIso(raw.createdAt, updatedAt)
  const deleted = Boolean(raw.deleted)
  const deletedAt = deleted ? cleanIso(raw.deletedAt, updatedAt) : null
  const conflictOf =
    typeof raw.conflictOf === 'string' && isValidRecordId(raw.conflictOf)
      ? raw.conflictOf
      : undefined
  const base = { id, kind, createdAt, updatedAt, deleted, deletedAt }
  if (conflictOf) base.conflictOf = conflictOf
  if (kind === CATEGORY_KIND) {
    const name = cleanCategoryName(raw.name)
    if (!name) throw new RecordError('invalid_record', `分类 ${id} 缺少名称`)
    return { ...base, name }
  }
  return {
    ...base,
    title: cleanTitle(raw.title),
    body: cleanBody(raw.body),
    categoryId: typeof raw.categoryId === 'string' && raw.categoryId ? raw.categoryId : null,
    pinned: Boolean(raw.pinned),
  }
}

/** Normalize the whole library value read from chrome.storage.local. */
export function normalizeLibrary(value) {
  const library = emptyLibrary()
  if (!value || typeof value !== 'object' || !value.records || typeof value.records !== 'object') {
    return library
  }
  for (const raw of Object.values(value.records)) {
    try {
      const record = normalizeStoredRecord(raw)
      library.records[record.id] = record
    } catch {
      // Skip individual corrupted records rather than losing the whole library.
    }
  }
  return library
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
  }
  const fields = ['title', 'body', 'categoryId', 'pinned', 'name']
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
    .map((record) => normalizeStoredRecord(record))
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
  const records = {}
  for (const raw of data.records) {
    let record
    try {
      record = normalizeStoredRecord(raw)
    } catch (error) {
      throw new BackupError('invalid_backup', `备份中存在无效记录：${error.message}`)
    }
    records[record.id] = record // duplicate ids: last one wins
  }
  return { exportedAt: typeof data.exportedAt === 'string' ? data.exportedAt : null, records }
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
