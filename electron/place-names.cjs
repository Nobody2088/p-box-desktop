'use strict'
const characters = require('./place-names-data.cjs')

// Single-character conversion is intentional here: place names are short and
// rarely benefit from the phrase dictionary, while the character table keeps
// the packaged application dependency-free.
const simplified = new Map()
for (const pair of characters.split('|')) {
  const space = pair.indexOf(' ')
  if (space <= 0) continue
  const from = pair.slice(0, space)
  const to = pair.slice(space + 1)
  if (from && to && from !== to) simplified.set(from, to)
}

const cityAliases = new Map([
  ['圣荷西', '圣何塞'],
  ['大圣保罗', '圣保罗'],
  ['雪梨', '悉尼'],
])

function english(lang) {
  return String(lang || '').toLowerCase().startsWith('en')
}

function clean(value, limit = 80) {
  return String(value ?? '')
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, limit)
}

function toSimplified(value) {
  return Array.from(String(value ?? ''), (character) => simplified.get(character) || character).join('')
}

/** City label for a compact IP location row; English is kept verbatim. */
function normalizeCityName(value, lang = 'zh-CN') {
  const raw = clean(value, 72)
  if (!raw) return ''
  if (english(lang)) return raw
  let city = toSimplified(raw)
  city = city.replace(/(?:都会区|大都市区)$/u, '').trim()
  city = city.replace(/(?:市|县|区)$/u, '').trim()
  if (city.length > 2 && /[都府]$/u.test(city)) city = city.slice(0, -1).trim()
  city = cityAliases.get(city) || city
  return city || raw
}

/** Normalize only the few fields the overview needs; invalid responses are ignored. */
function normalizePlace(value, lang = 'zh-CN') {
  if (!value || value.success !== true) return null
  const countryCode = clean(value.country_code || value.countryCode, 2).toUpperCase()
  const country = clean(value.country, 80)
  const city = normalizeCityName(value.city, lang)
  const countryLocalized = english(lang) ? country : toSimplified(country)
  if (!/^[A-Z]{2}$/.test(countryCode) && !country && !city) return null
  return { country: countryLocalized, countryCode, city }
}

module.exports = { normalizeCityName, normalizePlace, toSimplified }
