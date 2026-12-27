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
  'category-work': { id: 'category-work', kind: 'category', name: '工作', deleted: false },
  'category-life': { id: 'category-life', kind: 'category', name: '生活', deleted: false },
  'category-gone': { id: 'category-gone', kind: 'category', name: '已删除', deleted: true },
  'document-a': {
    id: 'document-a', kind: 'document', title: '周报', body: '本周完成 Apple 项目', categoryId: 'category-work',
    pinned: false, deleted: false, updatedAt: '2026-01-01T10:00:00.000Z',
  },
  'document-b': {
    id: 'document-b', kind: 'document', title: '购物清单', body: '牛奶 面包', categoryId: 'category-life',
    pinned: true, deleted: false, updatedAt: '2026-01-01T09:00:00.000Z',
  },
  'document-c': {
    id: 'document-c', kind: 'document', title: '临时想法', body: '研究 apple pie 做法', categoryId: null,
    pinned: false, deleted: false, updatedAt: '2026-01-02T08:00:00.000Z',
  },
  'document-orphan': {
    id: 'document-orphan', kind: 'document', title: '孤儿文档', body: '分类已删除', categoryId: 'category-gone',
    pinned: false, deleted: false, updatedAt: '2026-01-02T09:00:00.000Z',
  },
  'document-trash-1': {
    id: 'document-trash-1', kind: 'document', title: '回收一', body: '', categoryId: null,
    pinned: true, deleted: true, updatedAt: '2026-01-03T00:00:00.000Z', deletedAt: '2026-01-03T00:00:00.000Z',
  },
  'document-trash-2': {
    id: 'document-trash-2', kind: 'document', title: '回收二', body: '', categoryId: null,
    pinned: false, deleted: true, updatedAt: '2026-01-04T00:00:00.000Z', deletedAt: '2026-01-04T00:00:00.000Z',
  },
}

test('visibleCategories excludes deleted categories and sorts by name', () => {
  const list = visibleCategories(records)
  assert.deepEqual(list.map((category) => category.name), ['工作', '生活']) // zh-CN collation
  const map = categoryNameMap(records)
  assert.equal(map.get('category-work'), '工作')
  assert.equal(map.has('category-gone'), false)
})

test('visibleCategories follows explicit order and keeps unordered categories last', () => {
  const ordered = {
    'category-a': { id: 'category-a', kind: 'category', name: '乙', order: 2, deleted: false },
    'category-b': { id: 'category-b', kind: 'category', name: '甲', order: 0, deleted: false },
    'category-c': { id: 'category-c', kind: 'category', name: '丙', order: 1, deleted: false },
    'category-gone': { id: 'category-gone', kind: 'category', name: '已删除', order: -1, deleted: true },
  }
  assert.deepEqual(visibleCategories(ordered).map((category) => category.id), [
    'category-b',
    'category-c',
    'category-a',
  ])
  const mixed = {
    ...ordered,
    'category-d': { id: 'category-d', kind: 'category', name: 'Beta', deleted: false },
    'category-e': { id: 'category-e', kind: 'category', name: 'Alpha', deleted: false },
  }
  assert.deepEqual(visibleCategories(mixed).map((category) => category.id), [
    'category-b',
    'category-c',
    'category-a',
    'category-e',
    'category-d',
  ])
  const tied = {
    'category-x': { id: 'category-x', kind: 'category', name: 'B', order: 0, deleted: false },
    'category-y': { id: 'category-y', kind: 'category', name: 'A', order: 0, deleted: false },
  }
  assert.deepEqual(visibleCategories(tied).map((category) => category.id), ['category-y', 'category-x'])
})

test('activeCategoryId treats missing/deleted categories as uncategorized', () => {
  const map = categoryNameMap(records)
  assert.equal(activeCategoryId(records['document-a'], map), 'category-work')
  assert.equal(activeCategoryId(records['document-c'], map), null)
  assert.equal(activeCategoryId(records['document-orphan'], map), null)
})

test('filterDocuments sorts pinned first, then updatedAt descending', () => {
  const list = filterDocuments(records)
  assert.deepEqual(list.map((record) => record.id), ['document-b', 'document-orphan', 'document-c', 'document-a'])
})

test('filterDocuments filters by category and treats orphans as uncategorized', () => {
  assert.deepEqual(
    filterDocuments(records, { categoryFilter: 'category-work' }).map((record) => record.id),
    ['document-a'],
  )
  assert.deepEqual(
    filterDocuments(records, { categoryFilter: 'uncategorized' }).map((record) => record.id),
    ['document-orphan', 'document-c'],
  )
  // A deleted/missing category id yields no matches (UI resets the filter).
  assert.deepEqual(filterDocuments(records, { categoryFilter: 'category-gone' }), [])
})

test('filterDocuments searches title, body and category name case-insensitively', () => {
  const ids = (search) => filterDocuments(records, { search }).map((record) => record.id)
  assert.deepEqual(ids('APPLE'), ['document-c', 'document-a'])
  assert.deepEqual(ids('周报'), ['document-a'])
  assert.deepEqual(ids('生活'), ['document-b'])
  assert.deepEqual(ids('apple 项目'), ['document-a']) // ANDed terms
  assert.deepEqual(ids('apple 不存在'), [])
  assert.deepEqual(ids('   ').length, 4)
})

test('filterDocuments combines category filter and search', () => {
  assert.deepEqual(
    filterDocuments(records, { categoryFilter: 'uncategorized', search: 'APPLE' }).map((r) => r.id),
    ['document-c'],
  )
  assert.deepEqual(
    filterDocuments(records, { categoryFilter: 'category-work', search: 'apple' }).map((r) => r.id),
    ['document-a'],
  )
})

test('trashedDocuments returns deleted docs sorted by deletedAt descending', () => {
  assert.deepEqual(
    trashedDocuments(records).map((record) => record.id),
    ['document-trash-2', 'document-trash-1'],
  )
  const fallback = trashedDocuments({
    'document-x': { id: 'document-x', kind: 'document', deleted: true, updatedAt: '2026-05-01T00:00:00.000Z' },
  })
  assert.equal(fallback[0].id, 'document-x')
})

test('countDocumentsByCategory counts alive docs only', () => {
  const counts = countDocumentsByCategory(records)
  assert.equal(counts.all, 4)
  assert.equal(counts['category-work'], 1)
  assert.equal(counts['category-life'], 1)
  assert.equal(counts.uncategorized, 2)
  assert.equal(counts['document-trash-1'], undefined)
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
