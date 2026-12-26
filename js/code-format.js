// Code block validation, formatting and syntax highlighting for Markdown preview.
// Display/copy formatting never mutates the Markdown source.

const FORMAT_LANGUAGES = new Set(['json', 'yaml', 'xml', 'toml'])

const LANGUAGE_ALIASES = {
  js: 'javascript',
  ts: 'typescript',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  console: 'bash',
  yml: 'yaml',
  html: 'xml',
  htm: 'xml',
  svg: 'xml',
  toml: 'ini', // highlight.js common build has ini; TOML formatted text highlights well as ini
}

export function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function normalizeLanguage(info) {
  const raw = String(info ?? '').trim().split(/\s+/)[0] || ''
  return raw.toLowerCase().replace(/^language-/, '')
}

function sourceText(raw) {
  // markdown code fences conventionally carry a single trailing newline
  return String(raw ?? '').replace(/\n$/, '')
}

function stripFinalNewline(text) {
  return String(text).replace(/\n$/, '')
}

function formatJson(source) {
  const value = JSON.parse(source)
  return JSON.stringify(value, null, 2)
}

function formatYaml(source) {
  const value = globalThis.jsyaml.load(source)
  const dumped = globalThis.jsyaml.dump(value, {
    indent: 2,
    lineWidth: -1,
    noRefs: true,
    sortKeys: false,
  })
  return stripFinalNewline(dumped)
}

function formatToml(source) {
  const value = globalThis.TOML.parse(source)
  return stripFinalNewline(globalThis.TOML.stringify(value))
}

function escapeXmlText(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function escapeXmlAttr(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/"/g, '&quot;')
    .replace(/\r/g, '&#13;')
    .replace(/\n/g, '&#10;')
    .replace(/\t/g, '&#9;')
}

function xmlOpenTag(node, selfClosing) {
  let tag = `<${node.nodeName}`
  for (const attr of Array.from(node.attributes || [])) {
    tag += ` ${attr.name}="${escapeXmlAttr(attr.value)}"`
  }
  return selfClosing ? `${tag}/>` : `${tag}>`
}

function compactXmlNode(node) {
  switch (node.nodeType) {
    case Node.ELEMENT_NODE: {
      const children = Array.from(node.childNodes)
      if (children.length === 0) return xmlOpenTag(node, true)
      return `${xmlOpenTag(node, false)}${children.map(compactXmlNode).join('')}</${node.nodeName}>`
    }
    case Node.TEXT_NODE:
      return escapeXmlText(node.nodeValue ?? '')
    case Node.CDATA_SECTION_NODE:
      return `<![CDATA[${node.nodeValue ?? ''}]]>`
    case Node.COMMENT_NODE:
      return `<!--${node.nodeValue ?? ''}-->`
    case Node.PROCESSING_INSTRUCTION_NODE:
      return `<?${node.target}${node.data ? ` ${node.data}` : ''}?>`
    case Node.DOCUMENT_TYPE_NODE:
      return `<!DOCTYPE ${node.name}>`
    default:
      return ''
  }
}

function isWhitespaceText(node) {
  return node.nodeType === Node.TEXT_NODE && !(node.nodeValue || '').trim()
}

function elementChildren(node) {
  return Array.from(node.childNodes).filter((child) => !isWhitespaceText(child))
}

function serializeXmlNode(node, depth) {
  const indent = '  '.repeat(depth)
  switch (node.nodeType) {
    case Node.ELEMENT_NODE: {
      const children = elementChildren(node)
      if (children.length === 0) return `${indent}${xmlOpenTag(node, true)}`
      const hasElementish = children.some(
        (child) =>
          child.nodeType === Node.ELEMENT_NODE ||
          child.nodeType === Node.COMMENT_NODE ||
          child.nodeType === Node.PROCESSING_INSTRUCTION_NODE,
      )
      const hasText = children.some(
        (child) =>
          child.nodeType === Node.TEXT_NODE || child.nodeType === Node.CDATA_SECTION_NODE,
      )
      // Mixed content (text next to elements) must stay compact to preserve whitespace.
      if (!hasElementish || hasText) {
        const childrenAll = Array.from(node.childNodes)
        if (childrenAll.length === 0) return `${indent}${xmlOpenTag(node, true)}`
        return `${indent}${xmlOpenTag(node, false)}${childrenAll.map(compactXmlNode).join('')}</${node.nodeName}>`
      }
      const lines = [`${indent}${xmlOpenTag(node, false)}`]
      for (const child of children) lines.push(serializeXmlNode(child, depth + 1))
      lines.push(`${indent}</${node.nodeName}>`)
      return lines.join('\n')
    }
    case Node.COMMENT_NODE:
      return `${indent}<!--${node.nodeValue ?? ''}-->`
    case Node.PROCESSING_INSTRUCTION_NODE:
      return `${indent}<?${node.target}${node.data ? ` ${node.data}` : ''}?>`
    case Node.CDATA_SECTION_NODE:
      return `${indent}<![CDATA[${node.nodeValue ?? ''}]]>`
    case Node.TEXT_NODE:
      return `${indent}${escapeXmlText((node.nodeValue || '').trim())}`
    default:
      return `${indent}${compactXmlNode(node)}`
  }
}

function formatXml(source) {
  const parser = new DOMParser()
  const doc = parser.parseFromString(source, 'application/xml')
  const errorNode = doc.getElementsByTagName('parsererror')[0]
  if (errorNode) {
    const raw = (errorNode.textContent || '').replace(/\s+/g, ' ').trim()
    const concise = raw.match(/error on line \d+ at column \d+:.*?(?= Below is a rendering|$)/i)
    const message = concise ? concise[0].trim() : raw
    throw new Error(message || 'XML 语法错误')
  }
  const declarationMatch = source.match(/^\s*(<\?xml[^?]*\?>)/)
  const lines = []
  if (declarationMatch) lines.push(declarationMatch[1].trim())
  for (const node of Array.from(doc.childNodes)) {
    if (node.nodeType === Node.DOCUMENT_TYPE_NODE) {
      lines.push(compactXmlNode(node))
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      lines.push(serializeXmlNode(node, 0))
    } else if (node.nodeType === Node.COMMENT_NODE) {
      lines.push(serializeXmlNode(node, 0))
    } else if (node.nodeType === Node.PROCESSING_INSTRUCTION_NODE) {
      lines.push(serializeXmlNode(node, 0))
    }
  }
  return lines.join('\n')
}

function errorMessage(language, error) {
  const detail =
    error && typeof error === 'object'
      ? error.reason || error.message || String(error)
      : String(error)
  const label = language === 'yaml' ? 'YAML' : language.toUpperCase()
  return `${label} 解析失败：${detail}`
}

export function highlightCode(code, language) {
  const text = String(code ?? '')
  if (!language) return escapeHtml(text)
  const hljs = globalThis.hljs
  if (!hljs) return escapeHtml(text)
  const mapped = LANGUAGE_ALIASES[language] || language
  if (!hljs.getLanguage(mapped)) return escapeHtml(text)
  try {
    return hljs.highlight(text, { language: mapped, ignoreIllegals: true }).value
  } catch {
    return escapeHtml(text)
  }
}

/**
 * Process one Markdown code block for preview.
 * @param {string} rawSource code text (as produced by marked)
 * @param {string} info fence info string (e.g. "json", "bash", "")
 */
export function renderCodeBlock(rawSource, info) {
  const language = normalizeLanguage(info)
  const source = sourceText(rawSource)
  if (!source.trim()) {
    return {
      language,
      displayText: source,
      copyText: source,
      formatted: false,
      error: null,
      html: escapeHtml(source),
    }
  }
  if (FORMAT_LANGUAGES.has(language)) {
    try {
      let formatted
      if (language === 'json') formatted = formatJson(source)
      else if (language === 'yaml') formatted = formatYaml(source)
      else if (language === 'xml') formatted = formatXml(source)
      else formatted = formatToml(source)
      return {
        language,
        displayText: formatted,
        copyText: formatted,
        formatted: true,
        error: null,
        html: highlightCode(formatted, language),
      }
    } catch (error) {
      return {
        language,
        displayText: source,
        copyText: source,
        formatted: false,
        error: errorMessage(language, error),
        html: highlightCode(source, language),
      }
    }
  }
  return {
    language,
    displayText: source,
    copyText: source,
    formatted: false,
    error: null,
    html: highlightCode(source, language),
  }
}
