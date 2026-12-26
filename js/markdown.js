// Markdown preview renderer: marked (GFM) -> DOMPurify -> code block processing.

import { renderCodeBlock } from './code-format.js'
import { copyText } from './clipboard.js'

const SAFE_LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:'])

function languageFromClass(className) {
  const match = String(className || '').match(/(?:^|\s)lang(?:uage)?-([^\s]+)/)
  return match ? match[1] : ''
}

function buildCodeBlock(processed) {
  const wrapper = document.createElement('div')
  wrapper.className = 'code-block'

  const toolbar = document.createElement('div')
  toolbar.className = 'code-toolbar'

  const meta = document.createElement('span')
  meta.className = 'code-meta'
  if (processed.language) {
    const lang = document.createElement('span')
    lang.className = 'code-lang'
    lang.textContent = processed.language
    meta.appendChild(lang)
  } else {
    const lang = document.createElement('span')
    lang.className = 'code-lang'
    lang.textContent = 'text'
    meta.appendChild(lang)
  }
  if (processed.formatted) {
    const badge = document.createElement('span')
    badge.className = 'code-badge'
    badge.textContent = '已格式化'
    meta.appendChild(badge)
  } else if (processed.error) {
    const badge = document.createElement('span')
    badge.className = 'code-badge is-error'
    badge.textContent = '解析失败 · 原文'
    meta.appendChild(badge)
  }
  toolbar.appendChild(meta)

  const copyButton = document.createElement('button')
  copyButton.type = 'button'
  copyButton.className = 'code-copy'
  copyButton.textContent = '复制'
  copyButton.title = processed.formatted ? '复制格式化后的内容' : '复制代码'
  copyButton.setAttribute('aria-label', processed.formatted ? '复制格式化后的代码' : '复制代码')
  copyButton.addEventListener('click', async () => {
    const ok = await copyText(processed.copyText)
    copyButton.textContent = ok ? '已复制' : '复制失败'
    copyButton.classList.toggle('is-success', ok)
    copyButton.classList.toggle('is-error', !ok)
    clearTimeout(Number(copyButton.dataset.flashTimer || 0))
    copyButton.dataset.flashTimer = String(
      setTimeout(() => {
        copyButton.textContent = '复制'
        copyButton.classList.remove('is-success', 'is-error')
      }, 1500),
    )
  })
  toolbar.appendChild(copyButton)
  wrapper.appendChild(toolbar)

  if (processed.error) {
    const errorBox = document.createElement('div')
    errorBox.className = 'code-error'
    errorBox.setAttribute('role', 'alert')
    errorBox.textContent = `${processed.error}（已回退显示原文）`
    wrapper.appendChild(errorBox)
  }

  const pre = document.createElement('pre')
  pre.className = 'code-pre'
  const code = document.createElement('code')
  code.className = processed.language ? `hljs language-${processed.language}` : 'hljs-raw'
  // processed.html comes from highlight.js (which escapes source) or our escapeHtml.
  code.innerHTML = processed.html
  pre.appendChild(code)
  wrapper.appendChild(pre)
  return wrapper
}

function sanitizeHtml(html) {
  return globalThis.DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_ATTR: ['style', 'srcset', 'formaction', 'ping'],
    FORBID_TAGS: ['style', 'form', 'iframe', 'object', 'embed', 'link', 'meta', 'base'],
  })
}

/**
 * Render Markdown into a sanitized DocumentFragment suitable for preview.
 * Code blocks are formatted/highlighted here; raw markdown is never changed.
 */
export function renderMarkdown(markdown, options = {}) {
  const source = String(markdown ?? '')
  const fragment = document.createDocumentFragment()
  if (!source.trim()) {
    const empty = document.createElement('p')
    empty.className = 'empty-preview'
    empty.textContent = '还没有内容，切回编辑开始输入。'
    fragment.appendChild(empty)
    return fragment
  }

  const rawHtml = globalThis.marked.parse(source, { gfm: true, breaks: false, async: false })
  const clean = sanitizeHtml(String(rawHtml))
  const template = document.createElement('template')
  template.innerHTML = clean
  fragment.appendChild(template.content)

  // Code blocks: format/validate JSON/YAML/XML/TOML and add copy buttons.
  for (const pre of Array.from(fragment.querySelectorAll('pre'))) {
    const code = pre.querySelector('code')
    if (!code) continue
    const processed = renderCodeBlock(code.textContent || '', languageFromClass(code.className))
    pre.replaceWith(buildCodeBlock(processed))
  }

  // Links open in a new tab and only allow safe schemes.
  for (const anchor of Array.from(fragment.querySelectorAll('a'))) {
    const href = anchor.getAttribute('href') || ''
    let parsed = null
    try {
      parsed = new URL(href, 'https://example.invalid/')
    } catch {
      parsed = null
    }
    if (!parsed || !SAFE_LINK_PROTOCOLS.has(parsed.protocol) || href.trim().startsWith('#')) {
      anchor.removeAttribute('href')
      anchor.classList.add('link-disabled')
      anchor.title = '不支持在预览中打开此链接'
      continue
    }
    anchor.setAttribute('href', parsed.href)
    anchor.setAttribute('target', '_blank')
    anchor.setAttribute('rel', 'noopener noreferrer')
  }

  // Never fetch remote images from preview (privacy: the extension makes no unrelated requests).
  for (const img of Array.from(fragment.querySelectorAll('img'))) {
    const placeholder = document.createElement('span')
    placeholder.className = 'md-image-placeholder'
    const alt = (img.getAttribute('alt') || '').trim()
    placeholder.textContent = alt ? `[图片未加载：${alt}]` : '[图片未加载]'
    placeholder.title = img.getAttribute('src') || ''
    img.replaceWith(placeholder)
  }

  // Wrap tables for horizontal scrolling in narrow side panels.
  for (const table of Array.from(fragment.querySelectorAll('table'))) {
    if (table.parentElement && table.parentElement.classList.contains('table-wrap')) continue
    const wrap = document.createElement('div')
    wrap.className = 'table-wrap'
    table.replaceWith(wrap)
    wrap.appendChild(table)
  }

  if (typeof options.onRendered === 'function') options.onRendered(fragment)
  return fragment
}
