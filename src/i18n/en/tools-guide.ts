/**
 * English dictionary — Network Tools shell + Toolbox guide + shared networktools helpers.
 *
 * Covers:
 *  - `src/views/NetworkToolsPage.tsx` (page header, 9 tabs, GuideTab, status strip,
 *    meta loading/fallback alerts, footnote)
 *  - `src/components/networktools/shared.tsx` (CopyButton labels, errorText fallbacks
 *    used by every tools tab, port-scan input validation)
 *  - `src/components/networktools/siteLogos.ts` (24 built-in site/logo names)
 *
 * Keys are normalised Chinese source strings (whitespace collapsed). `{name}`
 * placeholders are interpolated by the i18n core.
 */
const dict: Record<string, string> = {
  /* ───────────── page shell / header ───────────── */
  '网络工具': 'Network Tools',
  '网络诊断会访问目标地址或检测服务。加密工具仅在本机处理输入内容。':
    'Network checks contact the target or a diagnostic service. Crypto tools process input on this device.',
  '连接状态来自本机 P-BOX 核心': 'Connection status comes from the local P-BOX core',
  '本机直连 · 代理功能未启用': 'Local direct · Proxy off',
  '网络工具功能': 'Network tool tabs',
  '本机处理 · 数据不上传': 'Processed locally · No data uploaded',
  '正在加载常用端口与站点清单…': 'Loading common ports and site list…',
  '工具配置加载失败，已使用内置默认配置。常用端口与站点清单可能与本机引擎不一致。':
    "Couldn't load tool configuration. Using built-in defaults; common ports and site list may differ from the local engine.",
  '重新加载': 'Reload',
  '网络工具的诊断请求由本机 P-BOX 引擎发起或转发；工具输入与结果只保存在当前页面内存中，不会上传到远程服务器。仅对您拥有或已获授权的目标进行探测。':
    "Diagnostic requests are sent or relayed by the local P-BOX engine. Tool input and results are kept only in this page's memory and are never uploaded to remote servers. Only probe targets you own or are authorized to test.",

  /* ───────────── tab bar (labels + hover hints) ───────────── */
  '工具概览': 'Toolbox',
  '网络工具的能力与探测方式一览': 'Overview of network tools and how probes are routed',
  'IP 查询': 'IP Lookup',
  '查询当前出口与任意 IP 的归属、地区与运营商': 'Look up your current egress or any IP: ownership, region and ISP',
  'Ping 测试': 'Ping Test',
  'TCP / ICMP / HTTP 延迟与丢包测试': 'TCP / ICMP / HTTP latency and packet loss test',
  '端口扫描': 'Port Scan',
  '批量探测主机 TCP 端口开放状态': 'Probe open TCP ports on a host in bulk',
  '站点连通': 'Site Check',
  '检测国际、AI、国内站点，支持自建分组与站点': 'Check international, AI and China sites, with custom groups and sites',
  'DNS 泄漏检测': 'DNS Leak Test',
  '经当前 P-BOX 核心检测 DNS 解析是否泄漏': 'Check whether DNS queries leak through the current P-BOX core',
  '网络测速': 'Speed Test',
  '多源双向测速：延迟/抖动、下载/上传、实时仪表与历史':
    'Multi-source speed test: latency / jitter, download / upload, live gauge and history',
  '加密工具': 'Crypto Tools',
  'Base64 / URL / 哈希 / AES / JWT / UUID 本地工具': 'Local Base64 / URL / hash / AES / JWT / UUID tools',
  '证书检测': 'TLS Certificate',
  '读取并校验证书的有效期、SAN 与握手信息': 'Read and verify certificate validity, SANs and handshake details',

  /* ───────────── guide hero ───────────── */
  '把本机网络，': 'See your local network,',
  '看清楚。': 'clearly.',
  '网络工具把常用的本机网络诊断集中在一个工作台：查询出口与 IP 归属、测试延迟和端口、检查站点连通、DNS 泄漏与 TLS 证书，也提供不上传数据的本地加解密工具。':
    'Network Tools brings everyday diagnostics into one workbench: check your egress and IP ownership, test latency and ports, inspect site reachability, DNS leaks and TLS certificates, and use local crypto tools that never upload your data.',
  '本机直连探测': 'Local direct probes',
  '经当前节点探测': 'Probes via current node',
  '加密工具本机处理': 'Local crypto tools',
  '查询当前出口': 'Check current egress',
  '开始 Ping': 'Start ping',
  '当前已连接{node}：查询当前出口、DNS 泄漏检测与代理测速将经当前 P-BOX 节点。':
    'Connected{node}: egress lookup, DNS Leak Test and proxy speed test go through the current P-BOX node.',
  '当前未连接：IP 查询返回本机公网出口；DNS 泄漏检测与代理测速需先连接节点。':
    'Not connected: IP Lookup returns the local public IP; DNS Leak Test and proxy speed test require a connected node.',

  /* ───────────── guide: toolbox cards ───────────── */
  '工具速览': 'Tools at a glance',
  '个工具 · 点击卡片直接打开': ' tools · Click any card to open',
  '查看当前网络出口或任意 IP 的归属地、城市与运营商。':
    'Inspect your current egress or any IP: location, city and ISP.',
  '用 TCP、ICMP 或 HTTP 探测目标，查看每一跳延迟与丢包。':
    'Probe a target over TCP, ICMP or HTTP and see per-probe latency and packet loss.',
  '批量扫描主机 TCP 端口，快速识别开放、关闭与过滤状态。':
    'Scan TCP ports on a host in bulk and quickly spot open, closed and filtered ports.',
  '一键检查国际、AI 与国内站点，支持自建分组与站点。':
    'Check international, AI and China sites in one click, with custom groups and sites.',
  '通过 bash.ws 测试域名，确认 DNS 解析是否经当前节点发出。':
    'Use bash.ws test domains to confirm whether DNS queries go out through the current node.',
  'Ookla / Cloudflare / Fast.com 多源双向测速，支持直连与当前代理、多线程与时长、服务器选择、实时曲线动画和历史。':
    'Multi-source speed tests via Ookla, Cloudflare and Fast.com — direct or through the current proxy, with thread and duration controls, server selection, an animated live chart and history.',
  'Base64、URL、哈希、AES、JWT 与 UUID，仅在本机处理。':
    'Base64, URL, hashing, AES, JWT and UUID — all processed on this device.',
  '读取 TLS 证书主体、签发者、有效期、SAN 与握手参数。':
    'Read the TLS certificate subject, issuer, validity, SANs and handshake parameters.',
  '本机直连': 'Local direct',
  '经当前代理': 'Via proxy',
  '直连 / 代理': 'Direct / proxy',
  '仅本机': 'Local only',

  /* ───────────── guide: probe routing & notes ───────────── */
  '探测方式': 'How probes are routed',
  '请求从哪里发出，一目了然': 'See where every request starts',
  '本机网络直连': 'Direct from this device',
  '不经代理': 'No proxy',
  'Ping 测试、端口扫描、站点连通与证书检测从本机网络直连发起；未连接节点时，IP 查询也直接使用本机公网出口。查询任意 IP 的归属信息始终从本机直连发起。':
    'Ping Test, Port Scan, Site Check and TLS Certificate probes go out directly from this device. When no node is connected, IP Lookup also uses the local public IP. Ownership lookups for any IP always go direct from this device.',
  '经当前 P-BOX 代理 / 核心': 'Via the current P-BOX proxy / core',
  '需先连接节点': 'Requires a connected node',
  '已连接时，「查询当前出口」走当前节点；DNS 泄漏检测通过运行中的 P-BOX 核心 DNS 发起查询；代理测速经当前节点多线程下载与上传、测量延迟 / 抖动。未连接时，DNS 泄漏检测与代理测速会返回明确错误（可切换直连测速）。':
    'When connected, “Check current egress” uses the current node; DNS Leak Test queries through the running P-BOX core DNS; proxy speed tests download and upload with multiple threads through the current node and measure latency / jitter. When disconnected, DNS Leak Test and proxy speed test return a clear error (you can switch to a direct speed test).',
  '与 Web 端的分工': 'How this complements the web app',
  'DNS 提供商配置、DDNS 同步、SSL 证书签发仍由 Web 端提供；本机同步提供常用诊断与本地工具。':
    'DNS provider settings, DDNS sync and SSL certificate issuance stay in the web app; the desktop app provides everyday diagnostics and local tools.',
  '使用须知': 'Good to know',
  '仅扫描或探测您拥有、或已获得明确授权的目标；加密工具只做本地数据处理，请妥善保管密钥与明文，不要在不可信设备上保留敏感内容。':
    "Only scan or probe targets you own or have explicit permission to test. Crypto tools process data locally only; keep keys and plaintext safe, and don't leave sensitive content on untrusted devices.",

  /* ───────────── shared.tsx: CopyButton + errorText fallbacks ───────────── */
  '复制结果': 'Copy result',
  '复制 IP': 'Copy IP',
  '查询当前出口失败，请稍后重试。': 'Failed to check current egress. Please try again later.',
  'IP 查询失败，请检查地址格式后重试。': 'IP lookup failed. Check the address format and try again.',
  'Ping 测试失败，请稍后重试。': 'Ping test failed. Please try again later.',
  '端口扫描失败，请稍后重试。': 'Port scan failed. Please try again later.',
  '站点检测失败，请稍后重试。': 'Site check failed. Please try again later.',
  '保存分组失败，请稍后重试。': 'Failed to save group. Please try again later.',
  '图片处理失败，请更换图片后重试。': 'Could not process the image. Try a different image.',
  '保存站点失败，请稍后重试。': 'Failed to save site. Please try again later.',
  '恢复默认站点失败，请稍后重试。': 'Failed to restore default sites. Please try again later.',
  '删除失败，请稍后重试。': 'Delete failed. Please try again later.',
  'DNS 泄漏检测失败，请稍后重试。': 'DNS Leak Test failed. Please try again later.',
  '证书检测失败，请稍后重试。': 'TLS certificate check failed. Please try again later.',
  'JWT Token 生成失败，请稍后重试。': 'Failed to generate JWT token. Please try again later.',
  'JWT 验证或解码失败，请检查 Token 与密钥。': 'JWT verification or decoding failed. Check the token and key.',
  'AES 加密失败，请稍后重试。': 'AES encryption failed. Please try again later.',
  'AES 解密失败，请检查密钥与密文。': 'AES decryption failed. Check the key and ciphertext.',
  '哈希计算失败，请稍后重试。': 'Hash calculation failed. Please try again later.',
  'Base64 编码失败，请稍后重试。': 'Base64 encoding failed. Please try again later.',
  'URL 编码失败，请稍后重试。': 'URL encoding failed. Please try again later.',
  'Base64 解码失败，请检查输入。': 'Base64 decoding failed. Check your input.',
  'URL 解码失败，请检查输入。': 'URL decoding failed. Check your input.',
  'UUID 生成失败，请稍后重试。': 'UUID generation failed. Please try again later.',
  '加载测速配置失败，请稍后重试。': 'Failed to load speed test settings. Please try again later.',
  '无法加载 Ookla 服务器列表，请稍后重试。': 'Could not load the Ookla server list. Please try again later.',
  '加载历史记录失败，请稍后重试。': 'Failed to load history. Please try again later.',
  '停止测速失败，请稍后重试。': 'Failed to stop the speed test. Please try again later.',
  '获取测速进度失败，请稍后重试。': 'Failed to fetch speed test progress. Please try again later.',
  '启动测速失败，请稍后重试。': 'Failed to start the speed test. Please try again later.',
  '删除测速记录失败，请稍后重试。': 'Failed to delete the speed test record. Please try again later.',
  '清空历史记录失败，请稍后重试。': 'Failed to clear history. Please try again later.',

  /* ───────────── shared.tsx: parsePortsInput validation ───────────── */
  '请输入要扫描的端口，例如 80,443 或 1-1024。': 'Enter ports to scan, e.g. 80,443 or 1-1024.',
  '端口范围无效：{token}，请输入 1–65535 之间的端口。': 'Invalid port range: {token}. Enter a range within 1–65535.',
  '端口范围过大：{token}，请缩小范围（建议不超过 4096 个端口）。':
    'Port range too large: {token}. Narrow it down (we recommend at most 4,096 ports).',
  '端口格式无效：{token}，请输入数字端口或 80-90 形式的范围。':
    'Invalid port format: {token}. Enter a numeric port or a range like 80-90.',
  '端口超出范围：{token}，请输入 1–65535 之间的端口。': 'Port out of range: {token}. Enter a port within 1–65535.',
  '端口数量过多，请控制在 4096 个以内。': 'Too many ports. Keep the list to 4,096 or fewer.',

  /* ───────────── siteLogos.ts: 24 built-in logo / site names ───────────── */
  // International (10)
  'Google': 'Google',
  'YouTube': 'YouTube',
  'GitHub': 'GitHub',
  'X (Twitter)': 'X (Twitter)',
  'Facebook': 'Facebook',
  'Instagram': 'Instagram',
  'Telegram': 'Telegram',
  'Discord': 'Discord',
  'Netflix': 'Netflix',
  'Spotify': 'Spotify',
  // AI services (5)
  'ChatGPT': 'ChatGPT',
  'Claude': 'Claude',
  'Gemini': 'Gemini',
  'Perplexity': 'Perplexity',
  'Coze': 'Coze',
  // China sites (9)
  '百度': 'Baidu',
  '淘宝': 'Taobao',
  '京东': 'JD.com',
  '哔哩哔哩': 'Bilibili',
  '微博': 'Weibo',
  '知乎': 'Zhihu',
  '抖音': 'Douyin',
  '腾讯QQ': 'Tencent QQ',
  '微信': 'WeChat',

  /* ───────────── direct mode ───────────── */
  '当前核心运行在直连模式，不经过节点': 'The core is running in direct mode; traffic does not go through a node',
  '直连模式': 'Direct mode',
  '不经过当前节点': 'Without using the current node',
  '直连模式 · 不经过节点': 'Direct mode · No node',
  '当前核心运行在直连模式：出口查询与代理测速走直连，不经过当前节点；DNS 泄漏检测需先切换到规则或全局代理模式。':
    'The core is running in direct mode: egress checks and speed tests go direct without using the current node. Switch to Rule or Global mode before running a DNS leak test.',
  '直连出口': 'Direct egress',
  '当前模式不可用': 'Unavailable in current mode',
  '直连模式下，Ping 测试、端口扫描、站点连通、证书检测与 IP 查询都从本机网络直连发起，不经过当前节点。':
    'In direct mode, Ping Test, Port Scan, Site Check, TLS Certificate and IP Lookup all originate directly from this device without using the current node.',
  '当前不可用': 'Unavailable now',
  '当前核心运行在直连模式，不经过节点：DNS 泄漏检测暂不可用；出口查询与网络测速请使用直连。切换到规则或全局代理模式后可经当前节点检测。':
    'The core is running in direct mode without a node: DNS Leak Test is unavailable for now; use Direct for egress lookups and speed tests. Switch to Rule or Global mode to route checks through the current node.',
}

export default dict
