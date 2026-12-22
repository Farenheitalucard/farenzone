let cached = null
let listeners = new Set()

const DEFAULT_MAIN_CONSOLE_IDS = ['switch', 'ps4', 'ps5', 'xbox360']

const DEFAULT_ELEMENTS = [
  { id: 'telegram', type: 'social', name: 'Telegram', url: 'https://t.me/zonagamerfa', icon: 'telegram', visible: true, order: 0 },
  { id: 'youtube', type: 'social', name: 'YouTube', url: 'https://youtube.com/@farenheitfa', icon: 'youtube', visible: true, order: 1 },
  { id: 'donate', type: 'social', name: 'Donar', url: '', icon: 'heart', visible: true, order: 2 },
  { id: 'search', type: 'search', name: 'Buscar', visible: true, order: 3 },
  { id: 'home', type: 'nav', name: 'Inicio', url: '/', visible: true, order: 4 },
  { id: 'consoles', type: 'consoles', name: 'Consolas', visible: true, order: 5, mainIds: [...DEFAULT_MAIN_CONSOLE_IDS] },
  { id: 'menu', type: 'menu', name: '\u2630', visible: true, order: 6 },
  { id: 'admin', type: 'admin', name: 'Panel', visible: true, order: 7 },
  { id: 'theme', type: 'theme', name: 'Tema', visible: true, order: 8 },
  { id: 'language', type: 'language', name: 'Idioma', visible: true, order: 9 },
]

function normalizeConsoleOrder(ids) {
  const base = Array.isArray(ids) ? ids.filter((id) => typeof id === 'string' && id) : []
  const oldDefault = ['switch', 'ps4', 'ps3', 'xbox360']
  const sameAsOld = base.length === oldDefault.length && oldDefault.every((id, i) => base[i] === id)
  const oldWithPs5 = base.length === 5 && base.includes('ps5') && oldDefault.every((id) => base.includes(id))
  if (!base.length || sameAsOld || oldWithPs5) return [...DEFAULT_MAIN_CONSOLE_IDS]

  const out = base.filter((id) => id !== 'ps5')
  const ps4Index = out.indexOf('ps4')
  if (ps4Index >= 0) out.splice(ps4Index + 1, 0, 'ps5')
  else out.push('ps5')
  return out
}

function normalizeElements(elements, fallback) {
  const list = Array.isArray(elements) ? elements : fallback
  return list.map((el) => {
    if (el?.type !== 'consoles') return el
    return { ...el, mainIds: normalizeConsoleOrder(el.mainIds) }
  })
}

function normalizeHeaderConfig(cfg) {
  const base = cfg && typeof cfg === 'object' ? cfg : DEFAULT_CONFIG
  const devices = { ...DEFAULT_CONFIG.devices, ...(base.devices || {}) }
  for (const key of Object.keys(devices)) {
    const d = devices[key]
    if (!d || typeof d !== 'object') continue
    devices[key] = {
      ...d,
      elements: Array.isArray(d.elements) ? normalizeElements(d.elements, d.elements) : d.elements,
      rows: Array.isArray(d.rows)
        ? d.rows.map((row) => ({ ...row, elements: normalizeElements(row.elements, []) }))
        : d.rows ?? null,
    }
  }
  return {
    ...DEFAULT_CONFIG,
    ...base,
    brand: { ...DEFAULT_CONFIG.brand, ...(base.brand || {}) },
    devices,
    elements: normalizeElements(base.elements, DEFAULT_CONFIG.elements),
  }
}

function defaultDeviceLayout() {
  return { height: 0, maxWidth: 0, paddingX: 0, paddingY: 0, gap: 8, justify: 'flex-start', align: 'center', iconSize: 18, textSize: 14 }
}

const DEFAULT_CONFIG = {
  brand: { name: 'Faren', nameAccent: 'Zone', url: '/' },
  elements: DEFAULT_ELEMENTS,
  devices: {
    pc:     { ...defaultDeviceLayout(), height: 64, maxWidth: 1180, paddingX: 20, gap: 10, iconSize: 18, textSize: 14, rows: null },
    mobile: { ...defaultDeviceLayout(), height: 0, maxWidth: 0, paddingX: 16, gap: 6, iconSize: 16, textSize: 13, rows: null },
    tablet: { ...defaultDeviceLayout(), height: 0, maxWidth: 0, paddingX: 16, gap: 8, iconSize: 16, textSize: 13, rows: null },
  },
}

export function getHeaderConfig() {
  return cached || DEFAULT_CONFIG
}

export function setHeaderConfig(cfg) {
  cached = normalizeHeaderConfig(cfg)
  listeners.forEach((l) => l())
}

export function subscribeHeaderConfig(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export async function loadHeaderConfig() {
  try {
    const res = await fetch('/api/admin/header')
    if (!res.ok) return
    const data = await res.json()
    if (data.config) setHeaderConfig(data.config)
  } catch {
    /* keep defaults */
  }
}
