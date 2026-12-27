// ext-sidepad side panel UI (vanilla ES module, no framework).
// All persistence and sync operations are delegated to the background service worker.

import {
  CATEGORY_NAME_MAX_LENGTH,
  CONFIG_KEY,
  EDITOR_PREFS_KEY,
  LIBRARY_KEY,
  MESSAGE,
  STATUS_KEY,
  TITLE_MAX_LENGTH,
} from '../lib/constants.js'
import { TAB_INDENT, indentText, outdentText, splitEditorLines } from '../lib/editor.js'
import { normalizeLibrary } from '../lib/records.js'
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
import { renderMarkdown } from './markdown.js'
import { createDropdown } from './dropdown.js'
import { copyText } from './clipboard.js'

// Autosave debounce: only persist after 2 seconds without further edits.
const SAVE_DEBOUNCE_MS = 2000
const AUTOSAVE_HINT = `${SAVE_DEBOUNCE_MS / 1000} 秒后自动保存`

const els = {
  app: document.getElementById('app'),
  main: document.getElementById('main'),
  syncPill: document.getElementById('sync-pill'),
  syncPillText: document.getElementById('sync-pill-text'),
  openOptions: document.getElementById('open-options'),
  searchInput: document.getElementById('search-input'),
  searchClear: document.getElementById('search-clear'),
  newDocBtn: document.getElementById('new-doc-btn'),
  categoryBar: document.getElementById('category-bar'),
  categoryManageBtn: document.getElementById('category-manage-btn'),
  noticeArea: document.getElementById('notice-area'),
  toast: document.getElementById('toast'),
  categoryDialog: document.getElementById('category-dialog'),
  categoryClose: document.getElementById('category-dialog-close'),
  categoryCreateForm: document.getElementById('category-create-form'),
  categoryCreateInput: document.getElementById('category-create-input'),
  categoryList: document.getElementById('category-list'),
  categoryDialogMessage: document.getElementById('category-dialog-message'),
  confirmDialog: document.getElementById('confirm-dialog'),
  confirmTitle: document.getElementById('confirm-title'),
  confirmMessage: document.getElementById('confirm-message'),
  confirmOk: document.getElementById('confirm-ok'),
  confirmCancel: document.getElementById('confirm-cancel'),
}

const state = {
  library: { schemaVersion: 1, records: {} },
  config: null,
  status: null,
  view: 'list', // 'list' | 'editor' | 'trash'
  editorMode: 'edit', // 'edit' | 'preview'
  editorWrap: true, // soft-wrap preference, persisted in chrome.storage.local
  lineNumbers: true, // show line numbers in edit mode only, persisted in chrome.storage.local
  currentDocId: null,
  categoryFilter: 'all', // 'all' | 'uncategorized' | categoryId
  search: '',
  editorSyncedUpdatedAt: null,
  pendingPatch: {},
  inFlightPatch: {},
  saveTimer: null,
  saveChain: Promise.resolve(),
  saving: false,
  toastTimer: null,
  categoryDialogOpen: false,
}

// Editor DOM references (valid while view === 'editor').
let editorEls = {}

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

// ---------------------------------------------------------------------------
// DOM helpers

function h(tag, props = {}, ...children) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined || value === null || value === false) continue
    if (key === 'class') node.className = value
    else if (key === 'text') node.textContent = value
    else if (key === 'dataset') Object.assign(node.dataset, value)
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value)
    } else if (key === 'value') node.value = value
    else if (['checked', 'disabled', 'hidden', 'selected', 'tabIndex', 'spellcheck', 'maxLength'].includes(key)) {
      node[key] = value
    } else {
      node.setAttribute(key, value === true ? '' : String(value))
    }
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue
    node.append(child instanceof Node ? child : document.createTextNode(String(child)))
  }
  return node
}

const SVG_NS = 'http://www.w3.org/2000/svg'

function svgIcon(paths, { filled = false, strokeWidth = 1.9, className = '' } = {}) {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('fill', filled ? 'currentColor' : 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', String(strokeWidth))
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  if (className) svg.setAttribute('class', className)
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, 'path')
    path.setAttribute('d', d)
    svg.appendChild(path)
  }
  return svg
}

const ICON_PATHS = {
  star: ['M12 3.4l2.68 5.43 5.99.87-4.34 4.23 1.03 5.97L12 17.08 6.64 19.9l1.03-5.97L3.33 9.7l5.99-.87z'],
  arrowLeft: ['M19 12H5', 'M11 18l-6-6 6-6'],
  close: ['M6 6l12 12', 'M18 6L6 18'],
  copy: ['M9 9h10v10H9z', 'M5 15V5h10'],
  trash: ['M4 7h16', 'M9 7V4h6v3', 'M7 7l1 13h8l1-13', 'M10 11v6', 'M14 11v6'],
  restore: ['M4 12a8 8 0 1 0 2.3-5.6', 'M4 4v4h4'],
  grip: ['M9 6h.01', 'M15 6h.01', 'M9 12h.01', 'M15 12h.01', 'M9 18h.01', 'M15 18h.01'],
}

function starIcon(filled) {
  return svgIcon(ICON_PATHS.star, { filled, strokeWidth: filled ? 1.4 : 1.8 })
}

function emptyStateIcon() {
  return svgIcon(['M6 3h9l4 4v14H6z', 'M15 3v4h4', 'M9 12h7', 'M9 16h5'])
}

function showToast(message, tone = 'info') {
  clearTimeout(state.toastTimer)
  els.toast.textContent = message
  els.toast.classList.toggle('is-error', tone === 'error')
  els.toast.hidden = false
  state.toastTimer = setTimeout(() => {
    els.toast.hidden = true
  }, 2800)
}

async function openOptions() {
  try {
    await chrome.runtime.openOptionsPage()
  } catch {
    try {
      await chrome.tabs.create({ url: chrome.runtime.getURL('options.html') })
    } catch {
      showToast('无法打开设置页', 'error')
    }
  }
}

function confirmAction({ title, message, confirmText = '确认', cancelText = '取消', danger = true }) {
  return new Promise((resolve) => {
    const dialog = els.confirmDialog
    els.confirmTitle.textContent = title || '请确认'
    els.confirmMessage.textContent = message || ''
    els.confirmOk.textContent = confirmText
    els.confirmCancel.textContent = cancelText
    els.confirmOk.className = danger ? 'danger-btn' : 'primary-btn'
    let settled = false
    const cleanup = (value) => {
      if (settled) return
      settled = true
      els.confirmOk.removeEventListener('click', onOk)
      els.confirmCancel.removeEventListener('click', onCancel)
      dialog.removeEventListener('cancel', onCancel)
      dialog.removeEventListener('close', onClose)
      if (dialog.open) dialog.close()
      resolve(value)
    }
    const onOk = () => cleanup(true)
    const onCancel = (event) => {
      if (event && event.type === 'cancel') event.preventDefault()
      cleanup(false)
    }
    const onClose = () => cleanup(false)
    els.confirmOk.addEventListener('click', onOk)
    els.confirmCancel.addEventListener('click', onCancel)
    dialog.addEventListener('cancel', onCancel)
    dialog.addEventListener('close', onClose)
    dialog.showModal()
  })
}

// ---------------------------------------------------------------------------
// Local state helpers

function upsertLocalRecord(record) {
  state.library = {
    schemaVersion: state.library.schemaVersion || 1,
    records: { ...state.library.records, [record.id]: record },
  }
}

async function reloadLibraryFromStorage() {
  const stored = await chrome.storage.local.get(LIBRARY_KEY)
  state.library = normalizeLibrary(stored[LIBRARY_KEY])
}

function editorValue(field, fallback) {
  if (state.pendingPatch[field] !== undefined) return state.pendingPatch[field]
  if (state.inFlightPatch[field] !== undefined) return state.inFlightPatch[field]
  return fallback
}

function currentRecord() {
  return state.currentDocId ? state.library.records[state.currentDocId] || null : null
}

function currentBodyText() {
  const record = currentRecord()
  return editorValue('body', record ? record.body : '')
}

// ---------------------------------------------------------------------------
// Rendering: sync status, notices, category bar, main views

const SYNC_LABELS = {
  unconfigured: '本地',
  idle: '待同步',
  pending: '待同步',
  syncing: '同步中',
  synced: '已同步',
  offline: '离线',
  needs_init: '待初始化',
  needs_reauth: '需重配 Token',
  permission_denied: '缺权限',
  error: '同步异常',
  synced_with_errors: '部分失败',
}

function renderSyncUI() {
  const config = state.config
  const status = state.status
  let key = 'unconfigured'
  if (config && config.hasToken && status) {
    key = status.state || 'idle'
    if (!SYNC_LABELS[key]) key = 'error'
    if (key === 'synced' && status.localChangesPending) key = 'pending'
  }
  const label = SYNC_LABELS[key] || '本地'
  els.syncPill.dataset.state = key
  els.syncPillText.textContent = label
  els.syncPill.title =
    key === 'pending'
      ? 'DataRoost 同步状态：待同步（有本地修改等待定时或手动同步；点击打开设置）'
      : `DataRoost 同步状态：${label}（点击打开设置）`
}

function bannerButton(label, onClick, { primary = false } = {}) {
  return h(
    'button',
    {
      type: 'button',
      class: `banner-btn${primary ? ' is-primary' : ''}`,
      onclick: async (event) => {
        const button = event.currentTarget
        button.disabled = true
        try {
          await onClick()
        } catch (error) {
          showToast(error.message || '操作失败', 'error')
        } finally {
          button.disabled = false
        }
      },
    },
    label,
  )
}

function makeBanner({ level = 'warning', title, text, actions = [], onDismiss = null }) {
  const children = [
    h(
      'div',
      { class: 'banner-body' },
      h('div', { class: 'banner-title', text: title }),
      text ? h('div', { class: 'banner-text', text }) : null,
      actions.length
        ? h(
            'div',
            { class: 'banner-actions' },
            actions.map((action) =>
              bannerButton(action.label, action.onClick, { primary: Boolean(action.primary) }),
            ),
          )
        : null,
    ),
  ]
  if (onDismiss) {
    children.push(
      h(
        'button',
        {
          type: 'button',
          class: 'banner-close',
          'aria-label': '关闭提示',
          title: '关闭',
          onclick: async () => {
            try {
              await onDismiss()
            } catch (error) {
              showToast(error.message || '操作失败', 'error')
            }
          },
        },
        svgIcon(ICON_PATHS.close, { strokeWidth: 2.2 }),
      ),
    )
  }
  return h('div', { class: `banner is-${level}` }, children)
}

function renderNotices() {
  els.noticeArea.replaceChildren()
  const config = state.config
  const status = state.status
  if (!config || !config.hasToken || !status) return
  const lastError = status.lastError || null
  const banners = []

  if (status.needsInit || status.state === 'needs_init') {
    banners.push(
      makeBanner({
        level: 'warning',
        title: 'DataRoost 待初始化',
        text: '本地与服务器都有数据。请到设置页选择「合并」（保留两侧数据）或「以服务器为准」（会丢弃本地数据）。',
        actions: [{ label: '去设置选择', primary: true, onClick: openOptions }],
      }),
    )
  } else if (status.needsReauth || status.state === 'needs_reauth') {
    banners.push(
      makeBanner({
        level: 'danger',
        title: '需要重新配置 DataRoost Token',
        text:
          (lastError && (lastError.hint || lastError.message)) ||
          'Token 无效、已过期、被吊销或已轮换，请在设置页重新填写 Token 并保存。',
        actions: [{ label: '去设置重新配置', primary: true, onClick: openOptions }],
      }),
    )
  } else if (status.state === 'permission_denied') {
    banners.push(
      makeBanner({
        level: 'danger',
        title: 'DataRoost 地址缺少访问权限',
        text: (lastError && (lastError.hint || lastError.message)) || '请检查 host_permissions 配置。',
        actions: [{ label: '查看设置', primary: true, onClick: openOptions }],
      }),
    )
  } else if (status.state === 'offline') {
    banners.push(
      makeBanner({
        level: 'warning',
        title: 'DataRoost 暂不可用',
        text: '本地编辑、预览和复制不受影响，修改会保持待同步；恢复连接后将在下一次定时同步、手动同步或启动时补齐。',
        actions: [
          {
            label: '重试同步',
            primary: true,
            onClick: async () => {
              const snapshot = await send({ type: MESSAGE.DATAROOST_SYNC_NOW })
              applySnapshot(snapshot)
              showToast(snapshot.status && snapshot.status.state === 'synced' ? '同步成功' : '已重新尝试同步')
            },
          },
          { label: '去设置', onClick: openOptions },
        ],
      }),
    )
  } else if (status.state === 'synced_with_errors' || (Number(status.failedCount) || 0) > 0) {
    banners.push(
      makeBanner({
        level: 'warning',
        title: '有记录同步失败',
        text: `${(lastError && lastError.message) || `有 ${status.failedCount} 条记录同步失败`}。可在设置页查看并重试失败项，本地数据不受影响。`,
        actions: [{ label: '去设置处理', primary: true, onClick: openOptions }],
      }),
    )
  } else if (status.state === 'error') {
    banners.push(
      makeBanner({
        level: 'danger',
        title: 'DataRoost 同步失败',
        text: [lastError && lastError.message, lastError && lastError.hint].filter(Boolean).join(' '),
        actions: [{ label: '去设置查看', primary: true, onClick: openOptions }],
      }),
    )
  }

  const conflicts = Array.isArray(status.conflicts) ? status.conflicts : []
  if (conflicts.length > 0) {
    banners.push(
      makeBanner({
        level: 'info',
        title: '已生成冲突副本',
        text: `检测到 ${conflicts.length} 条同步冲突：原记录已采用服务器版本，本地修改已保存为带「冲突副本」标记的新文档。`,
        actions: [{ label: '查看列表', onClick: () => setView('list') }],
        onDismiss: async () => {
          const snapshot = await send({ type: MESSAGE.DATAROOST_CLEAR_CONFLICTS })
          applySnapshot(snapshot)
        },
      }),
    )
  }

  els.noticeArea.replaceChildren(...banners)
}

function makeCategoryChip(label, filterKey, count, title) {
  return h(
    'button',
    {
      type: 'button',
      class: `cat-chip${state.categoryFilter === filterKey ? ' is-active' : ''}`,
      title: title || label,
      'aria-pressed': state.categoryFilter === filterKey ? 'true' : 'false',
      onclick: () => {
        state.categoryFilter = filterKey
        renderCategoryBar()
        if (state.view !== 'list') {
          setView('list')
        } else {
          renderMain()
        }
      },
    },
    h('span', { class: 'cat-chip-label', text: label }),
    count === null || count === undefined
      ? null
      : h('span', { class: 'cat-count', text: String(count) }),
  )
}

function renderCategoryBar() {
  const records = state.library.records
  const categories = visibleCategories(records)
  const counts = countDocumentsByCategory(records)
  if (
    state.categoryFilter !== 'all' &&
    state.categoryFilter !== 'uncategorized' &&
    !categories.some((category) => category.id === state.categoryFilter)
  ) {
    state.categoryFilter = 'all'
  }
  const chipCount = (value) => (value > 0 ? value : null)
  const children = [
    makeCategoryChip('全部', 'all', counts.all, '全部文档'),
    makeCategoryChip('未分类', 'uncategorized', chipCount(counts.uncategorized || 0), '未分类文档'),
  ]
  for (const category of categories) {
    children.push(
      makeCategoryChip(category.name, category.id, chipCount(counts[category.id] || 0), `分类：${category.name}`),
    )
  }
  els.categoryBar.replaceChildren(...children)
}

function emptyState({ title, description, actionLabel, onAction }) {
  return h(
    'div',
    { class: 'empty-state' },
    h('div', { class: 'empty-state-icon' }, emptyStateIcon()),
    h('h2', { text: title }),
    h('p', { text: description }),
    actionLabel
      ? h('button', { type: 'button', class: 'primary-btn', onclick: onAction }, actionLabel)
      : null,
  )
}

function renderMain() {
  els.app.dataset.view = state.view
  if (editorEls.lineNumbersResizeObserver) editorEls.lineNumbersResizeObserver.disconnect()
  els.main.replaceChildren()
  editorEls = {}
  if (state.view === 'list') renderListView()
  else if (state.view === 'trash') renderTrashView()
  else if (state.view === 'editor') renderEditorView()
}

function renderListView() {
  const records = state.library.records
  const docs = filterDocuments(records, { categoryFilter: state.categoryFilter, search: state.search })
  const counts = countDocumentsByCategory(records)
  const trash = trashedDocuments(records)
  const filtering = state.categoryFilter !== 'all' || state.search.trim() !== ''

  const header = h(
    'div',
    { class: 'list-header' },
    h('span', {
      text: filtering ? `显示 ${docs.length} / 共 ${counts.all} 篇` : `共 ${docs.length} 篇`,
    }),
    h(
      'button',
      {
        type: 'button',
        class: 'link-btn',
        onclick: () => setView('trash'),
      },
      `回收站 (${trash.length})`,
    ),
  )

  if (docs.length === 0) {
    if (filtering) {
      els.main.append(
        header,
        emptyState({
          title: '没有匹配的文档',
          description: '试试修改搜索词，或切换到其他分类。',
          actionLabel: '清除筛选',
          onAction: clearFilters,
        }),
      )
    } else {
      els.main.append(
        header,
        emptyState({
          title: '还没有文档',
          description: '点击「新建」开始记录，或在网页中选中文字后右键选择「将所选文本存入 SidePad」。',
          actionLabel: '新建第一篇文档',
          onAction: () => void createDocument(),
        }),
      )
    }
    return
  }

  const list = h('div', { class: 'doc-list' })
  const categoryMap = categoryNameMap(records)
  for (const record of docs) {
    list.appendChild(buildDocCard(record, categoryMap))
  }
  els.main.append(header, list)
}

function buildDocCard(record, categoryMap) {
  const categoryName = activeCategoryId(record, categoryMap)
    ? categoryMap.get(record.categoryId)
    : null
  const bodySnippet = snippet(record.body, 96)
  const card = h(
    'article',
    {
      class: `doc-card${record.pinned ? ' is-pinned' : ''}`,
      tabIndex: 0,
      role: 'button',
      'aria-label': `打开文档：${record.title || '未命名文档'}`,
      dataset: { id: record.id },
      onclick: (event) => {
        if (event.target.closest('.pin-btn')) return
        openDoc(record.id)
      },
      onkeydown: (event) => {
        if (event.target !== card) return
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          openDoc(record.id)
        }
      },
    },
    h(
      'div',
      { class: 'doc-card-top' },
      h('h2', {
        class: `doc-title${record.title ? '' : ' is-untitled'}`,
        text: record.title || '未命名文档',
      }),
      h(
        'button',
        {
          type: 'button',
          class: `pin-btn${record.pinned ? ' is-pinned' : ''}`,
          title: record.pinned ? '取消置顶' : '置顶',
          'aria-label': record.pinned ? '取消置顶' : '置顶',
          'aria-pressed': record.pinned ? 'true' : 'false',
          onclick: (event) => {
            event.stopPropagation()
            void togglePinFromList(record)
          },
        },
        starIcon(record.pinned),
      ),
    ),
    h('p', {
      class: `doc-snippet${bodySnippet ? '' : ' is-empty'}`,
      text: bodySnippet || '（空文档）',
    }),
    h(
      'div',
      { class: 'doc-meta' },
      categoryName
        ? h('span', { class: 'chip is-category', text: categoryName, title: `分类：${categoryName}` })
        : h('span', { class: 'chip', text: '未分类' }),
      record.conflictOf
        ? h('span', {
            class: 'chip is-conflict',
            text: '冲突副本',
            title: `由记录 ${record.conflictOf} 的同步冲突生成`,
          })
        : null,
      h('time', { datetime: record.updatedAt, text: formatDisplayTime(record.updatedAt) }),
    ),
  )
  return card
}

function renderTrashView() {
  const records = state.library.records
  const trash = trashedDocuments(records)
  const categoryMap = categoryNameMap(records)
  const header = h(
    'div',
    { class: 'list-header' },
    h(
      'button',
      {
        type: 'button',
        class: 'link-btn link-with-icon',
        onclick: () => setView('list'),
      },
      svgIcon(ICON_PATHS.arrowLeft),
      h('span', { text: '返回文档列表' }),
    ),
    trash.length
      ? h(
          'button',
          {
            type: 'button',
            class: 'link-btn link-with-icon',
            onclick: () => void emptyTrash(),
          },
          svgIcon(ICON_PATHS.trash),
          h('span', { text: `清空回收站 (${trash.length})` }),
        )
      : null,
  )
  if (trash.length === 0) {
    els.main.append(
      header,
      emptyState({
        title: '回收站是空的',
        description: '删除的文档会先进入这里，可随时恢复或彻底删除。',
      }),
    )
    return
  }
  const list = h('div', { class: 'doc-list' })
  for (const record of trash) {
    const categoryName = activeCategoryId(record, categoryMap)
      ? categoryMap.get(record.categoryId)
      : null
    list.appendChild(
      h(
        'div',
        { class: 'trash-item' },
        h('p', { class: 'trash-item-title', text: record.title || '未命名文档' }),
        h('div', {
          class: 'trash-item-meta',
          text: `删除于 ${formatDisplayTime(record.deletedAt || record.updatedAt)} · ${categoryName || '未分类'}`,
        }),
        h(
          'div',
          { class: 'trash-item-actions' },
          h(
            'button',
            {
              type: 'button',
              class: 'ghost-btn',
              onclick: async (event) => {
                event.currentTarget.disabled = true
                try {
                  const res = await send({ type: MESSAGE.LIBRARY_RESTORE, id: record.id })
                  upsertLocalRecord(res.record)
                  renderMain()
                  renderCategoryBar()
                  showToast('已恢复文档')
                } catch (error) {
                  showToast(`恢复失败：${error.message}`, 'error')
                  event.currentTarget.disabled = false
                }
              },
            },
            svgIcon(ICON_PATHS.restore),
            h('span', { text: '恢复' }),
          ),
          h(
            'button',
            {
              type: 'button',
              class: 'danger-ghost-btn',
              onclick: () => void purgeDocument(record),
            },
            svgIcon(ICON_PATHS.trash),
            h('span', { text: '彻底删除' }),
          ),
        ),
      ),
    )
  }
  els.main.append(header, list)
}

function renderEditorView() {
  const record = currentRecord()
  if (!record || record.deleted) {
    state.view = 'list'
    state.currentDocId = null
    state.pendingPatch = {}
    state.inFlightPatch = {}
    renderMain()
    return
  }
  state.editorSyncedUpdatedAt = record.updatedAt
  const records = state.library.records
  const categories = visibleCategories(records)
  const categoryMap = categoryNameMap(records)
  const currentCategory = editorValue('categoryId', record.categoryId)
  const categoryValue = currentCategory && categoryMap.has(currentCategory) ? currentCategory : ''
  const pinned = Boolean(editorValue('pinned', record.pinned))
  const titleValue = editorValue('title', record.title)
  const bodyValue = editorValue('body', record.body)

  const titleInput = h('input', {
    id: 'doc-title',
    class: 'title-input',
    type: 'text',
    maxLength: TITLE_MAX_LENGTH,
    placeholder: '未命名文档',
    'aria-label': '文档标题',
    autocomplete: 'off',
    spellcheck: false,
    value: titleValue,
  })
  titleInput.addEventListener('input', () => {
    queuePatch({ title: titleInput.value })
  })

  const bodyInput = h('textarea', {
    id: 'doc-body',
    class: `body-editor${state.editorWrap ? '' : ' is-nowrap'}`,
    placeholder: '在这里写 Markdown…',
    'aria-label': 'Markdown 正文',
    spellcheck: false,
    wrap: state.editorWrap ? 'soft' : 'off',
    value: bodyValue,
  })
  bodyInput.addEventListener('input', () => {
    queuePatch({ body: bodyInput.value })
  })
  bodyInput.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab' || event.ctrlKey || event.metaKey || event.altKey) return
    event.preventDefault()
    const { selectionStart, selectionEnd, value } = bodyInput
    if (!event.shiftKey && !value.slice(selectionStart, selectionEnd).includes('\n')) {
      // Native insertText keeps the undo stack and fires an input event.
      try {
        if (document.execCommand('insertText', false, TAB_INDENT)) return
      } catch {
        // Fall through to the pure helper below.
      }
    }
    const nextIndent = event.shiftKey
      ? outdentText(value, selectionStart, selectionEnd, TAB_INDENT)
      : indentText(value, selectionStart, selectionEnd, TAB_INDENT)
    if (nextIndent.value !== value) {
      bodyInput.value = nextIndent.value
      bodyInput.dispatchEvent(new Event('input', { bubbles: true }))
    }
    bodyInput.setSelectionRange(nextIndent.selectionStart, nextIndent.selectionEnd)
  })

  const categoryPairs = [['', '未分类'], ...categories.map((category) => [category.id, category.name])]
  const categoryOptionSignature = categoryPairs.map(([value, label]) => `${value}\u0000${label}`).join('\u0001')
  const categoryDropdown = createDropdown({
    id: 'doc-category-dropdown',
    className: 'category-dropdown',
    compact: true,
    ariaLabel: '所属分类',
    options: categoryPairs.map(([value, label]) => ({ value, label })),
    value: categoryValue,
    onChange: (value) => {
      queuePatch({ categoryId: value || null })
      void flushSave()
    },
  })

  const pinButton = h(
    'button',
    {
      type: 'button',
      class: `editor-action-btn${pinned ? ' is-pinned' : ''}`,
      title: pinned ? '取消置顶' : '置顶',
      'aria-pressed': pinned ? 'true' : 'false',
      onclick: () => {
        const latest = currentRecord()
        const current = Boolean(editorValue('pinned', latest ? latest.pinned : record.pinned))
        const next = !current
        queuePatch({ pinned: next })
        updateEditorPinButton(next)
        void flushSave()
      },
    },
    starIcon(pinned),
    h('span', { class: 'editor-action-label', text: pinned ? '已置顶' : '置顶' }),
  )

  const categoryPicker = h(
    'div',
    { class: 'category-picker' },
    h('span', { class: 'category-picker-label', text: '分类' }),
    categoryDropdown.element,
  )
  const saveStatus = h('span', {
    id: 'save-status',
    class: 'save-status',
    text: Object.keys(state.pendingPatch).length > 0 ? '编辑中…' : '已保存',
    'aria-live': 'polite',
  })
  const wrapToggle = h('input', {
    id: 'editor-wrap-toggle',
    type: 'checkbox',
    checked: state.editorWrap,
  })
  wrapToggle.addEventListener('change', () => {
    state.editorWrap = wrapToggle.checked
    applyEditorWrap(bodyInput)
    persistEditorPrefs()
  })
  const wrapLabel = h(
    'label',
    { class: 'wrap-toggle', title: '编辑时自动换行（默认开启；关闭后长行横向滚动）' },
    wrapToggle,
    h('span', { text: '自动换行' }),
  )
  const lineNumbersToggle = h('input', {
    id: 'editor-line-numbers-toggle',
    type: 'checkbox',
    checked: state.lineNumbers,
  })
  lineNumbersToggle.addEventListener('change', () => {
    state.lineNumbers = lineNumbersToggle.checked
    persistEditorPrefs()
    applyEditorLineNumbers()
  })
  const lineNumbersLabel = h(
    'label',
    {
      class: 'wrap-toggle line-numbers-toggle',
      title: '编辑时显示行号（默认开启；仅在编辑状态显示，预览模式不显示）',
    },
    lineNumbersToggle,
    h('span', { text: '显示行号' }),
  )
  const editorMeta = h(
    'div',
    { class: 'editor-meta' },
    categoryPicker,
    h('div', { class: 'editor-meta-right' }, saveStatus),
  )

  const editTab = h(
    'button',
    {
      type: 'button',
      role: 'tab',
      class: state.editorMode === 'edit' ? 'is-active' : '',
      'aria-selected': state.editorMode === 'edit' ? 'true' : 'false',
      onclick: () => switchEditorMode('edit'),
    },
    '编辑',
  )
  const previewTab = h(
    'button',
    {
      type: 'button',
      role: 'tab',
      class: state.editorMode === 'preview' ? 'is-active' : '',
      'aria-selected': state.editorMode === 'preview' ? 'true' : 'false',
      onclick: () => switchEditorMode('preview'),
    },
    '预览',
  )
  const copyFullButton = h(
    'button',
    {
      type: 'button',
      class: 'ghost-btn copy-full-btn',
      title: '复制 Markdown 原文全文',
      onclick: () => void copyFullText(copyFullButton),
    },
    svgIcon(ICON_PATHS.copy, { strokeWidth: 1.9 }),
    h('span', { class: 'btn-label', text: '复制' }),
  )

  const editorBody = h('div', { class: 'editor-body' })
  let previewEl = null
  let lineNumbersEl = null
  let lineNumbersInner = null
  let lineNumbersMirror = null
  if (state.editorMode === 'edit') {
    lineNumbersEl = h(
      'div',
      {
        id: 'editor-line-numbers',
        class: 'line-numbers',
        'aria-hidden': 'true',
      },
      (lineNumbersInner = h('div', { id: 'editor-line-numbers-inner', class: 'line-numbers-inner' })),
    )
    lineNumbersEl.hidden = !state.lineNumbers
    lineNumbersMirror = h('div', {
      id: 'editor-line-numbers-mirror',
      class: 'line-number-mirror',
      'aria-hidden': 'true',
    })
    const inputShell = h(
      'div',
      { id: 'editor-input-shell', class: 'editor-input-shell' },
      lineNumbersEl,
      bodyInput,
      lineNumbersMirror,
    )
    bodyInput.addEventListener('scroll', () => syncEditorLineNumberScroll(bodyInput, lineNumbersInner))
    bodyInput.addEventListener('input', () => updateEditorLineNumbers())
    editorBody.appendChild(inputShell)
  } else {
    previewEl = h('div', {
      class: 'markdown-preview',
      tabIndex: 0,
      'aria-label': 'Markdown 预览',
    })
    editorBody.appendChild(previewEl)
  }

  const footerTime = h('span', {
    text: `更新于 ${formatDisplayTime(record.updatedAt)}`,
  })
  const footerLeft = h('span', {
    text: record.conflictOf
      ? `冲突副本 · Markdown · ${AUTOSAVE_HINT}`
      : `Markdown · ${AUTOSAVE_HINT}`,
  })
  const editorFooter = h('div', { class: 'editor-footer' }, footerLeft, footerTime)

  const editor = h(
    'div',
    { class: 'editor' },
    h(
      'div',
      { class: 'editor-bar' },
      h(
        'button',
        {
          type: 'button',
          class: 'ghost-btn back-btn',
          onclick: () => void goBackToList(),
        },
        svgIcon(ICON_PATHS.arrowLeft),
        h('span', { text: '返回' }),
      ),
      h(
        'div',
        { class: 'editor-actions' },
        pinButton,
        h(
          'button',
          {
            type: 'button',
            class: 'editor-action-btn is-danger',
            onclick: () => void deleteCurrentDocument(),
          },
          svgIcon(ICON_PATHS.trash),
          h('span', { text: '移到回收站' }),
        ),
      ),
    ),
    titleInput,
    editorMeta,
    h(
      'div',
      { class: 'mode-row' },
      h('div', { class: 'segmented', role: 'tablist' }, editTab, previewTab),
      h('div', { class: 'mode-actions' }, wrapLabel, lineNumbersLabel, copyFullButton),
    ),
    editorBody,
    editorFooter,
  )
  els.main.appendChild(editor)

  editorEls = {
    titleInput,
    // Keep the textarea reference even in preview mode so the wrap checkbox can update it.
    bodyInput,
    previewEl,
    lineNumbersEl,
    lineNumbersInner,
    lineNumbersMirror,
    categoryDropdown,
    categoryOptionSignature,
    wrapToggle,
    lineNumbersToggle,
    pinButton,
    saveStatus,
    footerTime,
    footerLeft,
    copyFullButton,
    editTab,
    previewTab,
  }
  if (previewEl) previewEl.appendChild(renderMarkdown(currentBodyText()))
  if (state.editorMode === 'edit') {
    updateEditorLineNumbers()
    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(() => {
        if (state.view === 'editor' && state.editorMode === 'edit') updateEditorLineNumbers()
      })
      observer.observe(bodyInput)
      editorEls.lineNumbersResizeObserver = observer
    }
  }
}

function updateEditorPinButton(pinned) {
  if (!editorEls.pinButton) return
  editorEls.pinButton.classList.toggle('is-pinned', pinned)
  editorEls.pinButton.replaceChildren(
    starIcon(pinned),
    h('span', { class: 'editor-action-label', text: pinned ? '已置顶' : '置顶' }),
  )
  editorEls.pinButton.title = pinned ? '取消置顶' : '置顶'
  editorEls.pinButton.setAttribute('aria-pressed', pinned ? 'true' : 'false')
}

function setSaveStatus(text, isError = false) {
  if (!editorEls.saveStatus) return
  if (editorEls.saveStatus.textContent !== text) editorEls.saveStatus.textContent = text
  editorEls.saveStatus.classList.toggle('is-error', isError)
}

function persistEditorPrefs() {
  return chrome.storage.local
    .set({
      [EDITOR_PREFS_KEY]: {
        wrap: state.editorWrap,
        lineNumbers: state.lineNumbers,
      },
    })
    .catch(() => undefined)
}

function applyEditorWrap(textarea) {
  if (!textarea) return
  textarea.classList.toggle('is-nowrap', !state.editorWrap)
  textarea.setAttribute('wrap', state.editorWrap ? 'soft' : 'off')
  updateEditorLineNumbers()
}

function syncEditorLineNumberScroll(textarea, inner) {
  if (!textarea || !inner) return
  inner.style.transform = `translateY(${-textarea.scrollTop}px)`
}

function applyEditorLineNumbers() {
  const gutter = editorEls.lineNumbersEl
  if (!gutter || state.editorMode !== 'edit') return
  gutter.hidden = !state.lineNumbers
  if (state.lineNumbers) updateEditorLineNumbers()
}

function updateEditorLineNumbers() {
  const textarea = editorEls.bodyInput
  const gutter = editorEls.lineNumbersEl
  const inner = editorEls.lineNumbersInner
  const mirror = editorEls.lineNumbersMirror
  if (!textarea || !gutter || !inner || !mirror || gutter.hidden) return
  const lines = splitEditorLines(textarea.value)
  const cs = getComputedStyle(textarea)
  const lineHeight = parseFloat(cs.lineHeight) || 20.8

  while (inner.children.length < lines.length) {
    const lineNumber = inner.children.length + 1
    inner.appendChild(h('div', { class: 'line-number', text: String(lineNumber) }))
  }
  while (inner.children.length > lines.length) inner.lastElementChild.remove()

  // Mirror textarea typography and content width so wrapped logical lines get the same height.
  const mirrorProps = [
    'fontFamily',
    'fontSize',
    'fontWeight',
    'fontStyle',
    'lineHeight',
    'letterSpacing',
    'wordSpacing',
    'textTransform',
    'tabSize',
    'whiteSpace',
    'overflowWrap',
    'wordBreak',
  ]
  for (const prop of mirrorProps) mirror.style[prop] = cs[prop]
  const paddingLeft = parseFloat(cs.paddingLeft) || 0
  const paddingRight = parseFloat(cs.paddingRight) || 0
  mirror.style.width = `${Math.max(0, textarea.clientWidth - paddingLeft - paddingRight)}px`
  while (mirror.children.length < lines.length) {
    mirror.appendChild(h('div', { class: 'line-number-mirror-line' }))
  }
  while (mirror.children.length > lines.length) mirror.lastElementChild.remove()
  for (let index = 0; index < lines.length; index += 1) {
    const mirrorLine = mirror.children[index]
    mirrorLine.style.minHeight = `${lineHeight}px`
    mirrorLine.textContent = lines[index].length > 0 ? lines[index] : '\u200b'
  }
  const digits = Math.max(2, String(lines.length).length)
  gutter.style.width = `calc(${digits}ch + 20px)`
  for (let index = 0; index < lines.length; index += 1) {
    const height = mirror.children[index].getBoundingClientRect().height || lineHeight
    inner.children[index].style.height = `${height}px`
  }
  inner.style.paddingTop = cs.paddingTop
  inner.style.paddingBottom = cs.paddingBottom
  syncEditorLineNumberScroll(textarea, inner)
}

function updateEditorMeta(record) {
  if (!editorEls.footerTime) return
  editorEls.footerTime.textContent = `更新于 ${formatDisplayTime(record.updatedAt)}`
  if (editorEls.footerLeft) {
    editorEls.footerLeft.textContent = record.conflictOf
      ? `冲突副本 · Markdown · ${AUTOSAVE_HINT}`
      : `Markdown · ${AUTOSAVE_HINT}`
  }
  // Update category dropdown only if the option set changed (deleted/renamed categories).
  if (editorEls.categoryDropdown) {
    const categories = visibleCategories(state.library.records)
    const categoryMap = categoryNameMap(state.library.records)
    const pairs = [['', '未分类'], ...categories.map((category) => [category.id, category.name])]
    const signature = pairs.map(([value, label]) => `${value}\u0000${label}`).join('\u0001')
    if (signature !== editorEls.categoryOptionSignature) {
      editorEls.categoryOptionSignature = signature
      editorEls.categoryDropdown.setOptions(pairs.map(([value, label]) => ({ value, label })))
    }
    const desired = editorValue('categoryId', record.categoryId)
    editorEls.categoryDropdown.setValue(desired && categoryMap.has(desired) ? desired : '')
  }
}

// ---------------------------------------------------------------------------
// View switching and navigation

function setView(view) {
  if (state.view === 'editor' && view !== 'editor') {
    void goBackToList()
    return
  }
  state.view = view
  renderMain()
  renderCategoryBar()
  els.main.scrollTop = 0
}

function clearFilters() {
  state.search = ''
  state.categoryFilter = 'all'
  els.searchInput.value = ''
  els.searchClear.hidden = true
  renderCategoryBar()
  renderMain()
}

function openDoc(id, options = {}) {
  const record = state.library.records[id]
  if (!record || record.deleted) {
    showToast('文档不存在或已在回收站中', 'error')
    return
  }
  clearTimeout(state.saveTimer)
  state.saveTimer = null
  state.currentDocId = id
  state.view = 'editor'
  // Existing documents open in preview by default; freshly created documents open in edit mode.
  state.editorMode = options.initialMode === 'edit' ? 'edit' : 'preview'
  state.pendingPatch = {}
  state.inFlightPatch = {}
  state.editorSyncedUpdatedAt = record.updatedAt
  renderMain()
  renderCategoryBar()
  els.main.scrollTop = 0
}

async function goBackToList() {
  if (state.view !== 'editor') {
    setView('list')
    return
  }
  await flushSave()
  if (Object.keys(state.pendingPatch).length > 0) {
    showToast('保存失败，请重试后再离开编辑器', 'error')
    return
  }
  clearTimeout(state.saveTimer)
  state.saveTimer = null
  state.view = 'list'
  state.currentDocId = null
  state.editorMode = 'edit'
  state.pendingPatch = {}
  state.inFlightPatch = {}
  state.editorSyncedUpdatedAt = null
  renderMain()
  renderCategoryBar()
  els.main.scrollTop = 0
}

async function createDocument() {
  let categoryId = null
  if (
    state.categoryFilter !== 'all' &&
    state.categoryFilter !== 'uncategorized' &&
    state.library.records[state.categoryFilter] &&
    state.library.records[state.categoryFilter].kind === 'category' &&
    !state.library.records[state.categoryFilter].deleted
  ) {
    categoryId = state.categoryFilter
  }
  try {
    const res = await send({
      type: MESSAGE.LIBRARY_CREATE_DOCUMENT,
      title: '',
      body: '',
      categoryId,
    })
    upsertLocalRecord(res.record)
    renderCategoryBar()
    openDoc(res.record.id, { initialMode: 'edit' })
    if (editorEls.titleInput) editorEls.titleInput.focus()
  } catch (error) {
    showToast(`新建失败：${error.message}`, 'error')
  }
}

async function togglePinFromList(record) {
  try {
    const res = await send({
      type: MESSAGE.LIBRARY_UPDATE_RECORD,
      id: record.id,
      patch: { pinned: !record.pinned },
    })
    upsertLocalRecord(res.record)
    renderMain()
  } catch (error) {
    showToast(`操作失败：${error.message}`, 'error')
  }
}

async function deleteCurrentDocument() {
  const id = state.currentDocId
  if (!id) return
  await flushSave()
  try {
    const res = await send({ type: MESSAGE.LIBRARY_SOFT_DELETE, id })
    clearTimeout(state.saveTimer)
    state.saveTimer = null
    upsertLocalRecord(res.record)
    state.view = 'list'
    state.currentDocId = null
    state.editorMode = 'edit'
    state.pendingPatch = {}
    state.inFlightPatch = {}
    state.editorSyncedUpdatedAt = null
    renderMain()
    renderCategoryBar()
    showToast('已移到回收站，可在回收站恢复')
  } catch (error) {
    showToast(`删除失败：${error.message}`, 'error')
  }
}

async function purgeDocument(record) {
  const ok = await confirmAction({
    title: '彻底删除文档',
    message: `确定彻底删除「${record.title || '未命名文档'}」吗？此操作无法恢复。`,
    confirmText: '彻底删除',
    danger: true,
  })
  if (!ok) return
  try {
    await send({ type: MESSAGE.LIBRARY_PURGE, id: record.id })
    await reloadLibraryFromStorage()
    renderMain()
    renderCategoryBar()
    showToast('已彻底删除')
  } catch (error) {
    showToast(`彻底删除失败：${error.message}`, 'error')
  }
}

async function emptyTrash() {
  const trash = trashedDocuments(state.library.records)
  if (trash.length === 0) return
  const ok = await confirmAction({
    title: '清空回收站',
    message: `确定彻底删除回收站中的 ${trash.length} 篇文档吗？此操作无法恢复。`,
    confirmText: '清空',
    danger: true,
  })
  if (!ok) return
  try {
    await send({ type: MESSAGE.LIBRARY_EMPTY_TRASH })
    await reloadLibraryFromStorage()
    renderMain()
    renderCategoryBar()
    showToast('回收站已清空')
  } catch (error) {
    showToast(`清空失败：${error.message}`, 'error')
  }
}

// ---------------------------------------------------------------------------
// Editor autosave

function scheduleSave() {
  clearTimeout(state.saveTimer)
  state.saveTimer = setTimeout(() => {
    state.saveTimer = null
    void flushSave()
  }, SAVE_DEBOUNCE_MS)
}

function queuePatch(patch) {
  Object.assign(state.pendingPatch, patch)
  setSaveStatus('编辑中…')
  // Debounced: every new edit restarts the 2 second countdown; no storage write until it elapses.
  scheduleSave()
}

function flushSave() {
  clearTimeout(state.saveTimer)
  state.saveTimer = null
  const docId = state.currentDocId
  if (!docId) return Promise.resolve(null)
  state.saveChain = state.saveChain
    .then(async () => {
      if (state.currentDocId !== docId) return null
      const keys = Object.keys(state.pendingPatch)
      if (keys.length === 0) return null
      const patch = { ...state.pendingPatch }
      state.pendingPatch = {}
      state.inFlightPatch = patch
      state.saving = true
      setSaveStatus('保存中…')
      try {
        const res = await send({ type: MESSAGE.LIBRARY_UPDATE_RECORD, id: docId, patch })
        state.inFlightPatch = {}
        upsertLocalRecord(res.record)
        if (state.currentDocId === docId) {
          state.editorSyncedUpdatedAt = res.record.updatedAt
          updateEditorMeta(res.record)
          if (Object.keys(state.pendingPatch).length > 0) {
            setSaveStatus('编辑中…')
            scheduleSave()
          } else {
            setSaveStatus('已保存')
          }
        }
        return res.record
      } catch (error) {
        state.inFlightPatch = {}
        state.pendingPatch = { ...patch, ...state.pendingPatch }
        if (state.currentDocId === docId) {
          setSaveStatus(error.message || '保存失败', true)
        }
        showToast(`保存失败：${error.message}`, 'error')
        return null
      } finally {
        state.saving = false
      }
    })
    .catch(() => null)
  return state.saveChain
}

function switchEditorMode(mode) {
  if (state.editorMode === mode) return
  if (state.view !== 'editor') return
  if (Object.keys(state.pendingPatch).length > 0) void flushSave()
  state.editorMode = mode
  renderMain()
  els.main.scrollTop = 0
}

async function copyFullText(button) {
  const ok = await copyText(currentBodyText())
  const label = button.querySelector('.btn-label')
  if (label) label.textContent = ok ? '已复制' : '复制失败'
  button.classList.toggle('is-success', ok)
  button.classList.toggle('is-error', !ok)
  clearTimeout(Number(button.dataset.copyTimer || 0))
  button.dataset.copyTimer = String(
    setTimeout(() => {
      if (label) label.textContent = '复制'
      button.classList.remove('is-success', 'is-error')
    }, 1500),
  )
  if (!ok) showToast('复制失败，请手动选择内容复制', 'error')
}

// ---------------------------------------------------------------------------
// Category management dialog

function setCategoryDialogMessage(message) {
  els.categoryDialogMessage.textContent = message || ''
}

let categoryDragId = null

function resetCategoryDragState() {
  categoryDragId = null
  if (!els.categoryList) return
  for (const row of els.categoryList.querySelectorAll('.category-row')) {
    row.classList.remove('is-dragging', 'drop-before', 'drop-after')
  }
}

async function reorderCategories(ids) {
  try {
    const res = await send({ type: MESSAGE.LIBRARY_REORDER_CATEGORIES, ids })
    for (const record of res.records || []) upsertLocalRecord(record)
    setCategoryDialogMessage('')
    renderCategoryDialog()
    renderCategoryBar()
    if (state.view === 'list') renderMain()
    if (res.changed > 0) showToast('已调整分类顺序')
  } catch (error) {
    setCategoryDialogMessage(error.message || '调整分类顺序失败')
    renderCategoryDialog()
  }
}

function openCategoryDialog() {
  setCategoryDialogMessage('')
  renderCategoryDialog()
  state.categoryDialogOpen = true
  if (!els.categoryDialog.open) els.categoryDialog.showModal()
  els.categoryCreateInput.focus()
}

function renderCategoryDialog() {
  resetCategoryDragState()
  const categories = visibleCategories(state.library.records)
  const records = state.library.records
  const children = []
  if (categories.length === 0) {
    children.push(h('p', { class: 'category-empty', text: '还没有分类，在上方输入名称创建。' }))
  }
  for (const category of categories) {
    const input = h('input', {
      class: 'text-input',
      type: 'text',
      maxLength: CATEGORY_NAME_MAX_LENGTH,
      value: category.name,
      'aria-label': `分类名称：${category.name}`,
      autocomplete: 'off',
    })
    const save = async () => {
      const name = input.value.trim()
      if (!name) {
        setCategoryDialogMessage('分类名称不能为空')
        return
      }
      if (name === category.name) {
        setCategoryDialogMessage('')
        return
      }
      try {
        const res = await send({
          type: MESSAGE.LIBRARY_UPDATE_RECORD,
          id: category.id,
          patch: { name },
        })
        upsertLocalRecord(res.record)
        setCategoryDialogMessage('')
        renderCategoryDialog()
        renderCategoryBar()
        if (state.view === 'list') renderMain()
        showToast('已重命名分类')
      } catch (error) {
        setCategoryDialogMessage(error.message || '重命名失败')
      }
    }
    const remove = async () => {
      const count = Object.values(records).filter(
        (record) =>
          record.kind === 'document' &&
          !record.deleted &&
          activeCategoryId(record, categoryNameMap(records)) === category.id,
      ).length
      const ok = await confirmAction({
        title: '删除分类',
        message: `确定删除分类「${category.name}」吗？${
          count > 0 ? `该分类下的 ${count} 篇文档会变为「未分类」，` : ''
        }文档本身不会被删除。`,
        confirmText: '删除分类',
        danger: true,
      })
      if (!ok) return
      try {
        const res = await send({ type: MESSAGE.LIBRARY_DELETE_CATEGORY, id: category.id })
        setCategoryDialogMessage('')
        await reloadLibraryFromStorage()
        renderCategoryBar()
        if (state.categoryFilter === category.id) state.categoryFilter = 'all'
        renderCategoryDialog()
        if (state.view === 'list') {
          renderCategoryBar()
          renderMain()
        }
        showToast(
          res.unassigned > 0 ? `已删除分类，${res.unassigned} 篇文档已转为未分类` : '已删除分类',
        )
      } catch (error) {
        setCategoryDialogMessage(error.message || '删除分类失败')
      }
    }
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault()
        void save()
      }
    })
    const dragHandle = h(
      'span',
      {
        class: 'category-drag-handle',
        title: '拖动调整分类顺序',
        'aria-hidden': 'true',
      },
      svgIcon(ICON_PATHS.grip, { strokeWidth: 2.4 }),
    )
    const row = h(
      'div',
      {
        class: 'category-row',
        draggable: 'true',
        dataset: { categoryId: category.id },
      },
      dragHandle,
      input,
      h('button', { type: 'button', class: 'ghost-btn', onclick: save }, '保存'),
      h('button', { type: 'button', class: 'danger-ghost-btn', onclick: remove }, '删除'),
    )
    row.addEventListener('pointerdown', (event) => {
      // Keep inputs editable/selectable: only the drag handle (or row padding) starts a drag.
      row.draggable = !event.target.closest('input, button')
    })
    row.addEventListener('pointerup', () => {
      row.draggable = true
    })
    row.addEventListener('pointercancel', () => {
      row.draggable = true
    })
    row.addEventListener('dragstart', (event) => {
      resetCategoryDragState()
      categoryDragId = category.id
      row.classList.add('is-dragging')
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData('text/plain', category.id)
      }
    })
    const dropAfter = (event) => {
      const rect = row.getBoundingClientRect()
      const hasPointer = event.clientY > 0 || event.clientX > 0
      if (hasPointer) return event.clientY > rect.top + rect.height / 2
      // Synthetic drag events without coordinates: move downward items after the target.
      const current = visibleCategories(state.library.records).map((item) => item.id)
      return current.indexOf(categoryDragId) < current.indexOf(category.id)
    }
    row.addEventListener('dragover', (event) => {
      if (!categoryDragId || categoryDragId === category.id) return
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
      const after = dropAfter(event)
      for (const other of els.categoryList.querySelectorAll('.category-row')) {
        other.classList.remove('drop-before', 'drop-after')
      }
      row.classList.add(after ? 'drop-after' : 'drop-before')
    })
    row.addEventListener('dragleave', (event) => {
      if (event.relatedTarget && row.contains(event.relatedTarget)) return
      row.classList.remove('drop-before', 'drop-after')
    })
    row.addEventListener('drop', (event) => {
      if (!categoryDragId) return
      event.preventDefault()
      const draggedId = categoryDragId
      const ids = visibleCategories(state.library.records).map((item) => item.id)
      const after = dropAfter(event)
      resetCategoryDragState()
      if (draggedId === category.id) return
      const remaining = ids.filter((id) => id !== draggedId)
      const targetIndex = remaining.indexOf(category.id)
      if (targetIndex < 0) return
      remaining.splice(after ? targetIndex + 1 : targetIndex, 0, draggedId)
      if (remaining.join('\u0000') === ids.join('\u0000')) return
      void reorderCategories(remaining)
    })
    row.addEventListener('dragend', () => {
      row.draggable = true
      resetCategoryDragState()
    })
    children.push(row)
  }
  els.categoryList.replaceChildren(...children)
}

async function handleCreateCategory(event) {
  event.preventDefault()
  const name = els.categoryCreateInput.value.trim()
  if (!name) {
    setCategoryDialogMessage('请输入分类名称')
    return
  }
  try {
    const res = await send({ type: MESSAGE.LIBRARY_CREATE_CATEGORY, name })
    upsertLocalRecord(res.record)
    els.categoryCreateInput.value = ''
    setCategoryDialogMessage('')
    renderCategoryDialog()
    renderCategoryBar()
    if (state.view === 'list') renderMain()
    showToast('已创建分类')
    els.categoryCreateInput.focus()
  } catch (error) {
    setCategoryDialogMessage(error.message || '创建分类失败')
  }
}

// ---------------------------------------------------------------------------
// Snapshot / storage changes

function applySnapshot(snapshot) {
  if (!snapshot) return
  if (snapshot.config) state.config = snapshot.config
  if (snapshot.status) state.status = snapshot.status
  renderSyncUI()
  renderNotices()
}

async function refreshSnapshot() {
  try {
    const snapshot = await send({ type: MESSAGE.DATAROOST_GET_STATE })
    applySnapshot(snapshot)
  } catch {
    // Background may be restarting; keep last known snapshot.
  }
}

function handleLibraryChanged() {
  const records = state.library.records
  renderCategoryBar()
  if (state.view === 'list' || state.view === 'trash') {
    renderMain()
  } else if (state.view === 'editor') {
    const record = currentRecord()
    if (!record || record.deleted) {
      clearTimeout(state.saveTimer)
      state.saveTimer = null
      state.pendingPatch = {}
      state.inFlightPatch = {}
      state.view = 'list'
      state.currentDocId = null
      state.editorMode = 'edit'
      renderMain()
      return
    }
    const idle = !state.saving && Object.keys(state.pendingPatch).length === 0 && Object.keys(state.inFlightPatch).length === 0
    if (idle && record.updatedAt !== state.editorSyncedUpdatedAt) {
      state.editorSyncedUpdatedAt = record.updatedAt
      renderMain()
    } else {
      updateEditorMeta(record)
    }
  }
  if (state.categoryDialogOpen) renderCategoryDialog()
}

// ---------------------------------------------------------------------------
// Event bindings and boot

els.openOptions.addEventListener('click', () => void openOptions())
els.syncPill.addEventListener('click', () => void openOptions())
els.categoryManageBtn.addEventListener('click', openCategoryDialog)

els.newDocBtn.addEventListener('click', () => void createDocument())

els.searchInput.addEventListener('input', () => {
  state.search = els.searchInput.value
  els.searchClear.hidden = state.search.length === 0
  if (state.view === 'list') renderMain()
})
els.searchClear.addEventListener('click', () => {
  state.search = ''
  els.searchInput.value = ''
  els.searchClear.hidden = true
  els.searchInput.focus()
  if (state.view === 'list') renderMain()
})

els.categoryCreateForm.addEventListener('submit', (event) => void handleCreateCategory(event))
els.categoryClose.addEventListener('click', () => els.categoryDialog.close())
els.categoryDialog.addEventListener('close', () => {
  state.categoryDialogOpen = false
  resetCategoryDragState()
})
els.categoryDialog.addEventListener('click', (event) => {
  if (event.target === els.categoryDialog) els.categoryDialog.close()
})

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && state.view === 'editor') {
    if (Object.keys(state.pendingPatch).length > 0) void flushSave()
  }
})
window.addEventListener('pagehide', () => {
  if (state.view === 'editor' && Object.keys(state.pendingPatch).length > 0) {
    const docId = state.currentDocId
    const patch = { ...state.pendingPatch }
    state.pendingPatch = {}
    if (docId) {
      chrome.runtime
        .sendMessage({ type: MESSAGE.LIBRARY_UPDATE_RECORD, id: docId, patch })
        .catch(() => undefined)
    }
  }
})

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') return
  if (changes[LIBRARY_KEY]) {
    state.library = normalizeLibrary(changes[LIBRARY_KEY].newValue)
    handleLibraryChanged()
  }
  if (changes[EDITOR_PREFS_KEY]) {
    const next = changes[EDITOR_PREFS_KEY].newValue
    state.editorWrap = !next || next.wrap !== false
    state.lineNumbers = !next || next.lineNumbers !== false
    if (state.view === 'editor') {
      if (editorEls.wrapToggle) editorEls.wrapToggle.checked = state.editorWrap
      if (editorEls.lineNumbersToggle) editorEls.lineNumbersToggle.checked = state.lineNumbers
      applyEditorWrap(editorEls.bodyInput)
      applyEditorLineNumbers()
    }
  }
  if (changes[STATUS_KEY] || changes[CONFIG_KEY]) void refreshSnapshot()
})

async function boot() {
  try {
    const stored = await chrome.storage.local.get([LIBRARY_KEY, EDITOR_PREFS_KEY])
    state.library = normalizeLibrary(stored[LIBRARY_KEY])
    const prefs = stored[EDITOR_PREFS_KEY]
    state.editorWrap = !prefs || prefs.wrap !== false
    state.lineNumbers = !prefs || prefs.lineNumbers !== false
  } catch {
    state.library = { schemaVersion: 1, records: {} }
    state.editorWrap = true
    state.lineNumbers = true
  }
  renderMain()
  renderCategoryBar()
  await refreshSnapshot()
  send({ type: MESSAGE.UI_READY }).catch(() => undefined)
}

void boot()
