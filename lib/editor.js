// Pure text-editing helpers for the Markdown editor's Tab / Shift+Tab indentation.

export const TAB_INDENT = '    '

/** Split editor text into logical lines (empty text is one line; trailing newline adds a line). */
export function splitEditorLines(value) {
  return String(value ?? '').split('\n')
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max)
}

function lineStartOf(value, position) {
  return value.lastIndexOf('\n', position - 1) + 1
}

/**
 * Handle Tab:
 * - collapsed caret or single-line selection: replace selection with `indent`
 * - selection spanning multiple lines: prefix each touched line with `indent`
 * Returns the new value and adjusted selection range.
 */
export function indentText(value, selectionStart, selectionEnd, indent = TAB_INDENT) {
  const text = String(value ?? '')
  const start = clamp(Number(selectionStart) || 0, 0, text.length)
  const end = clamp(Number(selectionEnd) || 0, start, text.length)
  const unit = String(indent)

  if (start === end || !text.slice(start, end).includes('\n')) {
    const nextValue = `${text.slice(0, start)}${unit}${text.slice(end)}`
    const caret = start + unit.length
    return { value: nextValue, selectionStart: caret, selectionEnd: caret }
  }

  const firstLineStart = lineStartOf(text, start)
  // If the selection ends right after a newline, the next line is not selected.
  const lastLineProbe = end > start && text[end - 1] === '\n' ? end - 1 : end
  const lastLineStart = lineStartOf(text, Math.max(firstLineStart, lastLineProbe))

  let result = ''
  let newStart = start
  let newEnd = end
  let lineStart = 0
  while (true) {
    const lineEnd = text.indexOf('\n', lineStart)
    const isLast = lineEnd === -1
    const inRange = lineStart >= firstLineStart && lineStart <= lastLineStart
    if (inRange) {
      result += unit
      if (lineStart <= start) newStart += unit.length
      if (lineStart <= end) newEnd += unit.length
    }
    if (isLast) {
      result += text.slice(lineStart)
      break
    }
    result += text.slice(lineStart, lineEnd + 1)
    lineStart = lineEnd + 1
  }
  return { value: result, selectionStart: newStart, selectionEnd: newEnd }
}

/**
 * Handle Shift+Tab: remove up to one indent unit of leading spaces from each touched line.
 * A single leading tab is also removed when present. Returns the adjusted selection range.
 */
export function outdentText(value, selectionStart, selectionEnd, indent = TAB_INDENT) {
  const text = String(value ?? '')
  const start = clamp(Number(selectionStart) || 0, 0, text.length)
  const end = clamp(Number(selectionEnd) || 0, start, text.length)
  const width = Math.max(1, String(indent).length)

  const firstLineStart = lineStartOf(text, start)
  const lastLineProbe = end > start && text[end - 1] === '\n' ? end - 1 : end
  const lastLineStart = lineStartOf(text, Math.max(firstLineStart, lastLineProbe))

  let result = ''
  let newStart = start
  let newEnd = end
  let changed = false
  let lineStart = 0
  while (true) {
    const lineEnd = text.indexOf('\n', lineStart)
    const isLast = lineEnd === -1
    const line = text.slice(lineStart, isLast ? text.length : lineEnd)
    let remove = 0
    if (lineStart >= firstLineStart && lineStart <= lastLineStart) {
      if (line.startsWith('\t')) {
        remove = 1
      } else {
        let spaces = 0
        while (spaces < width && line[spaces] === ' ') spaces += 1
        remove = spaces
      }
    }
    if (remove > 0) {
      changed = true
      result += line.slice(remove)
      newStart -= Math.min(remove, Math.max(0, start - lineStart))
      newEnd -= Math.min(remove, Math.max(0, end - lineStart))
    } else {
      result += line
    }
    if (isLast) break
    result += '\n'
    lineStart = lineEnd + 1
  }
  if (!changed) return { value: text, selectionStart: start, selectionEnd: end }
  return { value: result, selectionStart: newStart, selectionEnd: newEnd }
}
