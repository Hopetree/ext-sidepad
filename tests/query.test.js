import test from 'node:test'
import assert from 'node:assert/strict'

import {
  activeCategoryId,
  categoryNameMap,
  countDocumentsByCategory,
  filterDocuments,
  formatDisplayTime,
  snippet,
  trashedDocuments,
  visibleCategories,
} from '../lib/query.js'

const records = {
  'cat-work': { id: 'cat-work', kind: 'category', name: '工作', deleted: false },
  'cat-life': { id: 'cat-life', kind: 'category', name: '生活', deleted: false },
  'cat-gone': { id: 'cat-gone', kind: 'category', name: '已删除', deleted: true },
  'doc-a': {
    id: 'doc-a', kind: 'document', title: '周报', body: '本周完成 Apple 项目', categoryId: 'cat-work',
    pinned: false, deleted: false, updatedAt: '2026-01-01T10:00:00.000Z',
  },
  'doc-b': {
    id: 'doc-b', kind: 'document', title: '购物清单', body: '牛奶 面包', categoryId: 'cat-life',
    pinned: true, deleted: false, updatedAt: '2026-01-01T09:00:00.000Z',
  },
  'doc-c': {
    id: 'doc-c', kind: 'document', title: '临时想法', body: '研究 apple pie 做法', categoryId: null,
    pinned: false, deleted: false, updatedAt: '2026-01-02T08:00:00.000Z',
  },
  'doc-orphan': {
    id: 'doc-orphan', kind: 'document', title: '孤儿文档', body: '分类已删除', categoryId: 'cat-gone',
    pinned: false, deleted: false, updatedAt: '2026-01-02T09:00:00.000Z',
  },
  'doc-trash-1': {
    id: 'doc-trash-1', kind: 'document', title: '回收一', body: '', categoryId: null,
    pinned: true, deleted: true, updatedAt: '2026-01-03T00:00:00.000Z', deletedAt: '2026-01-03T00:00:00.000Z',
  },
  'doc-trash-2': {
    id: 'doc-trash-2', kind: 'document', title: '回收二', body: '', categoryId: null,
    pinned: false, deleted: true, updatedAt: '2026-01-04T00:00:00.000Z', deletedAt: '2026-01-04T00:00:00.000Z',
  },
}

test('visibleCategories excludes deleted categories and sorts by name', () => {
  const list = visibleCategories(records)
  assert.deepEqual(list.map((category) => category.name), ['工作', '生活']) // zh-CN collation
  const map = categoryNameMap(records)
  assert.equal(map.get('cat-work'), '工作')
  assert.equal(map.has('cat-gone'), false)
})

test('activeCategoryId treats missing/deleted categories as uncategorized', () => {
  const map = categoryNameMap(records)
  assert.equal(activeCategoryId(records['doc-a'], map), 'cat-work')
  assert.equal(activeCategoryId(records['doc-c'], map), null)
  assert.equal(activeCategoryId(records['doc-orphan'], map), null)
})

test('filterDocuments sorts pinned first, then updatedAt descending', () => {
  const list = filterDocuments(records)
  assert.deepEqual(list.map((record) => record.id), ['doc-b', 'doc-orphan', 'doc-c', 'doc-a'])
})

test('filterDocuments filters by category and treats orphans as uncategorized', () => {
  assert.deepEqual(
    filterDocuments(records, { categoryFilter: 'cat-work' }).map((record) => record.id),
    ['doc-a'],
  )
  assert.deepEqual(
    filterDocuments(records, { categoryFilter: 'uncategorized' }).map((record) => record.id),
    ['doc-orphan', 'doc-c'],
  )
  // A deleted/missing category id yields no matches (UI resets the filter).
  assert.deepEqual(filterDocuments(records, { categoryFilter: 'cat-gone' }), [])
})

test('filterDocuments searches title, body and category name case-insensitively', () => {
  const ids = (search) => filterDocuments(records, { search }).map((record) => record.id)
  assert.deepEqual(ids('APPLE'), ['doc-c', 'doc-a'])
  assert.deepEqual(ids('周报'), ['doc-a'])
  assert.deepEqual(ids('生活'), ['doc-b'])
  assert.deepEqual(ids('apple 项目'), ['doc-a']) // ANDed terms
  assert.deepEqual(ids('apple 不存在'), [])
  assert.deepEqual(ids('   ').length, 4)
})

test('filterDocuments combines category filter and search', () => {
  assert.deepEqual(
    filterDocuments(records, { categoryFilter: 'uncategorized', search: 'APPLE' }).map((r) => r.id),
    ['doc-c'],
  )
  assert.deepEqual(
    filterDocuments(records, { categoryFilter: 'cat-work', search: 'apple' }).map((r) => r.id),
    ['doc-a'],
  )
})

test('trashedDocuments returns deleted docs sorted by deletedAt descending', () => {
  assert.deepEqual(
    trashedDocuments(records).map((record) => record.id),
    ['doc-trash-2', 'doc-trash-1'],
  )
  const fallback = trashedDocuments({
    x: { id: 'x', kind: 'document', deleted: true, updatedAt: '2026-05-01T00:00:00.000Z' },
  })
  assert.equal(fallback[0].id, 'x')
})

test('countDocumentsByCategory counts alive docs only', () => {
  const counts = countDocumentsByCategory(records)
  assert.equal(counts.all, 4)
  assert.equal(counts['cat-work'], 1)
  assert.equal(counts['cat-life'], 1)
  assert.equal(counts.uncategorized, 2)
  assert.equal(counts['doc-trash-1'], undefined)
})

test('snippet collapses whitespace and truncates', () => {
  assert.equal(snippet('  a\n\n b\tc  '), 'a b c')
  assert.equal(snippet('a'.repeat(120), 10), `${'a'.repeat(9)}…`)
  assert.equal(snippet(''), '')
  assert.equal(snippet(null), '')
})

test('formatDisplayTime handles invalid input', () => {
  assert.equal(formatDisplayTime('not-a-date'), '')
  assert.equal(formatDisplayTime(null), '')
  assert.match(formatDisplayTime('2025-03-04T05:06:07.000Z'), /^\d{2}-\d{2} \d{2}:\d{2}$|^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
})
