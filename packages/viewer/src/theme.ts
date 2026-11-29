export type Theme = 'light' | 'dark'

const KEY = 'tetrip.theme'
const system = window.matchMedia('(prefers-color-scheme: dark)')
const listeners = new Set<() => void>()

/** The theme the person picked, or null while the viewer follows the OS. */
function stored(): Theme | null {
  const t = localStorage.getItem(KEY)
  return t === 'light' || t === 'dark' ? t : null
}

function apply(theme: Theme): void {
  document.documentElement.dataset.theme = theme
  listeners.forEach((l) => l())
}

/** Applies the picked theme, or the OS's - and keeps following the OS until one is picked. */
export function initTheme(): void {
  apply(stored() ?? (system.matches ? 'dark' : 'light'))
  system.addEventListener('change', (e) => {
    if (!stored()) apply(e.matches ? 'dark' : 'light')
  })
}

export function getTheme(): Theme {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'
}

export function setTheme(theme: Theme): void {
  localStorage.setItem(KEY, theme)
  apply(theme)
}

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
