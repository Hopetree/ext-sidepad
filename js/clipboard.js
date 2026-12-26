// Clipboard helper with a graceful fallback when the async Clipboard API is unavailable.

export async function copyText(text) {
  const value = String(text ?? '')
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(value)
      return true
    }
  } catch {
    // Permission denied or document not focused: try the legacy path below.
  }
  try {
    const area = document.createElement('textarea')
    area.value = value
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.top = '-1000px'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.focus()
    area.select()
    const ok = document.execCommand('copy')
    area.remove()
    return ok
  } catch {
    return false
  }
}

export function flashButtonLabel(button, ok, idleLabel) {
  if (!button) return
  const original = idleLabel || button.dataset.idleLabel || button.textContent
  button.dataset.idleLabel = original
  button.textContent = ok ? '已复制' : '复制失败'
  button.classList.toggle('is-success', ok)
  button.classList.toggle('is-error', !ok)
  clearTimeout(Number(button.dataset.flashTimer || 0))
  const timer = setTimeout(() => {
    button.textContent = original
    button.classList.remove('is-success', 'is-error')
  }, 1500)
  button.dataset.flashTimer = String(timer)
}
