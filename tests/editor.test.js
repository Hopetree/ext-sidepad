import test from 'node:test'
import assert from 'node:assert/strict'

import { TAB_INDENT, indentText, outdentText, splitEditorLines } from '../lib/editor.js'

test('splitEditorLines keeps logical lines, empty lines and a trailing newline', () => {
  assert.deepEqual(splitEditorLines(''), [''])
  assert.deepEqual(splitEditorLines('one\ntwo'), ['one', 'two'])
  assert.deepEqual(splitEditorLines('one\n'), ['one', ''])
  assert.deepEqual(splitEditorLines('\n\n'), ['', '', ''])
  assert.deepEqual(splitEditorLines('a\n\nb'), ['a', '', 'b'])
  assert.deepEqual(splitEditorLines(null), [''])
})

test('TAB_INDENT is four spaces', () => {
  assert.equal(TAB_INDENT, '    ')
})

test('indentText inserts four spaces at a collapsed caret', () => {
  const result = indentText('abc', 1, 1)
  assert.equal(result.value, 'a    bc')
  assert.equal(result.selectionStart, 5)
  assert.equal(result.selectionEnd, 5)
  assert.equal(indentText('', 0, 0).value, '    ')
})

test('indentText replaces a single-line selection with four spaces', () => {
  const result = indentText('hello world', 6, 11)
  assert.equal(result.value, 'hello     ')
  assert.equal(result.selectionStart, 10)
  assert.equal(result.selectionEnd, 10)
})

test('indentText indents every touched line for multi-line selections and preserves selection', () => {
  const value = 'one\ntwo\nthree'
  const result = indentText(value, 1, 9) // "ne\ntwo\nt"
  assert.equal(result.value, '    one\n    two\n    three')
  // Same logical selected text is still selected.
  assert.equal(result.value.slice(result.selectionStart, result.selectionEnd), 'ne\n    two\n    t')
})

test('indentText excludes the next line when selection ends at a line start', () => {
  const value = 'aa\nbb\ncc'
  const result = indentText(value, 0, 6) // "aa\nbb\n" — cc is not selected
  assert.equal(result.value, '    aa\n    bb\ncc')
  assert.equal(result.selectionEnd, 14)
})

test('indentText works when selecting whole lines without trailing newline', () => {
  const value = 'a\nb'
  const result = indentText(value, 0, 3)
  assert.equal(result.value, '    a\n    b')
  assert.equal(result.selectionStart, 4)
  assert.equal(result.selectionEnd, 11)
  assert.equal(result.value.slice(result.selectionStart, result.selectionEnd), 'a\n    b')
})

test('indentText handles CRLF and empty selection at line start', () => {
  const result = indentText('a\r\nb', 0, 4)
  assert.equal(result.value, '    a\r\n    b')
  const caret = indentText('abc', 0, 0)
  assert.equal(caret.value, '    abc')
  assert.equal(caret.selectionStart, 4)
})

test('outdentText removes up to four leading spaces from touched lines', () => {
  const value = '    one\n  two\nthree\n        four'
  const result = outdentText(value, 0, value.length)
  assert.equal(result.value, 'one\ntwo\nthree\n    four')
  assert.equal(result.selectionStart, 0)
  assert.equal(result.selectionEnd, result.value.length)
})

test('outdentText keeps selection on the same logical text', () => {
  const value = '    hello\n    world'
  // Selects "llo\n    wor" (from "hello" into "world").
  const result = outdentText(value, 6, 17)
  assert.equal(result.value, 'hello\nworld')
  assert.equal(result.selectionStart, 2)
  assert.equal(result.selectionEnd, 9)
  assert.equal(result.value.slice(result.selectionStart, result.selectionEnd), 'llo\nwor')
})

test('outdentText handles a caret inside leading spaces or on unindented text', () => {
  // Caret at offset 2 inside four leading spaces → moves to line start.
  const inside = outdentText('    abc', 2, 2)
  assert.equal(inside.value, 'abc')
  assert.equal(inside.selectionStart, 0)
  // Caret after "    ab" shifts left by four.
  const after = outdentText('    abc', 6, 6)
  assert.equal(after.value, 'abc')
  assert.equal(after.selectionStart, 2)
  // Unindented line is unchanged.
  const unchanged = outdentText('abc', 1, 1)
  assert.deepEqual(unchanged, { value: 'abc', selectionStart: 1, selectionEnd: 1 })
})

test('outdentText removes a single leading tab', () => {
  const result = outdentText('\tabc\n\tdef', 0, 9)
  assert.equal(result.value, 'abc\ndef')
  assert.equal(result.selectionStart, 0)
  assert.equal(result.selectionEnd, 7)
})

test('outdentText excludes the next line when selection ends at a line start', () => {
  const value = '    aa\n    bb\n    cc'
  const result = outdentText(value, 0, 14) // ends after "\n" following second line
  assert.equal(result.value, 'aa\nbb\n    cc')
  assert.equal(result.selectionEnd, 6)
})
