import test from 'node:test'
import assert from 'node:assert/strict'

import {
  ConfigError,
  adapterNameFor,
  clampIntervalMinutes,
  defaultConfig,
  effectiveIntervalMinutes,
  hashString,
  hostPermissionCovers,
  isConfigured,
  minIntervalMinutesForUserAgent,
  normalizeBaseUrl,
  normalizeConfig,
  originPatternFor,
  parseIntervalInput,
  validateBaseUrl,
  validateCollectionName,
  validateConfigInput,
  validateIntervalMinutes,
  validateToken,
} from '../lib/config.js'
import {
  DEFAULT_BASE_URL,
  DEFAULT_COLLECTION,
  DEFAULT_INTERVAL_MINUTES,
} from '../lib/constants.js'

function isConfigError(code) {
  return (error) => error instanceof ConfigError && error.code === code
}

test('validateBaseUrl normalizes http/https URLs and rejects invalid ones', () => {
  assert.equal(validateBaseUrl('http://127.0.0.1:8654'), 'http://127.0.0.1:8654')
  assert.equal(validateBaseUrl('  https://sync.example.com/base/  '), 'https://sync.example.com/base')
  assert.equal(validateBaseUrl('http://localhost:8654/'), 'http://localhost:8654')
  assert.throws(() => validateBaseUrl(''), isConfigError('invalid_config'))
  assert.throws(() => validateBaseUrl('ftp://example.com'), isConfigError('invalid_config'))
  assert.throws(() => validateBaseUrl('not a url'), isConfigError('invalid_config'))
  assert.throws(() => validateBaseUrl('http://example.com/?a=1'), isConfigError('invalid_config'))
  assert.throws(() => validateBaseUrl('http://example.com/#x'), isConfigError('invalid_config'))
})

test('normalizeBaseUrl falls back to the default for unusable input', () => {
  assert.equal(normalizeBaseUrl(undefined), DEFAULT_BASE_URL)
  assert.equal(normalizeBaseUrl('nonsense'), DEFAULT_BASE_URL)
  assert.equal(normalizeBaseUrl('file:///tmp/x'), DEFAULT_BASE_URL)
  assert.equal(normalizeBaseUrl('http://localhost:8654///'), 'http://localhost:8654')
})

test('validateToken accepts dr_ tokens and rejects malformed input', () => {
  assert.equal(validateToken('dr_abc123-XYZ_9'), 'dr_abc123-XYZ_9')
  assert.equal(validateToken('  dr_token  '), 'dr_token')
  for (const bad of ['', 'dr_', 'token', 'dr abc', 'dr_abc$', 'DR_ABC']) {
    assert.throws(() => validateToken(bad), isConfigError('invalid_config'), `expected invalid: ${bad}`)
  }
})

test('validateCollectionName enforces the DataRoost collection pattern', () => {
  assert.equal(validateCollectionName('a'), 'a')
  assert.equal(validateCollectionName('ext.sidepad.data'), 'ext.sidepad.data')
  assert.equal(validateCollectionName('a'.repeat(64)), 'a'.repeat(64))
  for (const bad of ['', 'A', '_x', '-x', '.x', 'a/b', 'a b', 'a'.repeat(65), '集合']) {
    assert.throws(() => validateCollectionName(bad), isConfigError('invalid_config'), `expected invalid: ${bad}`)
  }
})

test('interval validation and clamping', () => {
  assert.equal(clampIntervalMinutes(undefined), DEFAULT_INTERVAL_MINUTES)
  assert.equal(clampIntervalMinutes('abc'), DEFAULT_INTERVAL_MINUTES)
  assert.equal(clampIntervalMinutes(0.1), 0.5)
  assert.equal(clampIntervalMinutes(999), 60)
  assert.equal(clampIntervalMinutes('15'), 15)
  assert.equal(validateIntervalMinutes(0.5), 0.5)
  assert.equal(validateIntervalMinutes(60), 60)
  assert.throws(() => validateIntervalMinutes(0.4), isConfigError('invalid_config'))
  assert.throws(() => validateIntervalMinutes(61), isConfigError('invalid_config'))
  assert.throws(() => validateIntervalMinutes('x'), isConfigError('invalid_config'))
})

test('parseIntervalInput accepts manual minute values from 0.5 to 60 and rejects invalid text', () => {
  assert.equal(parseIntervalInput('5'), 5)
  assert.equal(parseIntervalInput(' 0.5 '), 0.5)
  assert.equal(parseIntervalInput('2.5'), 2.5)
  assert.equal(parseIntervalInput('.5'), 0.5)
  assert.equal(parseIntervalInput('60'), 60)
  assert.equal(parseIntervalInput('5.'), 5)
  for (const bad of ['', '   ', 'abc', '0', '0.4', '60.1', '61', '-1', '1e1', '5 分钟', '1,5', 'NaN', 'Infinity', null, undefined]) {
    assert.equal(parseIntervalInput(bad), null, `expected invalid: ${String(bad)}`)
  }
})

test('normalizeConfig fills defaults and repairs invalid fields', () => {
  assert.deepEqual(normalizeConfig(undefined), {
    baseUrl: DEFAULT_BASE_URL,
    token: '',
    collection: DEFAULT_COLLECTION,
    intervalMinutes: DEFAULT_INTERVAL_MINUTES,
  })
  assert.deepEqual(normalizeConfig({ baseUrl: 'http://localhost:9000/', token: ' dr_x ', collection: 'BAD', intervalMinutes: 100 }), {
    baseUrl: 'http://localhost:9000',
    token: 'dr_x',
    collection: DEFAULT_COLLECTION,
    intervalMinutes: 60,
  })
  assert.deepEqual(defaultConfig(), normalizeConfig({}))
})

test('validateConfigInput requires every field', () => {
  const valid = validateConfigInput({
    baseUrl: 'http://127.0.0.1:8654/',
    token: 'dr_abc',
    collection: 'ext.sidepad.data',
    intervalMinutes: 5,
  })
  assert.deepEqual(valid, {
    baseUrl: 'http://127.0.0.1:8654',
    token: 'dr_abc',
    collection: 'ext.sidepad.data',
    intervalMinutes: 5,
  })
  assert.throws(() => validateConfigInput({ ...valid, token: '' }), isConfigError('invalid_config'))
  assert.throws(() => validateConfigInput({ ...valid, collection: 'Bad' }), isConfigError('invalid_config'))
  assert.throws(() => validateConfigInput({ ...valid, intervalMinutes: 0 }), isConfigError('invalid_config'))
  assert.throws(() => validateConfigInput(null), isConfigError('invalid_config'))
})

test('isConfigured checks token syntax only', () => {
  assert.equal(isConfigured({ token: 'dr_abc' }), true)
  assert.equal(isConfigured({ token: '' }), false)
  assert.equal(isConfigured({ token: 'nope' }), false)
  assert.equal(isConfigured(null), false)
})

test('minimum alarm interval depends on Chromium runtime version', () => {
  assert.equal(minIntervalMinutesForUserAgent('Mozilla/5.0 Chrome/119.0.0.0 Safari/537.36'), 1)
  assert.equal(minIntervalMinutesForUserAgent('Mozilla/5.0 Chrome/120.0.0.0 Safari/537.36'), 0.5)
  assert.equal(minIntervalMinutesForUserAgent('Mozilla/5.0 Chrome/160.0.0.0 Safari/537.36'), 0.5)
  assert.equal(minIntervalMinutesForUserAgent('Mozilla/5.0 Chromium/122.0 Safari/537.36'), 0.5)
  assert.equal(minIntervalMinutesForUserAgent('Mozilla/5.0'), 1)
  assert.equal(minIntervalMinutesForUserAgent(undefined), 1)
})

test('effectiveIntervalMinutes clamps to the runtime minimum', () => {
  assert.equal(effectiveIntervalMinutes(0.5, 'Chrome/160'), 0.5)
  assert.equal(effectiveIntervalMinutes(0.5, 'Chrome/110'), 1)
  assert.equal(effectiveIntervalMinutes(0.1, 'Chrome/160'), 0.5)
  assert.equal(effectiveIntervalMinutes(120, 'Chrome/160'), 60)
  assert.equal(effectiveIntervalMinutes('bad', 'Chrome/160'), DEFAULT_INTERVAL_MINUTES)
})

test('hashString and adapterNameFor are deterministic and config-isolated', () => {
  assert.equal(hashString('abc'), hashString('abc'))
  assert.match(hashString('abc'), /^[0-9a-f]{16}$/)
  assert.notEqual(hashString('abc'), hashString('abd'))
  const a = adapterNameFor('http://127.0.0.1:8654', 'ext.sidepad.data')
  const b = adapterNameFor('http://127.0.0.1:8654/', 'ext.sidepad.data')
  assert.equal(a, b)
  assert.notEqual(a, adapterNameFor('http://127.0.0.1:8654', 'ext.sidepad.other'))
  assert.notEqual(a, adapterNameFor('http://127.0.0.1:9000', 'ext.sidepad.data'))
  assert.match(a, /^sidepad-[0-9a-f]{16}-ext\.sidepad\.data$/)
  assert.ok(a.length < 100)
})

test('originPatternFor builds a manifest host pattern', () => {
  assert.equal(originPatternFor('http://127.0.0.1:8654'), 'http://127.0.0.1:8654/*')
  assert.equal(originPatternFor('https://sync.example.com/base'), 'https://sync.example.com/*')
  assert.equal(originPatternFor('not-a-url'), '')
})

test('hostPermissionCovers matches scheme, host and port correctly', () => {
  const patterns = ['http://127.0.0.1:8654/*']
  assert.equal(hostPermissionCovers(patterns, 'http://127.0.0.1:8654'), true)
  assert.equal(hostPermissionCovers(patterns, 'http://127.0.0.1:8654/base'), true)
  assert.equal(hostPermissionCovers(patterns, 'https://127.0.0.1:8654'), false)
  assert.equal(hostPermissionCovers(patterns, 'http://127.0.0.1:8655'), false)
  assert.equal(hostPermissionCovers(patterns, 'http://localhost:8654'), false)
  assert.equal(hostPermissionCovers([], 'http://127.0.0.1:8654'), false)
  assert.equal(hostPermissionCovers(null, 'http://127.0.0.1:8654'), false)
  assert.equal(hostPermissionCovers(patterns, 'not a url'), false)
})

test('hostPermissionCovers supports wildcard host patterns', () => {
  assert.equal(hostPermissionCovers(['https://*.example.com/*'], 'https://sync.example.com'), true)
  assert.equal(hostPermissionCovers(['https://*.example.com/*'], 'https://example.com'), true)
  assert.equal(hostPermissionCovers(['https://*.example.com/*'], 'https://evil-example.com'), false)
  assert.equal(hostPermissionCovers(['http://*/*'], 'http://192.168.1.2:8654'), true)
  assert.equal(hostPermissionCovers(['<all_urls>'], 'http://127.0.0.1:8654'), false)
  assert.equal(hostPermissionCovers([123, null, 'bad'], 'http://127.0.0.1:8654'), false)
})
