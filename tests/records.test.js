import test from 'node:test'
import assert from 'node:assert/strict'

import {
  BackupError,
  RecordError,
  RESOURCE_ID_PREFIXES,
  createCategory,
  createDocument,
  createResourceId,
  defaultTitleFromText,
  emptyLibrary,
  exportBackup,
  formatLocalDateTime,
  isResourceIdForType,
  isValidRecordId,
  mergeImportedRecords,
  migrateLegacyResourceId,
  normalizeLibrary,
  normalizeLibraryWithMeta,
  normalizeStoredRecord,
  parseBackup,
  resourcePrefixForType,
  resourceTypeFromId,
  restoreRecord,
  softDeleteRecord,
  updateRecord,
} from '../lib/records.js'

const T0 = new Date('2026-01-02T03:04:05.000Z')
const T1 = new Date('2026-01-02T04:05:06.000Z')
const T2 = new Date('2026-01-03T00:00:00.000Z')
const LEGACY_UUID = '550e8400-e29b-41d4-a716-446655440000'

function doc(overrides = {}, now = T0) {
  return createDocument(
    { id: 'document-1', title: '标题', body: '正文', ...overrides },
    { now },
  )
}

function category(overrides = {}, now = T0) {
  return createCategory({ id: 'category-1', name: '工作', ...overrides }, { now })
}

test('resource ID convention maps each kind to a distinct lowercase prefix', () => {
  assert.deepEqual(RESOURCE_ID_PREFIXES, { document: 'document', category: 'category' })
  assert.equal(resourcePrefixForType('document'), 'document')
  assert.equal(resourcePrefixForType('category'), 'category')
  assert.equal(resourcePrefixForType('other'), '')
  // Type inference parses ONLY the part before the first "-".
  assert.equal(resourceTypeFromId('document-abc-def'), 'document')
  assert.equal(resourceTypeFromId('category-abc-def'), 'category')
  assert.equal(resourceTypeFromId('document-abc~conflict~x-y'), 'document')
  assert.equal(resourceTypeFromId('conflict-abc'), '')
  assert.equal(resourceTypeFromId('document'), '')
  assert.equal(resourceTypeFromId('-abc'), '')
  assert.equal(resourceTypeFromId('Document-abc'), '')
  assert.equal(resourceTypeFromId(null), '')
  assert.equal(isResourceIdForType('document-abc', 'document'), true)
  assert.equal(isResourceIdForType('document-abc', 'category'), false)
  assert.equal(isResourceIdForType('category-1', 'category'), true)
  assert.equal(isResourceIdForType('category-1', 'document'), false)
  assert.equal(isResourceIdForType('document-', 'document'), false)
  assert.equal(isResourceIdForType(LEGACY_UUID, 'document'), false)
  assert.equal(isResourceIdForType('document-a/b', 'document'), false)
  assert.equal(isResourceIdForType('document-abc', 'unknown'), false)
})

test('generated IDs are "<type>-<timestamp><random>" and unique per call', () => {
  const randomUUID = () => '01234567-89ab-cdef-0123-456789abcdef'
  const stamp = T0.getTime().toString(16)
  const document = createDocument({ title: 'a' }, { now: T0, randomUUID })
  assert.equal(document.id, `document-${stamp}0123456789abcdef0123456789abcdef`)
  assert.match(document.id, /^document-[0-9a-f]+$/)
  assert.equal(resourceTypeFromId(document.id), 'document')

  const category = createCategory({ name: '工作' }, { now: T0, randomUUID })
  assert.equal(category.id, `category-${stamp}0123456789abcdef0123456789abcdef`)
  assert.match(category.id, /^category-[0-9a-f]+$/)
  assert.equal(resourceTypeFromId(category.id), 'category')

  let counter = 0
  const nextUUID = () => `${String((counter += 1)).padStart(8, '0')}-0000-4000-8000-000000000000`
  const first = createResourceId('document', { now: T0, randomUUID: nextUUID })
  const second = createResourceId('document', { now: T0, randomUUID: nextUUID })
  assert.notEqual(first, second)
  assert.equal(isResourceIdForType(first, 'document'), true)
  assert.equal(isResourceIdForType(second, 'document'), true)
})

test('createResourceId respects existing IDs and rejects unknown types', () => {
  const fixedUUID = () => 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
  const first = createResourceId('document', { now: T0, randomUUID: fixedUUID })
  const existing = new Set([first])
  assert.throws(
    () => createResourceId('document', { now: T0, randomUUID: fixedUUID, existing }),
    (error) => error instanceof RecordError && error.code === 'invalid_record',
  )
  const second = createResourceId('document', {
    now: T0,
    randomUUID: () => 'bbbbbbbb-cccc-dddd-eeee-ffffffffffff',
    existing,
  })
  assert.notEqual(second, first)
  assert.equal(isResourceIdForType(second, 'document'), true)
  assert.throws(() => createResourceId('unknown'), (error) => error instanceof RecordError && error.code === 'invalid_record')
})

test('createDocument creates a normalized document record', () => {
  const record = doc({ title: '  我的标题  ', body: '# 正文', pinned: 1, categoryId: 'category-1' })
  assert.equal(record.id, 'document-1')
  assert.equal(record.kind, 'document')
  assert.equal(record.title, '我的标题')
  assert.equal(record.body, '# 正文')
  assert.equal(record.pinned, true)
  assert.equal(record.categoryId, 'category-1')
  assert.equal(record.createdAt, T0.toISOString())
  assert.equal(record.updatedAt, T0.toISOString())
  assert.equal(record.deleted, false)
  assert.equal(record.deletedAt, null)
  assert.equal('conflictOf' in record, false)
})

test('createDocument validates record id and trims long titles', () => {
  assert.throws(() => doc({ id: 'bad/id' }), (error) => error instanceof RecordError && error.code === 'invalid_record')
  assert.throws(() => doc({ id: 'document-bad/id' }), (error) => error.code === 'invalid_record')
  const long = doc({ title: 'a'.repeat(300) })
  assert.equal(long.title.length, 200)
})

test('explicit IDs must carry the matching type prefix; bare UUIDs and wrong types are rejected', () => {
  for (const id of [LEGACY_UUID, 'doc-1', '1', 'document', 'document-', 'category-abc']) {
    assert.throws(
      () => createDocument({ id }),
      (error) => error instanceof RecordError && error.code === 'invalid_record',
      `document id should be rejected: ${id}`,
    )
  }
  for (const id of [LEGACY_UUID, 'cat-1', 'category', 'category-', 'document-abc']) {
    assert.throws(
      () => createCategory({ id, name: '工作' }),
      (error) => error instanceof RecordError && error.code === 'invalid_record',
      `category id should be rejected: ${id}`,
    )
  }
  assert.equal(doc({ id: 'document-abc-def' }).id, 'document-abc-def')
  assert.equal(category({ id: 'category-abc-def' }).id, 'category-abc-def')
  assert.equal(doc({ id: 'document-abc~conflict~x-1' }).id, 'document-abc~conflict~x-1')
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

test('category order is validated, preserved and updated like other fields', () => {
  const ordered = category({ order: 3.9 })
  assert.equal(ordered.order, 3)
  assert.equal('order' in category(), false)
  assert.equal('order' in category({ order: -1 }), false)
  assert.equal('order' in category({ order: 'abc' }), false)
  assert.equal('order' in doc({ order: 5 }), false)

  const normalized = normalizeStoredRecord({
    id: 'category-1',
    kind: 'category',
    name: '工作',
    order: 2,
    updatedAt: T1.toISOString(),
  })
  assert.equal(normalized.order, 2)
  const invalid = normalizeStoredRecord({
    id: 'category-1',
    kind: 'category',
    name: '工作',
    order: -5,
    updatedAt: T1.toISOString(),
  })
  assert.equal('order' in invalid, false)

  const moved = updateRecord(normalized, { order: 0 }, T2)
  assert.equal(moved.order, 0)
  assert.equal(moved.updatedAt, T2.toISOString())
  assert.equal(updateRecord(moved, { order: 0 }, T2), moved)
  assert.equal(updateRecord(normalized, { name: '  新名称  ' }, T2).order, 2)

  const backup = exportBackup({ [ordered.id]: ordered }, { now: T2 })
  const parsed = parseBackup(JSON.stringify(backup))
  assert.equal(parsed.records[ordered.id].order, 3)
})

test('isValidRecordId enforces byte length, slash and control characters', () => {
  assert.equal(isValidRecordId('document-1'), true)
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

test('legacy unprefixed IDs migrate deterministically to prefixed IDs', () => {
  const migrated = normalizeStoredRecord(
    {
      id: LEGACY_UUID,
      kind: 'document',
      title: 't',
      body: 'b',
      categoryId: 'cat-1',
      conflictOf: 'orig-1',
      updatedAt: T1.toISOString(),
    },
    { migrateLegacy: true },
  )
  assert.equal(migrated.id, `document-${LEGACY_UUID}`)
  assert.equal(migrated.categoryId, 'category-cat-1')
  assert.equal(migrated.conflictOf, 'document-orig-1')
  assert.equal(resourceTypeFromId(migrated.id), 'document')
  assert.equal(migrateLegacyResourceId(LEGACY_UUID, 'document'), `document-${LEGACY_UUID}`)
  assert.equal(migrateLegacyResourceId(LEGACY_UUID, 'category'), `category-${LEGACY_UUID}`)
  assert.equal(migrateLegacyResourceId('document-abc', 'document'), 'document-abc')

  const longId = 'x'.repeat(200)
  const hashed = migrateLegacyResourceId(longId, 'document')
  assert.equal(hashed, migrateLegacyResourceId(longId, 'document'))
  assert.equal(isResourceIdForType(hashed, 'document'), true)
  assert.ok(hashed.length <= 200)
  assert.ok(hashed.startsWith('document-h'))

  assert.throws(
    () => normalizeStoredRecord({ id: LEGACY_UUID, kind: 'document', updatedAt: T1.toISOString() }),
    (error) => error instanceof RecordError && error.code === 'invalid_record',
  )
})

test('normalizeLibrary migrates legacy IDs, category links and conflictOf deterministically', () => {
  const meta = normalizeLibraryWithMeta({
    records: {
      [LEGACY_UUID]: {
        id: LEGACY_UUID,
        kind: 'document',
        title: '旧文档',
        body: '正文',
        categoryId: 'cat-1',
        updatedAt: T1.toISOString(),
      },
      'cat-1': { id: 'cat-1', kind: 'category', name: '工作', updatedAt: T1.toISOString() },
      'old-conflict': {
        id: 'old-conflict',
        kind: 'document',
        title: '冲突',
        body: '',
        conflictOf: LEGACY_UUID,
        updatedAt: T1.toISOString(),
      },
    },
  })
  const keys = Object.keys(meta.library.records).sort()
  assert.deepEqual(keys, [`category-cat-1`, `document-${LEGACY_UUID}`, 'document-old-conflict'].sort())
  assert.equal(meta.migrated, true)
  assert.equal(meta.oldToNew.get(LEGACY_UUID), `document-${LEGACY_UUID}`)
  assert.equal(meta.library.records[`document-${LEGACY_UUID}`].categoryId, 'category-cat-1')
  assert.equal(meta.library.records['document-old-conflict'].conflictOf, `document-${LEGACY_UUID}`)
  assert.equal(meta.library.records['category-cat-1'].name, '工作')

  // Re-normalizing the migrated library is a no-op (stable/reproducible IDs).
  const again = normalizeLibraryWithMeta(meta.library)
  assert.equal(again.migrated, false)
  assert.deepEqual(again.library, meta.library)
})

test('normalizeStoredRecord validates and strips unknown fields', () => {
  const raw = {
    id: 'document-1',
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
  assert.throws(() => normalizeStoredRecord({ ...raw, id: 'doc-1' }), (error) => error.code === 'invalid_record')
  assert.throws(() => normalizeStoredRecord({ ...raw, id: LEGACY_UUID }), (error) => error.code === 'invalid_record')
  assert.throws(() => normalizeStoredRecord({ ...raw, id: 'category-1' }), (error) => error.code === 'invalid_record')
  assert.throws(() => normalizeStoredRecord({ ...raw, kind: 'other' }), (error) => error.code === 'invalid_record')
  assert.throws(() => normalizeStoredRecord({ ...raw, updatedAt: 'not-a-date' }), (error) => error.code === 'invalid_record')
  assert.throws(() => normalizeStoredRecord({ id: 'category-1', kind: 'category', name: ' ', updatedAt: T1.toISOString() }), (error) => error.code === 'invalid_record')
})

test('normalizeStoredRecord preserves matching conflictOf and drops invalid ones', () => {
  const base = { id: 'document-1', kind: 'document', title: 't', body: 'b', updatedAt: T1.toISOString() }
  assert.equal(normalizeStoredRecord({ ...base, conflictOf: 'document-orig' }).conflictOf, 'document-orig')
  assert.equal('conflictOf' in normalizeStoredRecord({ ...base, conflictOf: 'orig-1' }), false)
  assert.equal('conflictOf' in normalizeStoredRecord({ ...base, conflictOf: 'category-orig' }), false)
  assert.equal('conflictOf' in normalizeStoredRecord({ ...base, conflictOf: 'bad/id' }), false)
  assert.equal(
    normalizeStoredRecord({ ...base, conflictOf: 'orig-1' }, { migrateLegacy: true }).conflictOf,
    'document-orig-1',
  )
})

test('normalizeLibrary returns an empty library and skips corrupted entries', () => {
  assert.deepEqual(normalizeLibrary(undefined), emptyLibrary())
  assert.deepEqual(normalizeLibrary({ records: null }), emptyLibrary())
  const library = normalizeLibrary({
    records: {
      good: { id: 'document-good', kind: 'document', title: 'ok', body: '', updatedAt: T0.toISOString() },
      bad: { id: 'bad/id', kind: 'document', updatedAt: T0.toISOString() },
    },
  })
  assert.deepEqual(Object.keys(library.records), ['document-good'])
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
    'document-1': softDeleteRecord(doc(), T1),
    'category-1': category(),
  }
  const backup = exportBackup(records, { now: T2 })
  assert.equal(backup.app, 'ext-sidepad')
  assert.equal(backup.schemaVersion, 1)
  assert.equal(backup.exportedAt, T2.toISOString())
  assert.equal(backup.records.length, 2)
  assert.ok(backup.records.some((record) => record.deleted === true))
  assert.ok(backup.records.every((record) => isResourceIdForType(record.id, record.kind)))

  const parsed = parseBackup(JSON.stringify(backup))
  assert.equal(parsed.exportedAt, T2.toISOString())
  assert.deepEqual(parsed.records['document-1'], backup.records.find((r) => r.id === 'document-1'))
  assert.deepEqual(parsed.records['category-1'], backup.records.find((r) => r.id === 'category-1'))
})

test('exportBackup and parseBackup migrate legacy unprefixed IDs to prefixed IDs', () => {
  const legacyBackup = exportBackup(
    {
      [LEGACY_UUID]: {
        id: LEGACY_UUID,
        kind: 'document',
        title: '旧',
        body: '',
        updatedAt: T1.toISOString(),
      },
    },
    { now: T2 },
  )
  assert.equal(legacyBackup.records.length, 1)
  assert.equal(legacyBackup.records[0].id, `document-${LEGACY_UUID}`)

  const parsed = parseBackup(JSON.stringify(legacyBackup))
  assert.deepEqual(Object.keys(parsed.records), [`document-${LEGACY_UUID}`])
  assert.equal(parsed.records[`document-${LEGACY_UUID}`].title, '旧')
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
  assert.equal(parsed.records['document-1'].title, '新')
})

test('mergeImportedRecords keeps the newer updatedAt and reports changed ids', () => {
  const current = {
    'document-1': doc({ title: '本地旧' }, T0),
    'document-2': doc({ id: 'document-2', title: '本地新' }, T2),
    'category-1': category(),
  }
  const imported = {
    'document-1': doc({ title: '导入新' }, T1),
    'document-2': doc({ id: 'document-2', title: '导入旧' }, T1),
    'document-3': doc({ id: 'document-3', title: '导入新增' }, T1),
    'document-4': doc({ id: 'document-4', title: '同时间' }, T0),
  }
  const merged = mergeImportedRecords(current, imported)
  assert.equal(merged.added, 2) // document-3, document-4
  assert.equal(merged.updated, 1) // document-1
  assert.equal(merged.skipped, 1) // document-2 older
  assert.deepEqual(merged.changedIds.sort(), ['document-1', 'document-3', 'document-4'])
  assert.equal(merged.records['document-1'].title, '导入新')
  assert.equal(merged.records['document-2'].title, '本地新')
  assert.equal(merged.records['document-3'].title, '导入新增')
  // Equal timestamps keep the existing record.
  const tie = mergeImportedRecords(
    { 'document-tie': doc({ id: 'document-tie', title: 'existing' }, T0) },
    { 'document-tie': doc({ id: 'document-tie', title: 'incoming' }, T0) },
  )
  assert.equal(tie.skipped, 1)
  assert.equal(tie.records['document-tie'].title, 'existing')
})
