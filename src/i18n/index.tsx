import { useCallback, useEffect } from 'react'
import type { Locale } from '../lib/types'
import { getPrefs, setPrefs, usePrefs } from '../lib/prefs'
import { applyBackendPatterns } from './backend'

/**
 * PBox Desktop i18n (zero-dependency, source-text keyed).
 *
 * - Chinese is the source language: `t('中文原文')` returns the interpolated
 *   source in zh mode, so zh UI stays byte-for-byte compatible with existing
 *   markup / tests.
 * - English dictionaries live in `src/i18n/en/<domain>.ts` and are discovered
 *   automatically via `import.meta.glob` (no central registry edit needed).
 *   Lookup order: domain → common → api → backend patterns → source fallback.
 * - Missing English translations with CJK characters are recorded in
 *   `window.__pbI18n.missing()` so harnesses / audits can detect leftovers.
 * - Dynamic values use `{name}` placeholders: `t('共 {count} 项', { count })`.
 * - Language is persisted in PboxPreferences (`language`), so the sidebar
 *   toggle, Settings control, quick panel and backup all stay in sync.
 */

const enModules = import.meta.glob<{ default: Record<string, string> }>('./en/*.ts', { eager: true })

function normalize(value: string): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

const en: Record<string, Record<string, string>> = {}
for (const [path, mod] of Object.entries(enModules)) {
  const domain = path.replace(/^\.\/en\//, '').replace(/\.ts$/, '')
  const source = (mod && mod.default) || {}
  const normalized: Record<string, string> = {}
  for (const [key, value] of Object.entries(source)) {
    if (typeof value === 'string' && value) normalized[normalize(key)] = value
  }
  en[domain] = normalized
}
const common = en.common || {}
const api = en.api || {}
const missing = new Set<string>()
const HAN = /[\u3400-\u9fff\uf900-\ufaff]/

function interpolate(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template
  let text = template
  // Optional English plural pipe: `'{n} site|{n} sites'` picks the first form
  // when the first numeric interpolation value is 1, otherwise the second.
  if (text.includes('|')) {
    const numeric = Object.values(vars).find((value) => typeof value === 'number') as number | undefined
    if (numeric !== undefined) {
      const parts = text.split('|')
      text = numeric === 1 ? parts[0] : parts[1] ?? parts[0]
    }
  }
  return text.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match,
  )
}

function exact(domain: string, key: string): string | undefined {
  const own = en[domain]
  if (own && Object.prototype.hasOwnProperty.call(own, key)) return own[key]
  if (Object.prototype.hasOwnProperty.call(common, key)) return common[key]
  if (Object.prototype.hasOwnProperty.call(api, key)) return api[key]
  return undefined
}

function apiLookup(key: string): string | undefined {
  const norm = normalize(key)
  if (Object.prototype.hasOwnProperty.call(api, norm)) return api[norm]
  if (Object.prototype.hasOwnProperty.call(common, norm)) return common[norm]
  return undefined
}

function recordMissing(key: string) {
  missing.add(key)
}

let syncedNativeLocale: Locale | null = null

/** Mirror the UI language to the Electron main process (menu bar / tray / native fallbacks). */
function syncNativeLanguage(lang: Locale): void {
  if (typeof window === 'undefined') return
  const bridge = (window as unknown as { pbox?: { setLanguage?: (value: Locale) => Promise<unknown> | unknown } }).pbox
  if (!bridge || typeof bridge.setLanguage !== 'function') return
  if (syncedNativeLocale === lang) return
  syncedNativeLocale = lang
  try {
    const result = bridge.setLanguage(lang)
    if (result && typeof (result as Promise<unknown>).catch === 'function') {
      ;(result as Promise<unknown>).catch(() => {
        syncedNativeLocale = null
      })
    }
  } catch {
    syncedNativeLocale = null
  }
}

export function getLocale(): Locale {
  try {
    return getPrefs().language === 'en' ? 'en' : 'zh'
  } catch {
    return 'zh'
  }
}

export function setLanguage(language: Locale): void {
  setPrefs({ language })
  syncNativeLanguage(getLocale())
}

/** Translate a source string inside a domain. Safe to call outside React. */
export function translate(domain: string, source: string, vars?: Record<string, string | number>): string {
  const raw = String(source ?? '')
  if (!raw) return ''
  if (getLocale() !== 'en') return interpolate(raw, vars)
  if (!HAN.test(raw)) return interpolate(raw, vars)
  const key = normalize(raw)
  let hit = exact(domain, key)
  if (hit === undefined) hit = applyBackendPatterns(key, apiLookup)
  if (hit === undefined) {
    recordMissing(key)
    hit = raw
  }
  return interpolate(hit, vars)
}

/**
 * Localise a backend-originated message / label (error.message, API text).
 * Exact en/api + common lookups first, then dynamic backend patterns.
 */
export function localizeBackendText(source: string, vars?: Record<string, string | number>): string {
  const raw = String(source ?? '')
  if (!raw) return ''
  if (getLocale() !== 'en' || !HAN.test(raw)) return interpolate(raw, vars)
  const key = normalize(raw)
  let hit = apiLookup(key)
  if (hit === undefined) hit = applyBackendPatterns(key, apiLookup)
  if (hit === undefined) {
    recordMissing(key)
    hit = raw
  }
  return interpolate(hit, vars)
}

export type TFunction = (source: string, vars?: Record<string, string | number>) => string

export function useI18n(domain = 'common') {
  const prefs = usePrefs()
  const lang: Locale = prefs.language === 'en' ? 'en' : 'zh'
  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN'
      document.documentElement.dataset.lang = lang
    }
    syncNativeLanguage(lang)
  }, [lang])
  const t = useCallback<TFunction>((source, vars) => translate(domain, source, vars), [domain, lang])
  const setLang = useCallback((next: Locale) => setLanguage(next), [])
  const toggle = useCallback(() => setLanguage(getLocale() === 'en' ? 'zh' : 'en'), [])
  return { lang, isEn: lang === 'en', t, setLang, toggle, localize: localizeBackendText }
}

export function useT(domain = 'common'): TFunction {
  const { t } = useI18n(domain)
  return t
}

// Diagnostics for harnesses / automated audits.
if (typeof window !== 'undefined') {
  ;(window as unknown as { __pbI18n?: unknown }).__pbI18n = {
    getLocale,
    setLanguage,
    missing: () => Array.from(missing),
    resetMissing: () => missing.clear(),
    domains: () => Object.keys(en),
    translate,
    localizeBackendText,
  }
}

export default translate
