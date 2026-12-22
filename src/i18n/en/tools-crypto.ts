/**
 * English dictionary — Crypto Tools (`CryptoTab.tsx`, LOCAL CRYPTO WORKBENCH).
 *
 * Keys are normalised Chinese source strings from the component (whitespace
 * collapsed). Brand / algorithm names (Base64, URL, MD5, SHA-256, AES-256-GCM,
 * JWT, UUID) and the technical instrument labels stay as-is in the component.
 *
 * Covers: hero copy / status pills, 7-algorithm hints, encode/decode labels,
 * input specs (labels, placeholders, hints), key + JWT expiry fields, UUID
 * count, validation + API fallback errors, loading/empty/result states,
 * output metadata, aria labels and privacy footers.
 */
const dict: Record<string, string> = {
  /* ───────────── hero / stage ───────────── */
  '本地加密实验台': 'Local encryption workbench',
  'Base64、URL、哈希、AES-256-GCM、JWT、UUID 本地运算；纯内存处理，不上传、不落盘。':
    'Base64, URL, hashing, AES-256-GCM, JWT and UUID — all computed locally. Data stays in memory: never uploaded, never written to disk.',
  '本机运算': 'Local compute',
  '运算中': 'Computing',
  '当前算法': 'Active algorithm',
  '支持 {n} 种': '{n} algorithms',
  '安全边界 · 输入与密钥仅在本机内存参与运算，不写入配置 / 日志，也不会上传。':
    'Security boundary · Input and keys are processed in local memory only — never written to config or logs, never uploaded.',

  /* ───────────── algorithm hints ───────────── */
  'Base64 编解码：适合传输与展示文本，不是加密算法。':
    'Base64 encoding: for moving and displaying text — not an encryption algorithm.',
  'URL 百分号编解码：处理链接、查询参数与中文文本。':
    'URL percent-encoding: for links, query parameters and non-ASCII text.',
  'MD5 摘要：输出 32 位十六进制字符串，仅用于校验，不适合存放密码。':
    'MD5 digest: outputs a 32-character hex string for verification only — not suitable for storing passwords.',
  'SHA-256 摘要：输出 64 位十六进制字符串，适合完整性校验。':
    'SHA-256 digest: outputs a 64-character hex string, suitable for integrity checks.',
  'AES-256-GCM 加解密：加密与解密需使用同一密钥，密文为标准 Base64。':
    'AES-256-GCM encryption: encryption and decryption require the same secret key; ciphertext is standard Base64.',
  'HS256 JWT：生成 Token 或验证签名并解码载荷。':
    'HS256 JWT: generate a token, or verify the signature and decode the payload.',
  '生成随机 UUID（v4），适合作为本地标识符。': 'Generate random UUIDs (v4), ideal for local identifiers.',

  /* ───────────── action buttons ───────────── */
  '编码': 'Encode',
  '解码': 'Decode',
  '计算哈希': 'Compute hash',
  '加密': 'Encrypt',
  '解密': 'Decrypt',
  '生成 Token': 'Generate token',
  '验证并解码': 'Verify & decode',
  '生成 UUID': 'Generate UUID',
  '生成中…': 'Generating…',
  '处理中…': 'Processing…',

  /* ───────────── Base64 input ───────────── */
  '原始文本': 'Plain text',
  '输入要编码的文本，例如 P-BOX 网络工具': 'Enter text to encode, e.g. PBox Network Tools',
  '点击「编码」将原始文本转为 Base64；点击「解码」会按 Base64 文本读取当前输入。':
    'Select Encode to convert plain text to Base64; select Decode to read the current input as Base64 text.',
  'Base64 文本（待解码）': 'Base64 text (to decode)',
  '粘贴 Base64 编码结果，例如 UEJveCDnvZHnu5zlt6Xlhbc=':
    'Paste Base64 output, e.g. UEJveCBOZXR3b3JrIFRvb2xz',
  '当前为解码模式：输入上一次编码得到的 Base64 文本，点击「解码」还原。':
    'Decode mode: enter the Base64 text from your last encoding and select Decode to restore it.',

  /* ───────────── URL input ───────────── */
  '输入要编码的文本，例如 https://example.com/路径?q=网络 工具':
    'Enter text to encode, e.g. https://example.com/path?q=network tools',
  '点击「编码」将文本转为 URL 百分号编码；点击「解码」会按编码文本读取当前输入。':
    'Select Encode to percent-encode the text for URLs; select Decode to read the current input as encoded text.',
  'URL 编码文本（待解码）': 'URL-encoded text (to decode)',
  '当前为解码模式：输入 URL 编码文本，点击「解码」还原为原文。':
    'Decode mode: enter URL-encoded text and select Decode to restore the original.',

  /* ───────────── MD5 / SHA-256 input ───────────── */
  '待计算文本': 'Text to hash',
  '输入要计算 MD5 的文本，例如 hello': 'Enter text to hash with MD5, e.g. hello',
  'MD5 按 UTF-8 编码计算，输出 32 位小写十六进制字符串。':
    'MD5 hashes the input as UTF-8 and outputs a 32-character lowercase hex string.',
  '输入要计算 SHA-256 的文本，例如 hello': 'Enter text to hash with SHA-256, e.g. hello',
  'SHA-256 按 UTF-8 编码计算，输出 64 位小写十六进制字符串。':
    'SHA-256 hashes the input as UTF-8 and outputs a 64-character lowercase hex string.',

  /* ───────────── AES input ───────────── */
  '待加密文本': 'Plaintext',
  '输入要加密的文本，密钥仅在本机内存中使用':
    'Enter plaintext. The secret key is used in local memory only.',
  '输入明文与密钥后点击「加密」，得到 Base64 密文；解密时粘贴密文并点击「解密」。':
    'Enter plaintext and a secret key, then select Encrypt to get Base64 ciphertext. To decrypt, paste the ciphertext and select Decrypt.',
  '待解密密文（Base64）': 'Ciphertext (Base64)',
  '粘贴 AES 加密输出的 Base64 密文': 'Paste the Base64 ciphertext produced by AES encryption',
  '当前为解密模式：粘贴上一次「加密」得到的 Base64 密文，并使用同一密钥。':
    'Decrypt mode: paste the Base64 ciphertext from your last encryption and use the same secret key.',
  '加密与解密需要使用同一个密钥；密钥仅用于本次本地处理，不会被保存。':
    'Encryption and decryption must use the same secret key. It is used for this local operation only and is never saved.',

  /* ───────────── JWT input ───────────── */
  'JWT Payload（JSON）': 'JWT payload (JSON)',
  '输入 JSON 对象；生成 Token 时自动加入 iat，有效期大于 0 时加入 exp。':
    'Enter a JSON object. iat is added automatically when generating a token; exp is added when the lifetime is greater than 0.',
  '粘贴要验证并解码的 JWT Token，例如 eyJhbGciOiJIUzI1NiIs…':
    'Paste the JWT to verify and decode, e.g. eyJhbGciOiJIUzI1NiIs…',
  '当前为解码模式：粘贴完整 JWT；填写密钥会校验 HS256 签名，留空则仅解码。':
    'Decode mode: paste a full JWT. Providing a secret verifies the HS256 signature; leave it blank to decode only.',
  'JWT 密钥': 'JWT secret',
  '生成 Token 需要密钥；解码时填写密钥会校验 HS256 签名，留空则仅解码内容。':
    'Generating a token requires a secret. Providing one when decoding checks the HS256 signature; leave it blank to decode only.',
  '输入 HS256 密钥': 'Enter the HS256 secret',
  '有效期（秒）': 'Lifetime (seconds)',
  '0 或留空表示不过期；仅生成 Token 时生效': '0 or blank means no expiry; only used when generating.',
  '0 表示不过期': '0 = no expiry',
  '输入内容': 'Input',

  /* ───────────── AES secret key ───────────── */
  '密钥': 'Secret key',
  '输入 AES 密钥': 'Enter the AES secret key',

  /* ───────────── UUID ───────────── */
  '生成数量': 'Number to generate',
  '一次最多生成 20 个，每行一个': 'Up to 20 per run, one per line',
  '1 – 20 / 次': '1 – 20 / run',

  /* ───────────── output titles / metadata ───────────── */
  '输出结果': 'Output result',
  'Base64 编码结果': 'Base64-encoded text',
  'Base64 解码结果': 'Decoded Base64 text',
  'URL 编码结果': 'URL-encoded text',
  'URL 解码结果': 'Decoded URL text',
  'MD5 哈希': 'MD5 hash',
  'SHA256 哈希': 'SHA-256 hash',
  'AES 加密密文（Base64）': 'AES ciphertext (Base64)',
  'AES 解密结果': 'AES plaintext',
  'JWT 解码结果': 'Decoded JWT claims',
  '生成的 UUID': 'Generated UUIDs',
  '{lines} 行 · {chars} 字符': '{lines} lines · {chars} chars',
  '{n} 字符': '{n} char|{n} chars',

  /* ───────────── result states ───────────── */
  '待运算': 'Ready',
  '已完成': 'Done',
  '待检查': 'Needs attention',

  /* ───────────── action hints ───────────── */
  '生成结果每行一个 UUID v4，仅在本机随机生成，不会上传或保存。':
    'Each generated line is one UUID v4, created randomly on this device only — never uploaded or stored.',
  '生成 Token：在上方 json 输入框填写载荷并输入 JWT 密钥；验证并解码：粘贴 Token 后点击对应按钮。':
    'Generate token: enter the payload in the JSON field above and provide a JWT secret. Verify & decode: paste a token and select the button.',
  '加密：输入明文与密钥后点击「加密」；解密：粘贴密文并点击「解密」。':
    'Encrypt: enter plaintext and a secret key, then select Encrypt. Decrypt: paste the ciphertext and select Decrypt.',
  '编码与解码共用输入框：点击哪个按钮，就按哪种方式处理当前内容。':
    'Encode and decode share one input — the button you select decides how the current text is processed.',
  '哈希按 UTF-8 计算，输入文本会原样参与摘要。':
    'Hashes use UTF-8; the input text is hashed exactly as entered.',

  /* ───────────── panels / copy / empty / loading ───────────── */
  '工具类型': 'Tool type',
  '输入 / 参数': 'Input / parameters',
  '仅本机处理': 'Local only',
  '运算结果': 'Result',
  '复制结果': 'Copy result',
  '正在本机运算…': 'Computing locally…',
  '{action} · 输入与密钥不会离开内存': '{action} · Input and keys never leave memory',
  '错误仅显示在本机界面，不会上传或写入日志。':
    'Errors are shown in this local interface only — never uploaded or written to logs.',
  '{label}输出': '{label}',
  '输出区待命': 'Waiting for output',
  '在左侧填写内容并执行操作，运算结果会出现在这里。':
    'Enter input and run an operation — the result will appear here.',
  '加密工具只做本地数据处理：输入与密钥仅在本机内存中参与计算，不会上传，也不会写入配置文件或日志。':
    'Crypto tools process data locally only. Input and secret keys are handled in local memory and are never uploaded or written to config files or logs.',

  /* ───────────── result footer ───────────── */
  '本机内存运算': 'Computed in local memory',
  '不写入配置 / 日志': 'Not written to config / logs',
  '不上传': 'Never uploaded',

  /* ───────────── client-side validation ───────────── */
  '请输入 JWT Payload（JSON 对象）。': 'Enter a JWT payload (a JSON object).',
  'JWT Payload 不是有效的 JSON，请检查括号与引号，例如 {"sub":"pbox","role":"admin"}。':
    'The JWT payload isn’t valid JSON. Check the braces and quotes, e.g. {"sub":"pbox","role":"admin"}.',
  'JWT Payload 必须是 JSON 对象，例如 {"sub":"pbox","role":"admin"}。':
    'The JWT payload must be a JSON object, e.g. {"sub":"pbox","role":"admin"}.',
  '请输入 JWT 密钥，用于 HS256 签名。': 'Enter a JWT secret for HS256 signing.',
  '有效期需为 0–31536000 之间的整数秒（0 表示不过期）。':
    'Lifetime must be a whole number of seconds from 0 to 31536000 (0 means no expiry).',
  '请输入要解码的 JWT Token。': 'Enter a JWT token to decode.',
  'JWT 解码失败：未返回载荷内容。': 'JWT decode failed: no payload was returned.',
  '请输入要加密的文本。': 'Enter text to encrypt.',
  '请输入要解密的密文。': 'Enter ciphertext to decrypt.',
  '请输入 AES 密钥。': 'Enter an AES secret key.',
  '请输入要计算哈希的文本。': 'Enter text to hash.',
  '请输入要编码的文本。': 'Enter text to encode.',
  '请输入要解码的 Base64 文本。': 'Enter Base64 text to decode.',
  '请输入要解码的 URL 编码文本。': 'Enter URL-encoded text to decode.',
  '生成数量需为 1–20 之间的整数。': 'Enter a whole number from 1 to 20.',
  'UUID 生成失败：未返回结果。': 'UUID generation failed: no result was returned.',

  /* ───────────── API failure fallbacks ───────────── */
  'JWT Token 生成失败，请稍后重试。': 'Couldn’t generate the JWT token. Please try again later.',
  'JWT 验证或解码失败，请检查 Token 与密钥。':
    'JWT verification or decoding failed. Check the token and secret.',
  'AES 加密失败，请稍后重试。': 'AES encryption failed. Please try again later.',
  'AES 解密失败，请检查密钥与密文。': 'AES decryption failed. Check the secret key and ciphertext.',
  '哈希计算失败，请稍后重试。': 'Hash calculation failed. Please try again later.',
  'Base64 编码失败，请稍后重试。': 'Base64 encoding failed. Please try again later.',
  'URL 编码失败，请稍后重试。': 'URL encoding failed. Please try again later.',
  'Base64 解码失败，请检查输入。': 'Base64 decoding failed. Check your input.',
  'URL 解码失败，请检查输入。': 'URL decoding failed. Check your input.',
  'UUID 生成失败，请稍后重试。': 'UUID generation failed. Please try again later.',
  '粘贴 URL 编码结果，例如 https%3A%2F%2Fexample.com%2F': 'Paste URL-encoded text, e.g. https%3A%2F%2Fexample.com%2F',
}

export default dict
