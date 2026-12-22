import { useState } from 'react'
import { Icon } from '../../art'
import { api } from '../../lib/api'
import { cn } from '../../lib/format'
import { useI18n } from '../../i18n'
import { TechStage } from './TechStage'
import {
  CopyButton,
  ToolsError,
  ToolsField,
  ToolsSpinner,
} from './shared'
import '../../styles/tools-tech.css'
import '../../styles/tools-tech-crypto.css'

type CryptoType = 'base64' | 'url' | 'md5' | 'sha256' | 'aes' | 'jwt' | 'uuid'
type Direction = 'encode' | 'decode'
type CryptoLoading = Direction | 'uuid' | null
type ResultState = 'idle' | 'loading' | 'done' | 'error'

const CRYPTO_TYPES: { id: CryptoType; label: string; icon: string }[] = [
  { id: 'base64', label: 'Base64', icon: 'file-text' },
  { id: 'url', label: 'URL', icon: 'link' },
  { id: 'md5', label: 'MD5', icon: 'command' },
  { id: 'sha256', label: 'SHA256', icon: 'shield' },
  { id: 'aes', label: 'AES', icon: 'key' },
  { id: 'jwt', label: 'JWT', icon: 'shield-check' },
  { id: 'uuid', label: 'UUID', icon: 'square-stack' },
]

const TYPE_HINTS: Record<CryptoType, string> = {
  base64: 'Base64 编解码：适合传输与展示文本，不是加密算法。',
  url: 'URL 百分号编解码：处理链接、查询参数与中文文本。',
  md5: 'MD5 摘要：输出 32 位十六进制字符串，仅用于校验，不适合存放密码。',
  sha256: 'SHA-256 摘要：输出 64 位十六进制字符串，适合完整性校验。',
  aes: 'AES-256-GCM 加解密：加密与解密需使用同一密钥，密文为标准 Base64。',
  jwt: 'HS256 JWT：生成 Token 或验证签名并解码载荷。',
  uuid: '生成随机 UUID（v4），适合作为本地标识符。',
}

const ENCODE_LABEL: Record<CryptoType, string> = {
  base64: '编码',
  url: '编码',
  md5: '计算哈希',
  sha256: '计算哈希',
  aes: '加密',
  jwt: '生成 Token',
  uuid: '生成 UUID',
}

const DECODE_LABEL: Record<CryptoType, string> = {
  base64: '解码',
  url: '解码',
  md5: '解码',
  sha256: '解码',
  aes: '解密',
  jwt: '验证并解码',
  uuid: '解码',
}

const CAN_DECODE: CryptoType[] = ['base64', 'url', 'aes', 'jwt']

/* ── Hero instrument data ─────────────────────────────────────────────────── */

const ALGO_NAME: Record<CryptoType, string> = {
  base64: 'BASE64',
  url: 'URL',
  md5: 'MD5',
  sha256: 'SHA-256',
  aes: 'AES-256-GCM',
  jwt: 'HS256 JWT',
  uuid: 'UUID v4',
}

function modeFor(type: CryptoType, direction: Direction): string {
  if (type === 'uuid') return 'GENERATE'
  if (type === 'md5' || type === 'sha256') return 'HASH'
  if (type === 'jwt') return direction === 'encode' ? 'SIGN' : 'VERIFY'
  if (type === 'aes') return direction === 'encode' ? 'ENCRYPT' : 'DECRYPT'
  return direction === 'encode' ? 'ENCODE' : 'DECODE'
}

function outputTailFor(type: CryptoType, direction: Direction): string {
  if (type === 'uuid') return 'UUID × N'
  if (type === 'md5' || type === 'sha256') return 'DIGEST'
  if (type === 'base64' || type === 'url') return direction === 'encode' ? 'ENCODED' : 'PLAINTEXT'
  if (type === 'aes') return direction === 'encode' ? 'CIPHERTEXT' : 'PLAINTEXT'
  return direction === 'encode' ? 'TOKEN' : 'CLAIMS'
}

const HEX_ROWS: string[][] = [
  ['7A', '3F', '91', 'C4', '0E', 'B2', '5D', 'A8'],
  ['D1', '06', 'E9', '2C', '77', '4B', 'F0', '13'],
  ['9C', '14', '6F', 'A2', '38', 'DD', '05', 'BE'],
  ['55', 'C0', '83', '1B', 'EA', '6D', '42', '9F'],
]

const VAULT_TICKS = Array.from({ length: 24 }, (_, index) => {
  const angle = (index / 24) * Math.PI * 2 - Math.PI / 2
  const inner = index % 6 === 0 ? 45.5 : 48.5
  const outer = 52.5
  return {
    x1: 60 + Math.cos(angle) * inner,
    y1: 60 + Math.sin(angle) * inner,
    x2: 60 + Math.cos(angle) * outer,
    y2: 60 + Math.sin(angle) * outer,
    major: index % 6 === 0,
  }
})

interface InputSpec {
  label: string
  placeholder: string
  hint: string
}

function inputSpecFor(type: CryptoType, direction: Direction): InputSpec {
  switch (type) {
    case 'base64':
      return direction === 'encode'
        ? {
            label: '原始文本',
            placeholder: '输入要编码的文本，例如 P-BOX 网络工具',
            hint: '点击「编码」将原始文本转为 Base64；点击「解码」会按 Base64 文本读取当前输入。',
          }
        : {
            label: 'Base64 文本（待解码）',
            placeholder: '粘贴 Base64 编码结果，例如 UEJveCDnvZHnu5zlt6Xlhbc=',
            hint: '当前为解码模式：输入上一次编码得到的 Base64 文本，点击「解码」还原。',
          }
    case 'url':
      return direction === 'encode'
        ? {
            label: '原始文本',
            placeholder: '输入要编码的文本，例如 https://example.com/路径?q=网络 工具',
            hint: '点击「编码」将文本转为 URL 百分号编码；点击「解码」会按编码文本读取当前输入。',
          }
        : {
            label: 'URL 编码文本（待解码）',
            placeholder: '粘贴 URL 编码结果，例如 https%3A%2F%2Fexample.com%2F',
            hint: '当前为解码模式：输入 URL 编码文本，点击「解码」还原为原文。',
          }
    case 'md5':
      return {
        label: '待计算文本',
        placeholder: '输入要计算 MD5 的文本，例如 hello',
        hint: 'MD5 按 UTF-8 编码计算，输出 32 位小写十六进制字符串。',
      }
    case 'sha256':
      return {
        label: '待计算文本',
        placeholder: '输入要计算 SHA-256 的文本，例如 hello',
        hint: 'SHA-256 按 UTF-8 编码计算，输出 64 位小写十六进制字符串。',
      }
    case 'aes':
      return direction === 'encode'
        ? {
            label: '待加密文本',
            placeholder: '输入要加密的文本，密钥仅在本机内存中使用',
            hint: '输入明文与密钥后点击「加密」，得到 Base64 密文；解密时粘贴密文并点击「解密」。',
          }
        : {
            label: '待解密密文（Base64）',
            placeholder: '粘贴 AES 加密输出的 Base64 密文',
            hint: '当前为解密模式：粘贴上一次「加密」得到的 Base64 密文，并使用同一密钥。',
          }
    case 'jwt':
      return direction === 'encode'
        ? {
            label: 'JWT Payload（JSON）',
            placeholder: '{\n  "sub": "pbox",\n  "role": "admin"\n}',
            hint: '输入 JSON 对象；生成 Token 时自动加入 iat，有效期大于 0 时加入 exp。',
          }
        : {
            label: 'JWT Token',
            placeholder: '粘贴要验证并解码的 JWT Token，例如 eyJhbGciOiJIUzI1NiIs…',
            hint: '当前为解码模式：粘贴完整 JWT；填写密钥会校验 HS256 签名，留空则仅解码。',
          }
    default:
      return { label: '输入内容', placeholder: '', hint: '' }
  }
}

function outputLabelFor(type: CryptoType, direction: Direction): string {
  if (type === 'base64') return direction === 'encode' ? 'Base64 编码结果' : 'Base64 解码结果'
  if (type === 'url') return direction === 'encode' ? 'URL 编码结果' : 'URL 解码结果'
  if (type === 'md5') return 'MD5 哈希'
  if (type === 'sha256') return 'SHA256 哈希'
  if (type === 'aes') return direction === 'encode' ? 'AES 加密密文（Base64）' : 'AES 解密结果'
  if (type === 'jwt') return direction === 'encode' ? 'JWT Token' : 'JWT 解码结果'
  return '生成的 UUID'
}

function prettyJson(value: unknown): string {
  if (typeof value === 'string') {
    try {
      return JSON.stringify(JSON.parse(value), null, 2)
    } catch {
      return value
    }
  }
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

/**
 * Extract the untranslated error source (API errors keep the raw backend text in
 * `detail`). Rendering goes through `t()` so a live language switch re-translates
 * the message, and backend text resolves through en/api + backend patterns just
 * like `errorText` / `localizeBackendText` do.
 */
function cryptoErrorSource(err: unknown, fallback: string): string {
  if (err && typeof err === 'object') {
    const detail = (err as { detail?: unknown }).detail
    if (detail && typeof detail === 'object') {
      const record = detail as Record<string, unknown>
      if (typeof record.error === 'string' && record.error.trim()) return record.error
      if (typeof record.message === 'string' && record.message.trim()) return record.message
    }
    const message = (err as { message?: unknown }).message
    if (typeof message === 'string' && message.trim()) return message
  }
  if (typeof err === 'string' && err.trim()) return err
  return fallback
}

export function CryptoTab() {
  const { t } = useI18n('tools-crypto')
  const [cryptoType, setCryptoType] = useState<CryptoType>('base64')
  const [direction, setDirection] = useState<Direction>('encode')
  const [input, setInput] = useState('')
  const [key, setKey] = useState('')
  const [expires, setExpires] = useState('0')
  const [count, setCount] = useState('1')
  const [loading, setLoading] = useState<CryptoLoading>(null)
  const [output, setOutput] = useState('')
  const [outputLabel, setOutputLabel] = useState('输出结果')
  const [error, setError] = useState<string | null>(null)

  const isUuid = cryptoType === 'uuid'
  const isAes = cryptoType === 'aes'
  const isJwt = cryptoType === 'jwt'
  const canDecode = CAN_DECODE.includes(cryptoType)
  const spec = inputSpecFor(cryptoType, direction)
  const encodeLabel = ENCODE_LABEL[cryptoType]
  const decodeLabel = DECODE_LABEL[cryptoType]
  const busy = loading !== null

  const chooseType = (next: CryptoType) => {
    if (busy || next === cryptoType) return
    setCryptoType(next)
    setDirection('encode')
    setInput('')
    setKey('')
    setExpires('0')
    setError(null)
    setOutput('')
    setOutputLabel('输出结果')
  }

  const runAction = async (nextDirection: Direction) => {
    if (busy || isUuid) return
    setDirection(nextDirection)
    setOutput('')
    setError(null)

    const raw = input
    const trimmed = raw.trim()
    const keyValue = key.trim()

    try {
      if (cryptoType === 'jwt') {
        if (nextDirection === 'encode') {
          if (!trimmed) {
            setError('请输入 JWT Payload（JSON 对象）。')
            return
          }
          let payload: unknown
          try {
            payload = JSON.parse(raw)
          } catch {
            setError('JWT Payload 不是有效的 JSON，请检查括号与引号，例如 {"sub":"pbox","role":"admin"}。')
            return
          }
          if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
            setError('JWT Payload 必须是 JSON 对象，例如 {"sub":"pbox","role":"admin"}。')
            return
          }
          if (!keyValue) {
            setError('请输入 JWT 密钥，用于 HS256 签名。')
            return
          }
          let expiresIn = 0
          if (expires.trim() !== '') {
            const parsed = Number(expires)
            if (!Number.isInteger(parsed) || parsed < 0 || parsed > 31536000) {
              setError('有效期需为 0–31536000 之间的整数秒（0 表示不过期）。')
              return
            }
            expiresIn = parsed
          }

          setLoading('encode')
          try {
            const data = await api.toolsCrypto('jwt/encode', {
              payload: payload as Record<string, unknown>,
              secret: keyValue,
              expires_in: expiresIn,
            })
            setOutput(data.result || '')
            setOutputLabel(outputLabelFor('jwt', 'encode'))
          } catch (err) {
            setError(cryptoErrorSource(err, 'JWT Token 生成失败，请稍后重试。'))
          } finally {
            setLoading(null)
          }
          return
        }

        if (!trimmed) {
          setError('请输入要解码的 JWT Token。')
          return
        }
        setLoading('decode')
        try {
          const data = await api.toolsCrypto('jwt/decode', {
            token: trimmed,
            ...(keyValue ? { secret: keyValue } : {}),
          })
          const payload = data.data !== undefined && data.data !== null ? data.data : data.result
          if (payload === undefined || payload === null) {
            setError('JWT 解码失败：未返回载荷内容。')
            return
          }
          setOutput(prettyJson(payload))
          setOutputLabel(outputLabelFor('jwt', 'decode'))
        } catch (err) {
          setError(cryptoErrorSource(err, 'JWT 验证或解码失败，请检查 Token 与密钥。'))
        } finally {
          setLoading(null)
        }
        return
      }

      if (cryptoType === 'aes') {
        if (!trimmed) {
          setError(nextDirection === 'encode' ? '请输入要加密的文本。' : '请输入要解密的密文。')
          return
        }
        if (!keyValue) {
          setError('请输入 AES 密钥。')
          return
        }
        if (nextDirection === 'encode') {
          setLoading('encode')
          try {
            const data = await api.toolsCrypto('aes/encrypt', { text: raw, key: keyValue })
            setOutput(data.result || '')
            setOutputLabel(outputLabelFor('aes', 'encode'))
          } catch (err) {
            setError(cryptoErrorSource(err, 'AES 加密失败，请稍后重试。'))
          } finally {
            setLoading(null)
          }
          return
        }
        setLoading('decode')
        try {
          const data = await api.toolsCrypto('aes/decrypt', { encrypted: trimmed, key: keyValue })
          setOutput(data.result || '')
          setOutputLabel(outputLabelFor('aes', 'decode'))
        } catch (err) {
          setError(cryptoErrorSource(err, 'AES 解密失败，请检查密钥与密文。'))
        } finally {
          setLoading(null)
        }
        return
      }

      if (cryptoType === 'md5' || cryptoType === 'sha256') {
        if (!raw) {
          setError('请输入要计算哈希的文本。')
          return
        }
        setLoading('encode')
        try {
          const data = await api.toolsCrypto(`hash/${cryptoType}`, { text: raw })
          setOutput(data.result || '')
          setOutputLabel(outputLabelFor(cryptoType, 'encode'))
        } catch (err) {
          setError(cryptoErrorSource(err, '哈希计算失败，请稍后重试。'))
        } finally {
          setLoading(null)
        }
        return
      }

      if (cryptoType === 'base64' || cryptoType === 'url') {
        if (nextDirection === 'encode') {
          if (!raw) {
            setError('请输入要编码的文本。')
            return
          }
          setLoading('encode')
          try {
            const data = await api.toolsCrypto(`${cryptoType}/encode`, { text: raw })
            setOutput(data.result || '')
            setOutputLabel(outputLabelFor(cryptoType, 'encode'))
          } catch (err) {
            setError(
              cryptoErrorSource(
                err,
                `${cryptoType === 'base64' ? 'Base64' : 'URL'} 编码失败，请稍后重试。`,
              ),
            )
          } finally {
            setLoading(null)
          }
          return
        }
        if (!trimmed) {
          setError(
            cryptoType === 'base64'
              ? '请输入要解码的 Base64 文本。'
              : '请输入要解码的 URL 编码文本。',
          )
          return
        }
        setLoading('decode')
        try {
          const data = await api.toolsCrypto(`${cryptoType}/decode`, { encoded: trimmed })
          setOutput(data.result || '')
          setOutputLabel(outputLabelFor(cryptoType, 'decode'))
        } catch (err) {
          setError(
            cryptoErrorSource(
              err,
              `${cryptoType === 'base64' ? 'Base64' : 'URL'} 解码失败，请检查输入。`,
            ),
          )
        } finally {
          setLoading(null)
        }
      }
    } finally {
      // Loading is always cleared in the branches above; this is a safety net.
      setLoading((current) => (current === nextDirection ? null : current))
    }
  }

  const generateUuids = async () => {
    if (busy) return
    setError(null)
    setOutput('')
    const n = Number(count)
    if (!Number.isInteger(n) || n < 1 || n > 20) {
      setError('生成数量需为 1–20 之间的整数。')
      return
    }
    setLoading('uuid')
    try {
      const data = await api.toolsUuid(n)
      let lines: string[] = []
      if (Array.isArray(data.data)) {
        lines = data.data.map((item) => String(item))
      } else if (typeof data.result === 'string') {
        lines = data.result.split(/\r?\n/).filter((line) => line.trim() !== '')
      }
      setOutput(lines.join('\n'))
      setOutputLabel(outputLabelFor('uuid', 'encode'))
      if (!lines.length) setError('UUID 生成失败：未返回结果。')
    } catch (err) {
      setError(cryptoErrorSource(err, 'UUID 生成失败，请稍后重试。'))
    } finally {
      setLoading(null)
    }
  }

  const outputLines = output ? output.split(/\r?\n/).length : 0
  const outputMeta = output
    ? outputLines > 1
      ? t('{lines} 行 · {chars} 字符', { lines: outputLines, chars: output.length })
      : t('{n} 字符', { n: output.length })
    : ''

  const activeType = CRYPTO_TYPES.find((item) => item.id === cryptoType) || CRYPTO_TYPES[0]
  const activeIndex = CRYPTO_TYPES.findIndex((item) => item.id === cryptoType)
  const algoName = ALGO_NAME[cryptoType]
  const modeName = modeFor(cryptoType, direction)
  const resultState: ResultState = loading ? 'loading' : error ? 'error' : output ? 'done' : 'idle'
  const resultStateLabel =
    resultState === 'loading' ? '运算中' : resultState === 'error' ? '待检查' : resultState === 'done' ? '已完成' : '待运算'
  const loadingAction =
    loading === 'uuid' ? '生成 UUID' : loading === 'decode' ? decodeLabel : encodeLabel
  const actionHint = isUuid
    ? '生成结果每行一个 UUID v4，仅在本机随机生成，不会上传或保存。'
    : isJwt
    ? '生成 Token：在上方 json 输入框填写载荷并输入 JWT 密钥；验证并解码：粘贴 Token 后点击对应按钮。'
    : cryptoType === 'aes'
      ? '加密：输入明文与密钥后点击「加密」；解密：粘贴密文并点击「解密」。'
      : canDecode
        ? '编码与解码共用输入框：点击哪个按钮，就按哪种方式处理当前内容。'
        : '哈希按 UTF-8 计算，输入文本会原样参与摘要。'

  return (
    <div className="pb-tools-tab pb-tools-tab-crypto">
      <TechStage
        icon="key"
        tone="violet"
        kicker="LOCAL CRYPTO WORKBENCH"
        title={t('本地加密实验台')}
        description={t('Base64、URL、哈希、AES-256-GCM、JWT、UUID 本地运算；纯内存处理，不上传、不落盘。')}
        className={cn('pb-crypto-stage', busy && 'is-busy')}
        badges={
          <>
            <span className={cn('pb-tools-stage-pill', busy ? 'is-warn' : 'is-good')}>
              <i aria-hidden="true" />
              {t(busy ? '运算中' : '本机运算')}
            </span>
            <span className="pb-tools-stage-pill is-quiet pb-crypto-algo-pill">
              {t('当前算法')} · <b>{algoName}</b>
            </span>
            <span className="pb-tools-stage-pill is-quiet">
              {t('支持 {n} 种', { n: CRYPTO_TYPES.length })}
            </span>
          </>
        }
      >
        <div className="pb-crypto-stage-copy">
          <span className="pb-tools-stage-kicker-label">
            <i aria-hidden="true" />
            ACTIVE CIPHER · {String(activeIndex + 1).padStart(2, '0')} / 07
          </span>
          <div className="pb-crypto-stage-readout">
            <span className="pb-tools-stage-readout is-md">
              <b>{algoName}</b>
              <em>{modeName}</em>
            </span>
          </div>
          <div className="pb-crypto-stage-pipe" aria-hidden="true">
            <span className="pb-crypto-stage-pipe-node">INPUT</span>
            <i className="pb-crypto-stage-pipe-link" />
            <span className="pb-crypto-stage-pipe-node is-on">MEMORY</span>
            <i className="pb-crypto-stage-pipe-link" />
            <span className="pb-crypto-stage-pipe-node">{outputTailFor(cryptoType, direction)}</span>
            <span className="pb-crypto-stage-pipe-mode">
              {isUuid ? 'RFC 4122 · v4' : 'UTF-8 · LOCAL'}
            </span>
          </div>
          <div className="pb-crypto-stage-boundary">
            <Icon name="shield-check" size={13} />
            <span>
              {t('安全边界 · 输入与密钥仅在本机内存参与运算，不写入配置 / 日志，也不会上传。')}
            </span>
          </div>
        </div>

        <div
          className={cn('pb-crypto-instrument', busy && 'is-busy')}
          key={`${cryptoType}-${direction}`}
          aria-hidden="true"
        >
          <div className="pb-crypto-inst-head">
            <span className="pb-crypto-inst-label">
              <i aria-hidden="true" />
              CIPHER MATRIX
            </span>
            <span className="pb-crypto-inst-status">
              <i aria-hidden="true" />
              {busy ? 'COMPUTING' : 'LOCAL · MEMORY'}
            </span>
          </div>
          <div className="pb-crypto-inst-main">
            <div className="pb-crypto-hex">
              {HEX_ROWS.map((row, rowIndex) => (
                <div className="pb-crypto-hex-row" key={rowIndex}>
                  <span className="pb-crypto-hex-off">
                    0x{(rowIndex * 8).toString(16).toUpperCase().padStart(2, '0')}
                  </span>
                  {row.map((byte, colIndex) => (
                    <span
                      key={colIndex}
                      className={cn('pb-crypto-hex-byte', (rowIndex * 3 + colIndex) % 5 === 0 && 'is-hot')}
                    >
                      {byte}
                    </span>
                  ))}
                </div>
              ))}
              <span className="pb-crypto-hex-scan" />
            </div>
            <div className="pb-crypto-vault">
              <svg viewBox="0 0 120 120" role="presentation" focusable="false">
                <g className="pb-crypto-vault-ticks">
                  {VAULT_TICKS.map((tick, index) => (
                    <line
                      key={index}
                      x1={tick.x1}
                      y1={tick.y1}
                      x2={tick.x2}
                      y2={tick.y2}
                      className={tick.major ? 'is-major' : undefined}
                    />
                  ))}
                </g>
                <g className="pb-crypto-vault-ring">
                  <circle cx="60" cy="60" r="42" />
                  <circle cx="60" cy="60" r="34" />
                </g>
                <g className="pb-crypto-vault-orbit">
                  <circle cx="60" cy="60" r="50" className="is-track" />
                  <circle cx="60" cy="10" r="2.6" className="is-dot" />
                  <circle cx="110" cy="60" r="1.7" className="is-dot is-dim" />
                </g>
                <g className="pb-crypto-vault-lock">
                  <path d="M48 54v-7a12 12 0 0 1 24 0v7" className="is-shackle" />
                  <rect x="41" y="54" width="38" height="31" rx="9" className="is-body" />
                  <circle cx="60" cy="66" r="4.2" className="is-keyhole" />
                  <path d="M60 69v8" className="is-stem" />
                </g>
              </svg>
              <span className="pb-crypto-vault-caption">KEY · IN MEMORY</span>
            </div>
          </div>
          <div className="pb-crypto-inst-foot">
            <span>PLAINTEXT</span>
            <i className="pb-crypto-inst-link" />
            <span className="is-accent">MEMORY</span>
            <i className="pb-crypto-inst-link" />
            <span>{outputTailFor(cryptoType, direction)}</span>
            <span className="pb-crypto-inst-alg">
              {algoName} / {modeName}
            </span>
          </div>
        </div>
      </TechStage>

      {/* 7-tool algorithm deck — the original #pb-tools-crypto-type-* hooks live here. */}
      <div className="pb-crypto-deck">
        <div className="pb-crypto-deck-title">
          <span className="pb-tools-tech-eyebrow">
            <i aria-hidden="true" />
            ALGORITHM DECK
          </span>
          <strong className="pb-tools-label" id="pb-tools-crypto-type-label">
            {t('工具类型')}
          </strong>
        </div>
        <div className="pb-crypto-types" role="group" aria-labelledby="pb-tools-crypto-type-label">
          {CRYPTO_TYPES.map((item, index) => (
            <button
              key={item.id}
              id={`pb-tools-crypto-type-${item.id}`}
              type="button"
              className={cn('pb-tools-crypto-type', cryptoType === item.id && 'is-active')}
              aria-pressed={cryptoType === item.id}
              disabled={busy}
              onClick={() => chooseType(item.id)}
            >
              <span className="pb-crypto-type-code" aria-hidden="true">
                {String(index + 1).padStart(2, '0')}
              </span>
              <Icon name={item.icon} size={14} />
              <span className="pb-crypto-type-name">{item.label}</span>
            </button>
          ))}
        </div>
      </div>

      <div
        className="pb-crypto-work"
        data-crypto-type={cryptoType}
        data-crypto-state={resultState}
        data-crypto-busy={busy ? 'true' : 'false'}
      >
        <section className="pb-card pb-tools-form-card pb-tools-tech-panel pb-crypto-panel pb-crypto-input-panel">
          <div className="pb-crypto-panel-head">
            <div className="pb-crypto-panel-title">
              <span className="pb-crypto-panel-mark" aria-hidden="true">
                <Icon name="terminal" size={17} />
              </span>
              <div className="pb-crypto-panel-heading">
                <span className="pb-tools-tech-eyebrow">
                  <i aria-hidden="true" />
                  INPUT / PARAMETERS
                </span>
                <h2>{t('输入 / 参数')}</h2>
              </div>
            </div>
            <span className="pb-crypto-panel-chip">
              <Icon name="shield-check" size={12} /> {t('仅本机处理')}
            </span>
          </div>

          <div className="pb-crypto-hint">
            <span className="pb-crypto-hint-icon" aria-hidden="true">
              <Icon name={activeType.icon} size={14} />
            </span>
            <p>
              <span className="pb-crypto-hint-label">{t('当前算法')}</span>
              {t(TYPE_HINTS[cryptoType])}
            </p>
          </div>

          {isUuid ? (
            <div className="pb-crypto-fields">
              <ToolsField
                htmlFor="pb-tools-crypto-count"
                label={t('生成数量')}
                hint={t('一次最多生成 20 个，每行一个')}
                aside="1 – 20"
                className="pb-crypto-count-field"
              >
                <input
                  id="pb-tools-crypto-count"
                  className="pb-tools-input pb-tools-mono-input"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={20}
                  step={1}
                  value={count}
                  onChange={(event) => setCount(event.target.value)}
                  disabled={busy}
                />
              </ToolsField>
              <div className="pb-crypto-uuid-meta" aria-hidden="true">
                <span>
                  <b>FORMAT</b> RFC 4122 · v4
                </span>
                <span>
                  <b>RANGE</b> {t('1 – 20 / 次')}
                </span>
                <span>
                  <b>ENTROPY</b> 122 bit
                </span>
              </div>
            </div>
          ) : (
            <div className="pb-crypto-fields">
              <ToolsField
                htmlFor="pb-tools-crypto-input"
                label={t(spec.label)}
                hint={t(spec.hint)}
                aside={t('{n} 字符', { n: input.length })}
              >
                <textarea
                  id="pb-tools-crypto-input"
                  className={cn(
                    'pb-tools-input pb-tools-textarea pb-tools-crypto-input',
                    (isJwt || isAes) && 'is-code',
                  )}
                  rows={isJwt ? 5 : 4}
                  placeholder={t(spec.placeholder)}
                  autoComplete="off"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  disabled={busy}
                />
              </ToolsField>

              {(isAes || isJwt) && (
                <div className={cn('pb-crypto-keys', isJwt && 'is-jwt')}>
                  <ToolsField
                    htmlFor="pb-tools-crypto-key"
                    label={isAes ? t('密钥') : t('JWT 密钥')}
                    className="pb-crypto-key-field"
                    hint={
                      isAes
                        ? t('加密与解密需要使用同一个密钥；密钥仅用于本次本地处理，不会被保存。')
                        : t('生成 Token 需要密钥；解码时填写密钥会校验 HS256 签名，留空则仅解码内容。')
                    }
                  >
                    <input
                      id="pb-tools-crypto-key"
                      className="pb-tools-input"
                      type="text"
                      placeholder={isAes ? t('输入 AES 密钥') : t('输入 HS256 密钥')}
                      autoComplete="off"
                      autoCapitalize="off"
                      autoCorrect="off"
                      spellCheck={false}
                      value={key}
                      onChange={(event) => setKey(event.target.value)}
                      disabled={busy}
                    />
                  </ToolsField>
                  {isJwt && (
                    <ToolsField
                      htmlFor="pb-tools-crypto-expires"
                      label={t('有效期（秒）')}
                      className="pb-crypto-expires-field"
                      hint={t('0 或留空表示不过期；仅生成 Token 时生效')}
                    >
                      <input
                        id="pb-tools-crypto-expires"
                        className="pb-tools-input pb-tools-mono-input"
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={31536000}
                        step={1}
                        placeholder={t('0 表示不过期')}
                        value={expires}
                        onChange={(event) => setExpires(event.target.value)}
                        disabled={busy}
                      />
                    </ToolsField>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="pb-crypto-action-zone">
            <div className="pb-crypto-actions">
              {isUuid ? (
                <button
                  id="pb-tools-crypto-uuid"
                  type="button"
                  className="pb-btn pb-btn-primary pb-tools-btn pb-crypto-action-btn"
                  disabled={busy}
                  aria-busy={loading === 'uuid'}
                  onClick={() => void generateUuids()}
                >
                  {loading === 'uuid' ? <ToolsSpinner small /> : <Icon name="plus" size={15} />}
                  {loading === 'uuid' ? t('生成中…') : t('生成 UUID')}
                </button>
              ) : (
                <>
                  <button
                    id="pb-tools-crypto-encode"
                    type="button"
                    className="pb-btn pb-btn-primary pb-tools-btn pb-crypto-action-btn"
                    disabled={busy}
                    aria-busy={loading === 'encode'}
                    onClick={() => void runAction('encode')}
                  >
                    {loading === 'encode' ? (
                      <ToolsSpinner small />
                    ) : (
                      <Icon
                        name={cryptoType === 'jwt' ? 'key' : cryptoType === 'aes' ? 'shield' : 'zap'}
                        size={15}
                      />
                    )}
                    {loading === 'encode' ? t('处理中…') : t(encodeLabel)}
                  </button>
                  {canDecode && (
                    <button
                      id="pb-tools-crypto-decode"
                      type="button"
                      className="pb-btn pb-btn-ghost pb-tools-btn pb-crypto-action-btn"
                      disabled={busy}
                      aria-busy={loading === 'decode'}
                      onClick={() => void runAction('decode')}
                    >
                      {loading === 'decode' ? (
                        <ToolsSpinner small />
                      ) : (
                        <Icon name={cryptoType === 'jwt' ? 'shield-check' : 'rotate-ccw'} size={15} />
                      )}
                      {loading === 'decode' ? t('处理中…') : t(decodeLabel)}
                    </button>
                  )}
                </>
              )}
              <span className="pb-crypto-actions-hint">{t(actionHint)}</span>
            </div>
            <div className="pb-crypto-boundary">
              <Icon name="shield-check" size={14} />
              <span>
                {t(
                  '加密工具只做本地数据处理：输入与密钥仅在本机内存中参与计算，不会上传，也不会写入配置文件或日志。',
                )}
              </span>
            </div>
          </div>
        </section>

        <section
          className="pb-card pb-tools-result pb-tools-tech-panel pb-crypto-panel pb-crypto-result-panel"
          data-crypto-result={resultState}
          aria-busy={loading !== null}
        >
          <div className="pb-crypto-panel-head">
            <div className="pb-crypto-panel-title">
              <span className="pb-crypto-panel-mark is-result" aria-hidden="true">
                <Icon name="chart-spline" size={17} />
              </span>
              <div className="pb-crypto-panel-heading">
                <span className="pb-tools-tech-eyebrow">
                  <i aria-hidden="true" />
                  RESULT / TELEMETRY
                </span>
                <h2>{t('运算结果')}</h2>
              </div>
            </div>
            <span className={cn('pb-crypto-status', `is-${resultState}`)}>
              <i aria-hidden="true" />
              {t(resultStateLabel)}
            </span>
          </div>

          <div className="pb-crypto-result-stage">
            <div className="pb-crypto-output-head">
              <div className="pb-crypto-output-title">
                <span className="pb-crypto-output-kicker">OUTPUT</span>
                <span className="pb-tools-label">{output ? t(outputLabel) : t('输出结果')}</span>
                {output && <span className="pb-tools-crypto-output-meta">{outputMeta}</span>}
              </div>
              <CopyButton
                id="pb-tools-crypto-copy"
                text={output}
                label={t('复制结果')}
                className="pb-tools-crypto-copy"
              />
            </div>

            <div className="pb-crypto-result-body" aria-live="polite">
              {loading ? (
                <div className="pb-crypto-loading" role="status">
                  <span className="pb-crypto-loading-orbit" aria-hidden="true">
                    <ToolsSpinner />
                  </span>
                  <strong>{t('正在本机运算…')}</strong>
                  <small>
                    {t('{action} · 输入与密钥不会离开内存', { action: t(loadingAction) })}
                  </small>
                  <span className="pb-crypto-progress" aria-hidden="true">
                    <i />
                  </span>
                </div>
              ) : error ? (
                <div className="pb-crypto-error-wrap">
                  <ToolsError message={t(error)} />
                  <span className="pb-crypto-error-foot">
                    <Icon name="shield-check" size={12} /> {t('错误仅显示在本机界面，不会上传或写入日志。')}
                  </span>
                </div>
              ) : output ? (
                <pre
                  id="pb-tools-crypto-output"
                  className="pb-tools-crypto-output"
                  tabIndex={0}
                  aria-label={t('{label}输出', { label: t(outputLabel) })}
                >
                  {output}
                </pre>
              ) : (
                <div className="pb-crypto-empty">
                  <span className="pb-crypto-empty-glyph" aria-hidden="true">
                    <Icon name={activeType.icon} size={22} />
                  </span>
                  <strong>{t('输出区待命')}</strong>
                  <p>{t('在左侧填写内容并执行操作，运算结果会出现在这里。')}</p>
                  <span className="pb-crypto-empty-flow" aria-hidden="true">
                    <span>INPUT</span>
                    <i />
                    <span>MEMORY</span>
                    <i />
                    <span>OUTPUT</span>
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="pb-crypto-result-foot">
            <span>
              <Icon name="cpu" size={12} /> {t('本机内存运算')}
            </span>
            <span>
              <Icon name="shield-check" size={12} /> {t('不写入配置 / 日志')}
            </span>
            <span>
              <Icon name="eye-off" size={12} /> {t('不上传')}
            </span>
          </div>
        </section>
      </div>
    </div>
  )
}
