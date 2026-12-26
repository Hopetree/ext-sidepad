// Accessible custom dropdown (combobox + listbox) shared by the side panel and options page.
// Replaces native select elements so all dropdowns follow the extension theme on every platform.

const SVG_NS = 'http://www.w3.org/2000/svg'
let dropdownSeq = 0

function svgIcon(paths, { size = 14, className = '', strokeWidth = 2 } = {}) {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  svg.setAttribute('fill', 'none')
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

function normalizeOptions(list) {
  const out = []
  const seen = new Set()
  for (const item of Array.isArray(list) ? list : []) {
    if (!item || typeof item !== 'object') continue
    const value = String(item.value ?? '')
    if (seen.has(value)) continue
    seen.add(value)
    const label = String(item.label ?? value)
    out.push({ value, label, title: item.title ? String(item.title) : label })
  }
  return out
}

/**
 * @param {object} config
 * @param {Array<{value: string|number, label: string, title?: string}>} config.options
 * @param {string|number} [config.value]
 * @param {(value: string, option: object) => void} [config.onChange]
 * @param {string} [config.ariaLabel]
 * @param {boolean} [config.block] full-width trigger/menu (forms)
 * @param {boolean} [config.compact] compact trigger (editor metadata row)
 * @param {string} [config.className]
 * @param {string} [config.id]
 */
export function createDropdown(config = {}) {
  const {
    options = [],
    value = '',
    onChange = null,
    ariaLabel = '',
    block = false,
    compact = false,
    className = '',
    id = '',
  } = config

  let currentOptions = normalizeOptions(options)
  let currentValue = String(value ?? '')
  if (!currentOptions.some((option) => option.value === currentValue)) {
    currentValue = currentOptions.length > 0 ? currentOptions[0].value : ''
  }
  let isOpen = false
  let highlightedIndex = currentOptions.findIndex((option) => option.value === currentValue)
  let typeahead = ''
  let typeaheadTimer = null

  const listId = `sidepad-dropdown-${++dropdownSeq}`

  const root = document.createElement('div')
  root.className = [
    'dropdown',
    block ? 'dropdown-block' : '',
    compact ? 'dropdown-compact' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ')
  if (id) root.id = id

  const trigger = document.createElement('button')
  trigger.type = 'button'
  trigger.className = 'dropdown-trigger'
  trigger.setAttribute('aria-haspopup', 'listbox')
  trigger.setAttribute('aria-expanded', 'false')
  trigger.setAttribute('aria-controls', listId)
  if (ariaLabel) trigger.setAttribute('aria-label', ariaLabel)

  const valueLabel = document.createElement('span')
  valueLabel.className = 'dropdown-value'
  const chevron = svgIcon(['M6 9l6 6 6-6'], { className: 'dropdown-chevron', strokeWidth: 2 })

  const menu = document.createElement('div')
  menu.className = 'dropdown-menu'
  menu.id = listId
  menu.setAttribute('role', 'listbox')
  menu.hidden = true
  if (ariaLabel) menu.setAttribute('aria-label', ariaLabel)

  trigger.append(valueLabel, chevron)
  root.append(trigger, menu)

  function selectedIndex() {
    return currentOptions.findIndex((option) => option.value === currentValue)
  }

  function renderValue() {
    const index = selectedIndex()
    const label = index >= 0 ? currentOptions[index].label : ''
    valueLabel.textContent = label
    trigger.title = index >= 0 ? currentOptions[index].title : ''
    trigger.classList.toggle('is-empty', !label)
  }

  function setHighlighted(index) {
    if (currentOptions.length === 0) {
      highlightedIndex = -1
      trigger.removeAttribute('aria-activedescendant')
      return
    }
    const next = ((index % currentOptions.length) + currentOptions.length) % currentOptions.length
    highlightedIndex = next
    const items = menu.children
    for (let i = 0; i < items.length; i += 1) {
      const active = i === next
      items[i].classList.toggle('is-highlighted', active)
      if (active) {
        trigger.setAttribute('aria-activedescendant', items[i].id)
        items[i].scrollIntoView({ block: 'nearest' })
      }
    }
  }

  function renderMenu() {
    menu.replaceChildren()
    currentOptions.forEach((option, index) => {
      const optionEl = document.createElement('button')
      optionEl.type = 'button'
      optionEl.id = `${listId}-option-${index}`
      optionEl.className = 'dropdown-option'
      optionEl.tabIndex = -1
      optionEl.title = option.title
      optionEl.setAttribute('role', 'option')
      optionEl.setAttribute('aria-selected', option.value === currentValue ? 'true' : 'false')
      if (option.value === currentValue) optionEl.classList.add('is-selected')
      if (index === highlightedIndex) optionEl.classList.add('is-highlighted')

      const label = document.createElement('span')
      label.className = 'dropdown-option-label'
      label.textContent = option.label
      optionEl.appendChild(label)

      if (option.value === currentValue) {
        optionEl.appendChild(
          svgIcon(['M5 12.5l4.2 4.2L19 7'], {
            className: 'dropdown-option-check',
            strokeWidth: 2.2,
          }),
        )
      }

      optionEl.addEventListener('click', (event) => {
        event.preventDefault()
        event.stopPropagation()
        select(currentOptions[index].value)
      })
      optionEl.addEventListener('pointermove', () => {
        if (highlightedIndex !== index) setHighlighted(index)
      })
      menu.appendChild(optionEl)
    })
  }

  function onOutsidePointerDown(event) {
    if (!root.contains(event.target)) close()
  }

  function onWindowChange() {
    close()
  }

  function open() {
    if (isOpen || currentOptions.length === 0) return
    isOpen = true
    menu.hidden = false
    root.classList.add('is-open')
    trigger.setAttribute('aria-expanded', 'true')
    const index = selectedIndex()
    renderMenu()
    setHighlighted(index >= 0 ? index : 0)
    document.addEventListener('pointerdown', onOutsidePointerDown, true)
    window.addEventListener('resize', onWindowChange)
    window.addEventListener('blur', onWindowChange)
  }

  function close({ focus = false } = {}) {
    clearTimeout(typeaheadTimer)
    typeahead = ''
    if (!isOpen) {
      if (focus) trigger.focus()
      return
    }
    isOpen = false
    menu.hidden = true
    root.classList.remove('is-open')
    trigger.setAttribute('aria-expanded', 'false')
    trigger.removeAttribute('aria-activedescendant')
    document.removeEventListener('pointerdown', onOutsidePointerDown, true)
    window.removeEventListener('resize', onWindowChange)
    window.removeEventListener('blur', onWindowChange)
    if (focus) trigger.focus()
  }

  function select(nextValue, { emit = true, focus = true } = {}) {
    const index = currentOptions.findIndex((option) => option.value === String(nextValue ?? ''))
    if (index < 0) return false
    const previous = currentValue
    currentValue = currentOptions[index].value
    highlightedIndex = index
    renderValue()
    close({ focus })
    if (emit && currentValue !== previous && typeof onChange === 'function') {
      onChange(currentValue, currentOptions[index])
    }
    return true
  }

  function setOptions(list, nextValue) {
    currentOptions = normalizeOptions(list)
    if (nextValue !== undefined) currentValue = String(nextValue ?? '')
    if (!currentOptions.some((option) => option.value === currentValue)) {
      currentValue = currentOptions.length > 0 ? currentOptions[0].value : ''
    }
    highlightedIndex = selectedIndex()
    renderValue()
    if (isOpen) {
      if (currentOptions.length === 0) {
        close({ focus: true })
      } else {
        renderMenu()
        setHighlighted(highlightedIndex >= 0 ? highlightedIndex : 0)
      }
    }
  }

  function setValue(nextValue, { emit = false } = {}) {
    const target = String(nextValue ?? '')
    const index = currentOptions.findIndex((option) => option.value === target)
    if (index < 0) return false
    const previous = currentValue
    currentValue = target
    highlightedIndex = index
    renderValue()
    if (isOpen) {
      renderMenu()
      setHighlighted(index)
    }
    if (emit && previous !== target && typeof onChange === 'function') {
      onChange(target, currentOptions[index])
    }
    return true
  }

  function findOptionByPrefix(prefix, start = 0) {
    const total = currentOptions.length
    for (let offset = 0; offset < total; offset += 1) {
      const index = (start + offset) % total
      if (currentOptions[index].label.toLowerCase().startsWith(prefix)) return index
    }
    return -1
  }

  trigger.addEventListener('click', () => {
    if (isOpen) close({ focus: true })
    else open()
  })

  trigger.addEventListener('keydown', (event) => {
    const { key } = event
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      event.preventDefault()
      if (!isOpen) {
        open()
      } else {
        setHighlighted(highlightedIndex + (key === 'ArrowDown' ? 1 : -1))
      }
      return
    }
    if (key === 'Enter' || key === ' ') {
      event.preventDefault()
      if (!isOpen) open()
      else if (highlightedIndex >= 0) select(currentOptions[highlightedIndex].value)
      return
    }
    if (key === 'Escape') {
      if (isOpen) {
        event.preventDefault()
        event.stopPropagation()
        close({ focus: true })
      }
      return
    }
    if (key === 'Home' && isOpen) {
      event.preventDefault()
      setHighlighted(0)
      return
    }
    if (key === 'End' && isOpen) {
      event.preventDefault()
      setHighlighted(currentOptions.length - 1)
      return
    }
    if (key === 'Tab') {
      if (isOpen) close()
      return
    }
    if (key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
      typeahead += key.toLowerCase()
      clearTimeout(typeaheadTimer)
      typeaheadTimer = setTimeout(() => {
        typeahead = ''
      }, 650)
      const wasOpen = isOpen
      const found = findOptionByPrefix(typeahead, typeahead.length === 1 && wasOpen ? highlightedIndex + 1 : 0)
      if (found >= 0) {
        event.preventDefault()
        if (!wasOpen) open()
        setHighlighted(found)
      }
    }
  })

  setOptions(currentOptions, currentValue)

  return {
    element: root,
    trigger,
    getValue() {
      return currentValue
    },
    setValue,
    setOptions,
    open,
    close,
    focus() {
      trigger.focus()
    },
    destroy() {
      close()
    },
  }
}
