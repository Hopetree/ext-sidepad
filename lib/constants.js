// Shared identifiers, storage keys, defaults and validation limits.

export const APP_ID = 'ext-sidepad'
export const APP_VERSION_FALLBACK = '1.0.0'

// chrome.storage.local keys owned by the extension (kept separate from SDK keys).
export const LIBRARY_KEY = 'sidepad:library'
export const CONFIG_KEY = 'sidepad:dataroost-config'
export const STATUS_KEY = 'sidepad:dataroost-status'
export const PENDING_PURGES_KEY = 'sidepad:pending-purges'
export const EDITOR_PREFS_KEY = 'sidepad:editor-prefs'

// Reserved prefix used by the DataRoost SDK storage adapter.
export const SDK_STATE_PREFIX = 'dataroost:'
export const SDK_ADAPTER_PREFIX = 'sidepad-'

export const ALARM_NAME = 'sidepad-sync'

export const SCHEMA_VERSION = 1
export const BACKUP_SCHEMA_VERSION = 1

export const DEFAULT_BASE_URL = 'http://127.0.0.1:8654'
export const DEFAULT_COLLECTION = 'ext.sidepad.data'
export const DEFAULT_INTERVAL_MINUTES = 5
export const MIN_INTERVAL_MINUTES = 0.5
export const MAX_INTERVAL_MINUTES = 60

export const COLLECTION_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/
export const TOKEN_RE = /^dr_[A-Za-z0-9_-]+$/

export const TITLE_MAX_LENGTH = 200
export const DEFAULT_TITLE_MAX_LENGTH = 80
export const CATEGORY_NAME_MAX_LENGTH = 40

export const DOCUMENT_KIND = 'document'
export const CATEGORY_KIND = 'category'

export const CONTEXT_MENU_ID = 'sidepad-save-selection'

export const MESSAGE = Object.freeze({
  LIBRARY_CREATE_DOCUMENT: 'library:create-document',
  LIBRARY_UPDATE_RECORD: 'library:update-record',
  LIBRARY_SOFT_DELETE: 'library:soft-delete',
  LIBRARY_RESTORE: 'library:restore',
  LIBRARY_PURGE: 'library:purge',
  LIBRARY_EMPTY_TRASH: 'library:empty-trash',
  LIBRARY_CREATE_CATEGORY: 'library:create-category',
  LIBRARY_REORDER_CATEGORIES: 'library:reorder-categories',
  LIBRARY_DELETE_CATEGORY: 'library:delete-category',
  BACKUP_EXPORT: 'backup:export',
  BACKUP_IMPORT: 'backup:import',
  DATAROOST_GET_STATE: 'dataroost:get-state',
  DATAROOST_SAVE_CONFIG: 'dataroost:save-config',
  DATAROOST_DISCONNECT: 'dataroost:disconnect',
  DATAROOST_SYNC_NOW: 'dataroost:sync-now',
  DATAROOST_INITIALIZE: 'dataroost:initialize',
  DATAROOST_RETRY_FAILED: 'dataroost:retry-failed',
  DATAROOST_CLEAR_CONFLICTS: 'dataroost:clear-conflicts',
  UI_READY: 'ui:ready',
})
