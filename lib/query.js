// Pure list/filter/search/sort helpers used by the side panel.

import { DOCUMENT_KIND } from './constants.js'

export function visibleCategories(records) {
  return Object.values(records)
    .filter((record) => record.kind === 'category' && !record.deleted)
    .sort((a, b) => {
      const aOrdered = typeof a.order === 'number' && Number.isFinite(a.order)
      const bOrdered = typeof b.order === 'number' && Number.isFinite(b.order)
      if (aOrdered && bOrdered && a.order !== b.order) return a.order - b.order
      if (aOrdered !== bOrdered) return aOrdered ? -1 : 1
      return a.name.localeCompare(b.name, 'zh-CN') || a.id.localeCompare(b.id)
    })
}

export function categoryNameMap(records) {
  const map = new Map()
  for (const record of Object.values(records)) {
    if (record.kind === 'category' && !record.deleted) map.set(record.id, record.name)
  }
  return map
}

export function activeCategoryId(record, categoryMap) {
  return record.categoryId && categoryMap.has(record.categoryId) ? record.categoryId : null
}

/**
 * Alive documents matching a category filter and search query.
 * categoryFilter: 'all' | 'uncategorized' | <categoryId>
 * Search is case-insensitive and matches title, body and current category name;
 * whitespace-separated terms are ANDed.
 */
export function filterDocuments(records, { categoryFilter = 'all', search = '' } = {}) {
  const categoryMap = categoryNameMap(records)
  const terms = String(search ?? '')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
  const list = []
  for (const record of Object.values(records)) {
    if (record.kind !== DOCUMENT_KIND || record.deleted) continue
    const categoryId = activeCategoryId(record, categoryMap)
    if (categoryFilter === 'uncategorized') {
      if (categoryId) continue
    } else if (categoryFilter !== 'all') {
      if (categoryId !== categoryFilter) continue
    }
    if (terms.length > 0) {
      const categoryName = categoryId ? categoryMap.get(categoryId) : ''
      const haystack = `${record.title}\n${record.body}\n${categoryName}`.toLowerCase()
      if (!terms.every((term) => haystack.includes(term))) continue
    }
    list.push(record)
  }
  list.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
    if (a.updatedAt !== b.updatedAt) return a.updatedAt < b.updatedAt ? 1 : -1
    return a.id.localeCompare(b.id)
  })
  return list
}

export function trashedDocuments(records) {
  return Object.values(records)
    .filter((record) => record.kind === DOCUMENT_KIND && record.deleted)
    .sort((a, b) => {
      const aTime = a.deletedAt || a.updatedAt
      const bTime = b.deletedAt || b.updatedAt
      if (aTime !== bTime) return aTime < bTime ? 1 : -1
      return a.id.localeCompare(b.id)
    })
}

export function countDocumentsByCategory(records) {
  const categoryMap = categoryNameMap(records)
  const counts = { all: 0, uncategorized: 0 }
  for (const record of Object.values(records)) {
    if (record.kind !== DOCUMENT_KIND || record.deleted) continue
    counts.all += 1
    const categoryId = activeCategoryId(record, categoryMap)
    if (!categoryId) {
      counts.uncategorized += 1
    } else {
      counts[categoryId] = (counts[categoryId] || 0) + 1
    }
  }
  return counts
}

export function snippet(text, maxLength = 90) {
  const compact = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  if (compact.length <= maxLength) return compact
  return `${compact.slice(0, maxLength - 1)}…`
}

export function formatDisplayTime(iso) {
  const time = Date.parse(iso)
  if (!Number.isFinite(time)) return ''
  const date = new Date(time)
  const now = new Date()
  const sameYear = date.getFullYear() === now.getFullYear()
  const pad = (n) => String(n).padStart(2, '0')
  const base = `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
  return sameYear ? base : `${date.getFullYear()}-${base}`
}
