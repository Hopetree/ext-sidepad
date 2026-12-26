// DataRoost configuration validation and small pure helpers.

import {
  COLLECTION_RE,
  DEFAULT_BASE_URL,
  DEFAULT_COLLECTION,
  DEFAULT_INTERVAL_MINUTES,
  MAX_INTERVAL_MINUTES,
  MIN_INTERVAL_MINUTES,
  TOKEN_RE,
} from './constants.js'

export class ConfigError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'ConfigError'
    this.code = code
  }
}

export function normalizeBaseUrl(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) return DEFAULT_BASE_URL
  let url
  try {
    url = new URL(text)
  } catch {
    return DEFAULT_BASE_URL
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return DEFAULT_BASE_URL
  // Keep origin + optional path prefix, without trailing slashes or query/hash.
  const path = url.pathname.replace(/\/+$/, '')
  return `${url.origin}${path === '/' ? '' : path}`
}

export function validateBaseUrl(value) {
  const text = typeof value === 'string' ? value.trim().replace(/\/+$/, '') : ''
  if (!text || !/^https?:\/\/[^\s]+$/i.test(text)) {
    throw new ConfigError('invalid_config', '服务地址必须以 http:// 或 https:// 开头')
  }
  let url
  try {
    url = new URL(text)
  } catch {
    throw new ConfigError('invalid_config', '服务地址不是合法的 URL')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ConfigError('invalid_config', '服务地址必须以 http:// 或 https:// 开头')
  }
  if (url.search || url.hash) {
    throw new ConfigError('invalid_config', '服务地址不能包含查询参数或锚点')
  }
  return normalizeBaseUrl(text)
}

export function validateToken(value) {
  const token = typeof value === 'string' ? value.trim() : ''
  if (!TOKEN_RE.test(token)) {
    throw new ConfigError('invalid_config', 'Token 格式不正确，应为 dr_ 开头的字符串（仅字母、数字、下划线和连字符）')
  }
  return token
}

export function validateCollectionName(value) {
  const collection = typeof value === 'string' ? value.trim() : ''
  if (!COLLECTION_RE.test(collection)) {
    throw new ConfigError(
      'invalid_config',
      '集合名必须匹配 ^[a-z0-9][a-z0-9._-]{0,63}$（小写字母、数字、点、下划线、连字符，最长 64 个字符）',
    )
  }
  return collection
}

export function clampIntervalMinutes(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return DEFAULT_INTERVAL_MINUTES
  return Math.min(MAX_INTERVAL_MINUTES, Math.max(MIN_INTERVAL_MINUTES, number))
}

export function validateIntervalMinutes(value) {
  const number = Number(value)
  if (
    !Number.isFinite(number) ||
    number < MIN_INTERVAL_MINUTES ||
    number > MAX_INTERVAL_MINUTES
  ) {
    throw new ConfigError(
      'invalid_config',
      `定时同步间隔必须在 ${MIN_INTERVAL_MINUTES} 到 ${MAX_INTERVAL_MINUTES} 分钟之间（Chrome 120+ 最小 0.5 分钟）`,
    )
  }
  return number
}

/**
 * Parse a manually entered sync interval in minutes.
 * Accepts decimal/integer text in [0.5, 60]; returns null for anything else.
 */
export function parseIntervalInput(value) {
  const text = typeof value === 'string' ? value.trim() : String(value ?? '').trim()
  if (!/^(?:\d+\.?\d*|\.\d+)$/.test(text)) return null
  const number = Number(text)
  if (!Number.isFinite(number) || number < MIN_INTERVAL_MINUTES || number > MAX_INTERVAL_MINUTES) {
    return null
  }
  return number
}

/** Normalize a stored or partial config without throwing. */
export function normalizeConfig(input) {
  const raw = input && typeof input === 'object' ? input : {}
  const baseUrl = normalizeBaseUrl(raw.baseUrl)
  const token = typeof raw.token === 'string' ? raw.token.trim() : ''
  const collection =
    typeof raw.collection === 'string' && COLLECTION_RE.test(raw.collection.trim())
      ? raw.collection.trim()
      : DEFAULT_COLLECTION
  const intervalMinutes = clampIntervalMinutes(raw.intervalMinutes)
  return { baseUrl, token, collection, intervalMinutes }
}

export function defaultConfig() {
  return normalizeConfig({})
}

/** Validate a full config object (all fields required). */
export function validateConfigInput(input) {
  const raw = input && typeof input === 'object' ? input : {}
  return {
    baseUrl: validateBaseUrl(raw.baseUrl),
    token: validateToken(raw.token),
    collection: validateCollectionName(raw.collection),
    intervalMinutes: validateIntervalMinutes(raw.intervalMinutes),
  }
}

/** True when a config has a syntactically valid token and can attempt sync. */
export function isConfigured(config) {
  return Boolean(config && TOKEN_RE.test(typeof config.token === 'string' ? config.token : ''))
}

/**
 * Minimum alarm period supported by the current Chromium runtime.
 * Chrome 120+ accepts 0.5 minutes; older kernels require at least 1 minute.
 */
export function minIntervalMinutesForUserAgent(userAgent) {
  const text = typeof userAgent === 'string' ? userAgent : ''
  const match = text.match(/(?:Chrome|Chromium)\/(\d+)/i)
  if (!match) return 1
  return Number(match[1]) >= 120 ? MIN_INTERVAL_MINUTES : 1
}

/** Round-down safe interval: never lower than the runtime minimum. */
export function effectiveIntervalMinutes(intervalMinutes, userAgent) {
  const wanted = clampIntervalMinutes(intervalMinutes)
  return Math.max(wanted, minIntervalMinutesForUserAgent(userAgent))
}

/** 64-bit-ish deterministic hash (two FNV-1a 32-bit passes) rendered as hex. */
export function hashString(value) {
  const text = String(value)
  const fnv = (seed) => {
    let hash = seed >>> 0
    for (let i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i)
      hash = Math.imul(hash, 0x01000193) >>> 0
    }
    return hash.toString(16).padStart(8, '0')
  }
  return `${fnv(0x811c9dc5)}${fnv(0x01000193 ^ 0x9e3779b9)}`
}

/**
 * Storage adapter name for `adapters.chromeStorage({ name })`.
 * Kept stable per (baseUrl, collection) and independent of the token, so token
 * rotation keeps local sync state while changing server/collection starts clean.
 * The resulting storage key is `dataroost:<name>:state`.
 */
export function adapterNameFor(baseUrl, collection) {
  return `sidepad-${hashString(`${normalizeBaseUrl(baseUrl)}|${collection}`)}-${collection}`
}

/** URL pattern used in manifest host_permissions, e.g. http://127.0.0.1:8654/* */
export function originPatternFor(baseUrl) {
  try {
    const url = new URL(baseUrl)
    return `${url.protocol}//${url.host}/*`
  } catch {
    return ''
  }
}

function hostMatches(patternHost, targetHost) {
  const pattern = patternHost.toLowerCase()
  const target = targetHost.toLowerCase()
  if (pattern === '*') return true
  if (pattern.startsWith('*.')) {
    const suffix = pattern.slice(1) // ".example.com"
    return target.endsWith(suffix) || target === pattern.slice(2)
  }
  return pattern === target
}

/**
 * Check whether manifest host_permissions cover the origin of baseUrl.
 * Supports Chrome host match patterns such as
 * "http://127.0.0.1:8654/" + "*", "https://*.example.com/" + "*", or "http://" + "*" + "/" + "*".
 * (paths in host permissions are ignored by Chrome).
 */
export function hostPermissionCovers(patterns, baseUrl) {
  let url
  try {
    url = new URL(baseUrl)
  } catch {
    return false
  }
  const list = Array.isArray(patterns) ? patterns : []
  for (const pattern of list) {
    if (typeof pattern !== 'string') continue
    const match = pattern.match(/^(\*|https?):\/\/([^/]+)\//)
    if (!match) continue
    const scheme = match[1].toLowerCase()
    if (scheme !== '*' && scheme !== url.protocol.slice(0, -1)) continue
    const targetHost = url.host.toLowerCase() // includes non-default port
    const patternHost = match[2].toLowerCase()
    if (hostMatches(patternHost, targetHost)) return true
    // Host wildcard without port should also match non-default ports.
    if (!patternHost.includes(':') && patternHost.includes('*')) {
      const hostnameOnly = url.hostname.toLowerCase()
      const urlPort = url.port ? `:${url.port}` : ''
      const rebuilt = `${hostnameOnly}${urlPort}`
      if (hostMatches(patternHost, hostnameOnly) || hostMatches(patternHost, rebuilt)) return true
    }
  }
  return false
}
