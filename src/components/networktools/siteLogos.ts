/**
 * Built-in official site logos for 站点连通 (site check).
 *
 * The 24 brand icons live in `public/site-logos/<id>.png` (128×128 PNG, bundled
 * offline with the app; see `public/site-logos/README.md` for sources). The
 * paths are relative (`./site-logos/...`) so they resolve both under Vite dev
 * (`/site-logos/...`) and from the packaged renderer (`file://.../dist/site-logos/...`).
 *
 * Stored `ToolsSite.logo` values:
 *   - `'builtin:<key>'`        → one of BUILTIN_LOGOS below
 *   - `'data:image/(png|jpeg|webp);base64,...'` → user-uploaded logo (≤ 300 000 chars)
 *   - `''` / undefined         → no logo (UI renders a first-letter monogram)
 */

import { translate } from '../../i18n'

export interface SiteLogoOption {
  /** Built-in site id; also the suffix of the `builtin:<key>` logo value. */
  key: string
  /** Display label (the site's name). */
  label: string
  /** Relative static URL of the 128×128 PNG icon. */
  src: string
}

interface SiteLogoSeed {
  key: string
  label: string
}

const SITE_LOGO_SEEDS: readonly SiteLogoSeed[] = [
  // 国际站点 (10)
  { key: 'google', label: 'Google' },
  { key: 'youtube', label: 'YouTube' },
  { key: 'github', label: 'GitHub' },
  { key: 'twitter', label: 'X (Twitter)' },
  { key: 'facebook', label: 'Facebook' },
  { key: 'instagram', label: 'Instagram' },
  { key: 'telegram', label: 'Telegram' },
  { key: 'discord', label: 'Discord' },
  { key: 'netflix', label: 'Netflix' },
  { key: 'spotify', label: 'Spotify' },
  // AI 服务 (5)
  { key: 'chatgpt', label: 'ChatGPT' },
  { key: 'claude', label: 'Claude' },
  { key: 'gemini', label: 'Gemini' },
  { key: 'perplexity', label: 'Perplexity' },
  { key: 'coze', label: 'Coze' },
  // 国内站点 (9)
  { key: 'baidu', label: '百度' },
  { key: 'taobao', label: '淘宝' },
  { key: 'jd', label: '京东' },
  { key: 'bilibili', label: '哔哩哔哩' },
  { key: 'weibo', label: '微博' },
  { key: 'zhihu', label: '知乎' },
  { key: 'douyin', label: '抖音' },
  { key: 'qq', label: '腾讯QQ' },
  { key: 'wechat', label: '微信' },
]

/** 24 official brand icons, in the same order as the built-in sites. */
export const BUILTIN_LOGOS: SiteLogoOption[] = SITE_LOGO_SEEDS.map(({ key, label }) => ({
  key,
  label,
  src: `./site-logos/${key}.png`,
}))

/**
 * Localised display label for a built-in logo (or a raw site label string).
 *
 * `BUILTIN_LOGOS` keeps the Chinese source labels so the strings stay stable
 * keys; callers translate at render time with their own `t` (e.g.
 * `useT('tools-sitecheck')`) or let this helper read the current locale from
 * the shared `tools-guide` dictionary (which carries all 24 names).
 */
export function logoLabel(
  logo: Pick<SiteLogoOption, 'label'> | string | null | undefined,
  t?: (source: string) => string,
): string {
  const label = typeof logo === 'string' ? logo : logo?.label ?? ''
  if (!label) return ''
  return t ? t(label) : translate('tools-guide', label)
}

const LOGO_BY_KEY: ReadonlyMap<string, SiteLogoOption> = new Map(BUILTIN_LOGOS.map((item) => [item.key, item]))

/** `<input type="file" accept>` for custom logo uploads (PNG / JPEG / WebP only). */
export const SITE_LOGO_ACCEPT = 'image/png,image/jpeg,image/webp'

/** Recommended square canvas the UI should downscale uploads to (px). */
export const SITE_LOGO_OUTPUT_SIZE = 96

/** Maximum accepted data-URL length (matches the backend validation). */
export const SITE_LOGO_MAX_LENGTH = 300_000

/** `builtin:<key>` value to store in `ToolsSite.logo` for a built-in brand icon. */
export function builtinLogoValue(key: string): string {
  return `builtin:${key}`
}

/** Static src for a built-in logo key, or null when the key is unknown. */
export function builtinLogoSrc(key: string): string | null {
  return LOGO_BY_KEY.get(key)?.src ?? null
}

/**
 * Resolve a site's `logo` field into an `<img src>`.
 *
 * - `builtin:<key>` → `./site-logos/<key>.png`; an unknown key falls back to
 *   `builtin:<site.id>` (for legacy mocks / newer built-in ids), else `null`.
 * - `data:image/...` → returned verbatim (already validated by the backend).
 * - anything else / missing → `null` (the UI renders a first-letter monogram).
 */
export function resolveSiteLogo(
  site: { logo?: string; name?: string; id?: string } | null | undefined,
): string | null {
  if (!site || typeof site.logo !== 'string') return null
  const logo = site.logo.trim()
  if (!logo) return null
  if (logo.startsWith('builtin:')) {
    const key = logo.slice('builtin:'.length).trim()
    const direct = LOGO_BY_KEY.get(key)
    if (direct) return direct.src
    const byId = typeof site.id === 'string' ? LOGO_BY_KEY.get(site.id) : undefined
    return byId ? byId.src : null
  }
  if (logo.startsWith('data:image/')) return logo
  return null
}
