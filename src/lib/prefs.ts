import { useSyncExternalStore } from 'react'
import type { OsLook, PboxPreferences, SkinCode } from './types'

const KEY = 'pbox-desktop-prefs-v1'

/**
 * The window look always follows the operating system PBox is running on.
 * This is intentionally NOT a user preference: old persisted `os` values (or
 * a copied profile) must never force macOS chrome on Windows or vice versa.
 */
export function detectOs(): OsLook {
  if (typeof navigator === 'undefined') return 'mac'
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } }
  const probe = `${nav.userAgentData?.platform || ''} ${nav.platform || ''} ${nav.userAgent || ''}`
  return /win/i.test(probe) ? 'win' : 'mac'
}

export function looksLikeWindows(): boolean {
  return detectOs() === 'win'
}

export function defaultPrefs(): PboxPreferences {
  const win = looksLikeWindows()
  return {
    version: 1,
    sidebar: { a:true, b:false, c:false },
    skin: win ? 'b' : 'a',
    language: 'zh',
    os: detectOs(),
    reduceMotion: false,
    autoConnect: false,
    systemProxy: true,
    tun: false,
    favorites: [],
    onboarded: false,
    delayTestUrlVersion: 2,
    delayTestUrl: 'https://www.google.com/generate_204',
    lastNode: undefined,
  }
}

function sanitize(raw: unknown, base: PboxPreferences): PboxPreferences {
  if (!raw || typeof raw !== 'object') return base
  const r = raw as Partial<PboxPreferences>
  return {
    ...base,
    sidebar: {
      a: typeof r.sidebar?.a === 'boolean' ? r.sidebar.a : base.sidebar.a,
      b: typeof r.sidebar?.b === 'boolean' ? r.sidebar.b : base.sidebar.b,
      c: typeof r.sidebar?.c === 'boolean' ? r.sidebar.c : base.sidebar.c,
    },
    skin: r.skin === 'a' || r.skin === 'b' || r.skin === 'c' ? (r.skin as SkinCode) : base.skin,
    language: r.language === 'en' ? 'en' : r.language === 'zh' ? 'zh' : base.language,
    // `os` is derived from the running OS below; ignore any stored value.
    os: base.os,
    reduceMotion: typeof r.reduceMotion === 'boolean' ? r.reduceMotion : base.reduceMotion,
    autoConnect: typeof r.autoConnect === 'boolean' ? r.autoConnect : base.autoConnect,
    systemProxy: typeof r.systemProxy === 'boolean' ? r.systemProxy : base.systemProxy,
    tun: typeof r.tun === 'boolean' ? r.tun : base.tun,
    favorites: Array.isArray(r.favorites) ? r.favorites.filter((x): x is string => typeof x === 'string') : base.favorites,
    onboarded: typeof r.onboarded === 'boolean' ? r.onboarded : base.onboarded,
    delayTestUrl: r.delayTestUrlVersion !== 2 && r.delayTestUrl === 'https://www.gstatic.com/generate_204'
      ? base.delayTestUrl
      : typeof r.delayTestUrl === 'string' && /^https?:\/\//i.test(r.delayTestUrl) ? r.delayTestUrl : base.delayTestUrl,
    lastNode: typeof r.lastNode === 'string' && r.lastNode ? r.lastNode : undefined,
  }
}

function load(): PboxPreferences {
  const base = defaultPrefs()
  try {
    const text = localStorage.getItem(KEY)
    if (!text) return base
    return sanitize(JSON.parse(text), base)
  } catch {
    return base
  }
}

let state: PboxPreferences = load()
const listeners = new Set<() => void>()

// Keep separate windows (e.g. the tray quick panel) in sync when another
// window changes appearance / language preferences.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== KEY || !event.newValue) return
    try {
      state = sanitize(JSON.parse(event.newValue), defaultPrefs())
      emit()
    } catch {
      /* ignore malformed cross-window payloads */
    }
  })
}

function emit() {
  listeners.forEach((fn) => fn())
}

export function getPrefs(): PboxPreferences {
  return state
}

export function setPrefs(patch: Partial<PboxPreferences>): void {
  // Never let callers change the OS look; it is always auto-detected.
  const next = { ...state, ...patch, os: detectOs() }
  if (JSON.stringify(next) === JSON.stringify(state)) return
  state = next
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // Storage may be unavailable in private contexts — preferences still live in memory.
  }
  emit()
}

export function resetPrefs(): void {
  state = defaultPrefs()
  try {
    localStorage.setItem(KEY, JSON.stringify(state))
  } catch {
    // noop
  }
  emit()
}

export function toggleFavorite(name: string): void {
  const has = state.favorites.includes(name)
  setPrefs({ favorites: has ? state.favorites.filter((n) => n !== name) : [...state.favorites, name] })
}

export function subscribePrefs(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function usePrefs(): PboxPreferences {
  return useSyncExternalStore(subscribePrefs, getPrefs, getPrefs)
}
