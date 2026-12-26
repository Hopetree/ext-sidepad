import test from 'node:test'
import assert from 'node:assert/strict'

import {
  BackupError,
  RecordError,
  createCategory,
  createDocument,
  createId,
  defaultTitleFromText,
  emptyLibrary,
  exportBackup,
  formatLocalDateTime,
  isValidRecordId,
  mergeImportedRecords,
  normalizeLibrary,
  normalizeStoredRecord,
  parseBackup,
  restoreRecord,
  softDeleteRecord,
  updateRecord,
} from '../lib/records.js'

const T0 = new Date('2026-01-02T03:04:05.000Z')
const T1 = new Date('2026-01-02T04:05:06.000Z')
const T2 = new Date('2026-01-03T00:00:00.000Z')

function doc(overrides = {}, now = T0) {
  return createDocument(
    { id: 'doc-1', title: '标题', body: '正文', ...overrides },
    { now },
  )
}

function category(overrides = {}, now = T0) {
  return createCategory({ id: 'cat-1', name: '工作', ...overrides }, { now })
}

test('createId uses injected randomUUID', () => {
  assert.equal(createId(() => 'fixed-id'), 'fixed-id')
  assert.match(createId(), /^[0-9a-f-]{36}$/)
})

test('createDocument creates a normalized document record', () => {
  const record = doc({ title: '  我的标题  ', body: '# 正文', pinned: 1, categoryId: 'cat-1' })
  assert.equal(record.id, 'doc-1')
  assert.equal(record.kind, 'document')
  assert.equal(record.title, '我的标题')
  assert.equal(record.body, '# 正文')
  assert.equal(record.pinned, true)
  assert.equal(record.categoryId, 'cat-1')
  assert.equal(record.createdAt, T0.toISOString())
  assert.equal(record.updatedAt, T0.toISOString())
  assert.equal(record.deleted, false)
  assert.equal(record.deletedAt, null)
  assert.equal('conflictOf' in record, false)
})

test('createDocument validates record id and trims long titles', () => {
  assert.throws(() => doc({ id: 'bad/id' }), (error) => error instanceof RecordError && error.code === 'invalid_record')
  const long = doc({ title: 'a'.repeat(300) })
  assert.equal(long.title.length, 200)
})

test('defaultTitleFromText picks the first non-empty line or timestamp', () => {
  assert.equal(defaultTitleFromText('\n\n  第一行标题  \n第二行'), '第一行标题')
  assert.equal(defaultTitleFromText(`\n${'x'.repeat(100)}`).length, 80)
  assert.equal(
    defaultTitleFromText('   \n\n', '文档', new Date(2026, 0, 2, 3, 4, 5)),
    '文档 2026-01-02 03:04',
  )
  assert.equal(formatLocalDateTime(new Date(2026, 10, 9, 8, 7)), '2026-11-09 08:07')
})

test('createCategory cleans names and rejects empty names', () => {
  const record = category({ name: '  工作   事项  ' })
  assert.equal(record.kind, 'category')
  assert.equal(record.name, '工作 事项')
  assert.equal(record.deleted, false)
  assert.throws(
    () => category({ name: '   ' }),
    (error) => error instanceof RecordError && error.code === 'invalid_category_name',
  )
  const long = category({ name: '类'.repeat(60) })
  assert.equal(long.name.length, 40)
})

test('isValidRecordId enforces byte length, slash and control characters', () => {
  assert.equal(isValidRecordId('doc-1'), true)
  assert.equal(isValidRecordId('a'.repeat(200)), true)
  assert.equal(isValidRecordId('a'.repeat(201)), false)
  assert.equal(isValidRecordId('中文'), true) // 6 UTF-8 bytes
  assert.equal(isValidRecordId('中'.repeat(67)), false) // 201 UTF-8 bytes
  assert.equal(isValidRecordId('a/b'), false)
  assert.equal(isValidRecordId('a\nb'), false)
  assert.equal(isValidRecordId('a\u0085b'), false)
  assert.equal(isValidRecordId(''), false)
  assert.equal(isValidRecordId(null), false)
})

test('normalizeStoredRecord validates and strips unknown fields', () => {
  const raw = {
    id: 'doc-1',
    kind: 'document',
    title: ' 标题 ',
    body: '正文',
    categoryId: '',
    pinned: 1,
    createdAt: T0.toISOString(),
    updatedAt: T1.toISOString(),
    deleted: true,
    unknown: 'ignored',
  }
  const record = normalizeStoredRecord(raw)
  assert.equal(record.title, '标题')
  assert.equal(record.categoryId, null)
  assert.equal(record.pinned, true)
  assert.equal(record.deleted, true)
  assert.equal(record.deletedAt, T1.toISOString())
  assert.equal('unknown' in record, false)

  assert.throws(() => normalizeStoredRecord({ ...raw, id: 'x/y' }), (error) => error.code === 'invalid_record')
  assert.throws(() => normalizeStoredRecord({ ...raw, kind: 'other' }), (error) => error.code === 'invalid_record')
  assert.throws(() => normalizeStoredRecord({ ...raw, updatedAt: 'not-a-date' }), (error) => error.code === 'invalid_record')
  assert.throws(() => normalizeStoredRecord({ id: 'cat', kind: 'category', name: ' ', updatedAt: T1.toISOString() }), (error) => error.code === 'invalid_record')
})

test('normalizeStoredRecord preserves conflictOf and drops invalid ones', () => {
  const base = { id: 'doc-1', kind: 'document', title: 't', body: 'b', updatedAt: T1.toISOString() }
  assert.equal(normalizeStoredRecord({ ...base, conflictOf: 'orig-1' }).conflictOf, 'orig-1')
  assert.equal('conflictOf' in normalizeStoredRecord({ ...base, conflictOf: 'bad/id' }), false)
})

test('normalizeLibrary returns an empty library and skips corrupted entries', () => {
  assert.deepEqual(normalizeLibrary(undefined), emptyLibrary())
  assert.deepEqual(normalizeLibrary({ records: null }), emptyLibrary())
  const library = normalizeLibrary({
    records: {
      good: { id: 'good', kind: 'document', title: 'ok', body: '', updatedAt: T0.toISOString() },
      bad: { id: 'bad/id', kind: 'document', updatedAt: T0.toISOString() },
    },
  })
  assert.deepEqual(Object.keys(library.records), ['good'])
})

test('updateRecord changes fields and bumps updatedAt only on real changes', () => {
  const original = doc()
  const changed = updateRecord(original, { title: '新标题', body: '新正文', pinned: true }, T1)
  assert.equal(changed.title, '新标题')
  assert.equal(changed.body, '新正文')
  assert.equal(changed.pinned, true)
  assert.equal(changed.updatedAt, T1.toISOString())
  assert.equal(original.title, '标题')

  const same = updateRecord(changed, { title: '新标题', body: '新正文' }, T2)
  assert.equal(same, changed)
  assert.equal(same.updatedAt, T1.toISOString())

  const cleared = updateRecord(changed, { categoryId: null }, T2)
  assert.equal(cleared.categoryId, null)
  const ignored = updateRecord(changed, { unknown: 'x' }, T2)
  assert.equal(ignored, changed)
})

test('updateRecord handles category rename and rejects blank names', () => {
  const cat = category()
  const renamed = updateRecord(cat, { name: ' 生活 ', title: 'ignored' }, T1)
  assert.equal(renamed.name, '生活')
  assert.equal(renamed.updatedAt, T1.toISOString())
  assert.equal('title' in renamed, false)
  assert.throws(() => updateRecord(cat, { name: '  ' }, T1), (error) => error.code === 'invalid_category_name')
  assert.throws(() => updateRecord(null, {}, T1), (error) => error.code === 'invalid_record')
})

test('softDeleteRecord and restoreRecord are reversible and idempotent', () => {
  const original = doc()
  const deleted = softDeleteRecord(original, T1)
  assert.equal(deleted.deleted, true)
  assert.equal(deleted.deletedAt, T1.toISOString())
  assert.equal(deleted.updatedAt, T1.toISOString())
  assert.equal(softDeleteRecord(deleted, T2), deleted)

  const restored = restoreRecord(deleted, T2)
  assert.equal(restored.deleted, false)
  assert.equal(restored.deletedAt, null)
  assert.equal(restored.updatedAt, T2.toISOString())
  assert.equal(restored.title, original.title)
  assert.equal(restored.body, original.body)
  assert.equal(restoreRecord(original, T2), original)
})

test('exportBackup and parseBackup round-trip all records including deleted ones', () => {
  const records = {
    'doc-1': softDeleteRecord(doc(), T1),
    'cat-1': category(),
  }
  const backup = exportBackup(records, { now: T2 })
  assert.equal(backup.app, 'ext-sidepad')
  assert.equal(backup.schemaVersion, 1)
  assert.equal(backup.exportedAt, T2.toISOString())
  assert.equal(backup.records.length, 2)
  assert.ok(backup.records.some((record) => record.deleted === true))

  const parsed = parseBackup(JSON.stringify(backup))
  assert.equal(parsed.exportedAt, T2.toISOString())
  assert.deepEqual(parsed.records['doc-1'], backup.records.find((r) => r.id === 'doc-1'))
  assert.deepEqual(parsed.records['cat-1'], backup.records.find((r) => r.id === 'cat-1'))
})

test('parseBackup rejects malformed, foreign and invalid backups', () => {
  assert.throws(() => parseBackup('not json'), (error) => error instanceof BackupError && error.code === 'invalid_backup')
  assert.throws(() => parseBackup('[]'), (error) => error.code === 'invalid_backup')
  assert.throws(() => parseBackup(JSON.stringify({ app: 'other', schemaVersion: 1, records: [] })), (error) => error.code === 'invalid_backup')
  assert.throws(() => parseBackup(JSON.stringify({ app: 'ext-sidepad', schemaVersion: 2, records: [] })), (error) => error.code === 'invalid_backup')
  assert.throws(() => parseBackup(JSON.stringify({ app: 'ext-sidepad', schemaVersion: 1 })), (error) => error.code === 'invalid_backup')
  assert.throws(
    () => parseBackup(JSON.stringify({ app: 'ext-sidepad', schemaVersion: 1, records: [{ id: 'bad/id' }] })),
    (error) => error.code === 'invalid_backup',
  )
})

test('parseBackup keeps the last record when ids repeat and ignores extra keys', () => {
  const older = doc({ title: '旧' })
  const newer = doc({ title: '新' }, T1)
  const parsed = parseBackup(
    JSON.stringify({
      app: 'ext-sidepad',
      schemaVersion: 1,
      exportedAt: T2.toISOString(),
      extra: true,
      records: [older, newer],
    }),
  )
  assert.equal(Object.keys(parsed.records).length, 1)
  assert.equal(parsed.records['doc-1'].title, '新')
})

test('mergeImportedRecords keeps the newer updatedAt and reports changed ids', () => {
  const current = {
    'doc-1': doc({ title: '本地旧' }, T0),
    'doc-2': doc({ id: 'doc-2', title: '本地新' }, T2),
    'cat-1': category(),
  }
  const imported = {
    'doc-1': doc({ title: '导入新' }, T1),
    'doc-2': doc({ id: 'doc-2', title: '导入旧' }, T1),
    'doc-3': doc({ id: 'doc-3', title: '导入新增' }, T1),
    'doc-4': doc({ id: 'doc-4', title: '同时间' }, T0),
  }
  const merged = mergeImportedRecords(current, imported)
  assert.equal(merged.added, 2) // doc-3, doc-4
  assert.equal(merged.updated, 1) // doc-1
  assert.equal(merged.skipped, 1) // doc-2 older
  assert.deepEqual(merged.changedIds.sort(), ['doc-1', 'doc-3', 'doc-4'])
  assert.equal(merged.records['doc-1'].title, '导入新')
  assert.equal(merged.records['doc-2'].title, '本地新')
  assert.equal(merged.records['doc-3'].title, '导入新增')
  // Equal timestamps keep the existing record.
  const tie = mergeImportedRecords({ a: doc({ id: 'a', title: 'existing' }, T0) }, { a: doc({ id: 'a', title: 'incoming' }, T0) })
  assert.equal(tie.skipped, 1)
  assert.equal(tie.records.a.title, 'existing')
})
