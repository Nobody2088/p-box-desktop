/**
 * English dictionary for the network probes domain (IP Lookup / Ping / Port Scan).
 * Owned by the probes i18n pass; loaded automatically by `import.meta.glob`.
 * Keys are the exact Chinese source strings used in ProbeTabs.tsx.
 */
const dict: Record<string, string> = {
  /* ── shared probe vocabulary ─────────────────────────────────────────── */
  '状态': 'Status',
  '端口': 'Port',
  '服务': 'Service',
  '成功': 'Success',
  '超时': 'Timeout',
  '失败': 'Failed',
  '秒': 's',
  '关闭': 'Closed',
  '开放': 'Open',
  '耗时': 'Elapsed',
  '个': 'probe|probes',
  '个主机': 'host|hosts',
  '个端口': 'port|ports',
  '个目标': 'target|targets',
  '个命中': 'hit|hits',
  '个开放': 'open',

  /* ── IP Lookup · hero ────────────────────────────────────────────────── */
  '未知位置': 'Unknown location',
  '定位中…': 'Locating…',
  '归属区域': 'Region',
  '解析中': 'Resolving',
  '出口属性': 'Egress type',
  '代理出口': 'Proxy egress',
  '本机直连': 'Local direct',
  '本机直连出口': 'Local direct egress',
  'IP 归属情报': 'IP attribution intel',
  '读取当前网络出口或任意 IP 的地理归属、运营商与出口属性；当前出口经节点解析，任意 IP 查询始终从本机直连发起。':
    'Read geolocation, ISP, and egress attributes for the current exit or any IP. The current exit is resolved through your node; arbitrary IP lookups always originate directly from this device.',
  '当前读数': 'Current reading',
  '实时读数': 'Live reading',
  '正在解析当前出口的地理位置…': 'Resolving the current egress location…',
  '未获取到归属信息，请检查输入后重试': 'No attribution data returned. Check the input and try again.',
  '等待查询当前出口': 'Waiting to resolve the current egress',
  '正在读取当前出口': 'Reading current egress',
  '正在解析 {target}': 'Resolving {target}',
  '查询失败 · 可修正后重试': 'Lookup failed · fix and retry',
  '等待查询 · 自动读取当前出口': 'Ready · current egress loads automatically',
  '归属查询不经代理': 'Lookup bypasses proxy',
  '查询中': 'Looking up',
  '已解析': 'Resolved',
  '查询失败': 'Lookup failed',
  '待查询': 'Ready',
  '中国大陆 IP': 'China mainland IP',
  '非中国大陆 IP': 'Non-mainland China IP',
  '境外 IP': 'Outside mainland China',
  '正在解析归属与运营商信息…': 'Resolving attribution and ISP details…',
  '本次查询未返回归属信息': 'No attribution data returned for this lookup',
  '查询结果的国家、地区、运营商与归属属性会展示在这里。':
    'Country, region, ISP, and attribution for the lookup will appear here.',
  '正在解析归属信息': 'Resolving attribution',
  '等待查询': 'Ready',

  /* ── IP Lookup · query console ───────────────────────────────────────── */
  '查询控制台': 'Query console',
  '输入任意 IPv4 / IPv6 地址解析归属，或一键读取当前网络出口。':
    'Enter any IPv4 / IPv6 address to resolve attribution, or read the current egress in one click.',
  '支持 IPv4 / IPv6': 'IPv4 / IPv6 supported',
  '要查询的 IP 地址': 'IP address to look up',
  '输入 IP，例如 8.8.8.8；留空查询当前出口': 'Enter an IP, e.g. 8.8.8.8; leave blank for current egress',
  '清空 IP 输入': 'Clear IP input',
  '查询': 'Look up',
  '查询当前出口': 'Look up current egress',
  '已连接时「查询当前出口」走当前节点，未连接时为本机公网出口；查询任意 IP 的归属信息始终从本机直连发起。':
    'When connected, "Look up current egress" uses the current node; when disconnected, it uses this device\'s public IP. Attribution lookups for any IP always go directly from this device.',
  'IP 示例': 'IP examples',
  '示例': 'Examples',
  '输入一个 IP 地址并点击「查询」，或直接查询当前网络出口。':
    'Enter an IP address and click "Look up", or look up the current network egress directly.',

  /* ── IP Lookup · attribution details ─────────────────────────────────── */
  '国家 / 地区': 'Country / region',
  '省 / 州': 'State / province',
  '城市': 'City',
  '区县': 'District',
  '运营商 / ISP': 'ISP',
  'IP 归属': 'IP classification',
  '归属详情': 'Attribution details',
  '复制 IP': 'Copy IP',
  '请检查 IP 地址格式后重试；当前出口查询依赖本机 P-BOX 引擎。':
    'Check the IP address format and try again; current-egress lookup depends on the local P-BOX engine.',
  '归属信息仅保存在当前页面内存，不上传服务器。':
    'Attribution is held in page memory only and is never uploaded.',
  '出口路径：{path}': 'Egress path: {path}',
  '经当前 P-BOX 节点': 'via current P-BOX node',
  '查询当前出口失败，请稍后重试。': 'Could not read the current egress. Please try again later.',
  'IP 查询失败，请检查地址格式后重试。': 'IP lookup failed. Check the address and try again.',

  /* ── Ping · hero / waveform ──────────────────────────────────────────── */
  '实时延迟探测': 'Live latency probe',
  '从本机直连探测目标主机的可达性与响应时间；逐次记录 RTT、丢包与响应地址，支持 TCP、ICMP 与 HTTP。':
    'Probe target reachability and response time directly from this device. Records RTT, packet loss, and responding addresses per probe; supports TCP, ICMP, and HTTP.',
  '平均 RTT': 'Avg RTT',
  '实时 RTT': 'Live RTT',
  '最新': 'Latest',
  '采集中…': 'Sampling…',
  '等待探测': 'Ready to probe',
  '待探测': 'Ready',
  '探测中': 'Probing',
  '探测失败': 'Probe failed',
  '部分丢包': 'Partial packet loss',
  '探测完成': 'Probe complete',
  '{n} 次探测': '{n} probe|{n} probes',
  'ICMP 不使用端口': 'ICMP does not use a port',
  '不经过代理': 'Bypasses proxy',
  '已发送': 'Sent',
  '丢包率': 'Packet loss',
  '平均延迟': 'Avg latency',
  '响应波形：等待探测': 'RTT waveform: waiting for probes',
  '响应波形：共 {n} 次探测': 'RTT waveform: {n} probe|RTT waveform: {n} probes',
  '成功 {n} 次': '{n} succeeded',
  '最高 {max} ms': 'peak {max} ms',
  'TCP 连接探测，适合检测端口可达性与连接耗时': 'TCP connection probe for reachability and connection latency',
  '系统 ICMP Echo，部分系统或网络可能限制 ICMP': 'System ICMP Echo; some systems or networks may restrict ICMP',
  'HTTP(S) 请求探测，默认使用 HTTPS 443 端口': 'HTTP(S) request probe; uses HTTPS port 443 by default',
  '{type} 探测': '{type} probe',
  '端口 {port}': 'Port {port}',
  '解析到 {ip}': 'Resolved to {ip}',
  '总耗时 {elapsed}': 'Elapsed {elapsed}',
  '正在探测 {host} · {type} · {count} 次探测': 'Probing {host} · {type} · {count} probes',
  '本次探测未返回响应数据': 'No response data returned for this probe',
  '逐次响应、延迟与丢包统计会在这里汇总。':
    'Per-probe responses, latency, and packet-loss stats will be summarized here.',

  /* ── Ping · parameters ───────────────────────────────────────────────── */
  '探测参数': 'Probe parameters',
  '选择探测协议并配置目标、端口与采样节奏；参数在启动时校验。':
    'Choose a probe protocol and configure the target, port, and sampling cadence. Parameters are validated when you start.',
  '探测协议': 'Probe protocol',
  '目标主机': 'Target host',
  '支持域名与 IPv4 地址，例如 www.baidu.com 或 127.0.0.1':
    'Domain names and IPv4 addresses, e.g. www.baidu.com or 127.0.0.1',
  '例如 www.baidu.com 或 127.0.0.1': 'e.g. www.baidu.com or 127.0.0.1',
  'TCP / HTTP 默认 443': 'TCP / HTTP default to 443',
  'TCP / HTTP 探测端口': 'TCP / HTTP probe port',
  '次数': 'Count',
  '1–10 次': '1–10',
  '1–10 秒': '1–10 s',
  '间隔': 'Interval',
  '0–2 秒': '0–2 s',
  'Ping 中…': 'Pinging…',
  '开始 Ping': 'Start ping',
  'ICMP 不使用端口，忽略端口设置。': 'ICMP does not use a port; the port setting is ignored.',
  'TCP / HTTP 默认 443；HTTP 走 HTTPS。': 'TCP / HTTP default to 443; HTTP uses HTTPS.',
  '次数 1–10，超时 1–10 秒，间隔 0–2 秒。': 'Count 1–10, timeout 1–10 s, interval 0–2 s.',
  '请输入要 Ping 的目标主机，例如 www.baidu.com 或 127.0.0.1。':
    'Enter a target host to ping, e.g. www.baidu.com or 127.0.0.1.',
  '端口需为 1–65535 之间的整数。': 'Port must be an integer between 1 and 65535.',
  '探测次数需为 1–10 之间的整数。': 'Probe count must be an integer between 1 and 10.',
  '超时时间需为 1–10 秒。': 'Timeout must be between 1 and 10 seconds.',
  '探测间隔需为 0–2 秒。': 'Interval must be between 0 and 2 seconds.',
  'Ping 测试失败，请稍后重试。': 'Ping test failed. Please try again later.',
  'ICMP 依赖系统 ping 能力，可能因权限或网络限制不可用；可改用 TCP 或 HTTP 类型继续测试。':
    'ICMP relies on the system ping utility and may be blocked by permissions or network restrictions. Try TCP or HTTP instead.',

  /* ── Ping · result details ───────────────────────────────────────────── */
  '响应详情': 'Response details',
  '全部响应': 'All responded',
  '部分响应': 'Partial response',
  '无响应': 'No response',
  '采集中': 'Sampling',
  '发送': 'Sent',
  '接收': 'Received',
  '最小延迟': 'Min latency',
  '最大延迟': 'Max latency',
  'ICMP 未收到响应：可能被系统权限或网络策略限制，也可能是目标不可达。可改用 TCP 或 HTTP 重试。':
    'No ICMP response. System permissions or network policy may block it, or the target may be unreachable. Retry with TCP or HTTP.',
  '目标没有响应：请确认主机可达、端口已开放，或适当调大超时时间。':
    'No response from the target. Confirm the host is reachable and the port is open, or increase the timeout.',
  '序号': 'Seq',
  '地址 / TTL 或错误': 'Address / TTL or error',
  '没有返回探测记录。': 'No probe records returned.',
  '正在采集响应…': 'Collecting responses…',
  '{host} · {type} · {count} 次探测，结果会逐次填入下方详情':
    '{host} · {type} · {count} probes; results will stream into the details below',
  '设置目标主机与探测参数后开始 Ping，响应波形与逐次结果会显示在这里。':
    'Set a target host and probe parameters, then start a ping. The response waveform and per-probe results will appear here.',
  '本次探测未返回结果': 'No results returned for this probe',
  '请查看上方错误提示，调整主机、端口或超时设置后重试。':
    'Check the error above, then adjust the host, port, or timeout and try again.',
  '未设置目标': 'No target set',

  /* ── Port Scan · hero / radar ────────────────────────────────────────── */
  '端口扫描失败，请稍后重试。': 'Port scan failed. Please try again later.',
  '端口侦察雷达': 'Port recon radar',
  '对自有或已获授权的目标主机发起 TCP 端口侦察，识别开放、关闭与过滤状态，并匹配常见服务。':
    'Run TCP port reconnaissance against hosts you own or are authorized to test. Identify open, closed, and filtered ports and match common services.',
  '开放端口数': 'Open ports',
  '扫描中': 'Scanning',
  '发现开放端口': 'Open ports found',
  '未发现开放': 'No open ports',
  '扫描失败': 'Scan failed',
  '待扫描': 'Ready',
  '等待输入目标主机': 'Waiting for target hosts',
  '扫描中…': 'Scanning…',
  '开始扫描': 'Start scan',
  '等待扫描': 'Ready to scan',
  '{n} 个主机': '{n} host|{n} hosts',
  '{n} 个端口': '{n} port|{n} ports',
  '已扫 {n} 个端口': 'Scanned {n} port|Scanned {n} ports',
  '{summary} · 耗时 {elapsed}': '{summary} · Elapsed {elapsed}',
  '超时 {sec} 秒': 'Timeout {sec} s',
  '仅限授权目标': 'Authorized targets only',
  '已扫端口': 'Ports scanned',
  '主机数': 'Hosts',
  '过滤数': 'Filtered',
  '扫描参数': 'Scan parameters',
  '指定目标主机、端口清单与连接超时；多个目标用换行或逗号分隔，端口支持区间。':
    'Set target hosts, the port list, and connection timeout. Separate multiple targets with newlines or commas; port ranges are supported.',
  '仅限自有 / 授权目标': 'Owned / authorized targets only',
  '逗号 / 换行分隔多个': 'Separate with commas or newlines',
  '支持域名与 IP，例如 example.com 或 127.0.0.1':
    'Domains and IPs, e.g. example.com or 127.0.0.1',
  'example.com 或 127.0.0.1，可逗号/换行分隔多个':
    'example.com or 127.0.0.1; separate multiple with commas or newlines',
  '单个端口或范围': 'Single port or range',
  '例如 80,443,8000-8100': 'e.g. 80,443,8000-8100',
  '80,443 或 1-1024': '80,443 or 1-1024',
  '本次范围': 'Current scope',
  '启动前会校验主机与端口格式': 'Host and port format are validated before starting',
  '常用端口': 'Common ports',
  '点击添加或移除 · 已选 {n}': 'Click to add or remove · {n} selected',
  '填入常用端口': 'Fill common ports',
  '常用端口快捷选择': 'Quick common-port selection',
  '仅用于扫描你自己拥有或已获得授权的目标。扫描从本机网络直连发起。':
    'Use only on targets you own or are authorized to scan. Scans originate directly from this device.',
  '请输入要扫描的主机，例如 example.com 或 127.0.0.1，可逗号或换行分隔多个。':
    'Enter hosts to scan, e.g. example.com or 127.0.0.1. Separate multiple hosts with commas or newlines.',
  '正在扫描 {hosts} · {ports} · 超时 {timeout} 秒':
    'Scanning {hosts} · {ports} · timeout {timeout} s',
  '本次扫描未返回端口结果': 'No port results returned for this scan',
  '按主机分组的端口状态、服务与耗时明细会在这里展示。':
    'Port status, service, and timing details grouped by host will appear here.',
  '扫描结果': 'Scan results',
  '发现 {n} 个开放端口': 'Found {n} open port|Found {n} open ports',
  '未发现开放端口': 'No open ports found',
  '端口数': 'Ports',
  '超时 / 过滤': 'Timeout / filtered',
  '没有返回主机结果': 'No host results returned',
  '请确认目标主机可解析，或调大超时时间后重试。':
    'Confirm the target host resolves, or increase the timeout and try again.',
  '开放 {n}': 'Open {n}',
  '关闭 {n}': 'Closed {n}',
  '过滤 {n}': 'Filtered {n}',
  '该主机没有返回端口结果。': 'This host returned no port results.',
  '超时（过滤）': 'Timed out (filtered)',
  '正在扫描端口…': 'Scanning ports…',
  '填写目标主机与端口后开始扫描，各主机的开放、关闭与过滤端口会在这里分组展示。':
    'Enter target hosts and ports, then start a scan. Open, closed, and filtered ports will be grouped by host here.',
  '本次扫描未返回结果': 'No results returned for this scan',
  '请查看上方错误提示，确认目标主机可解析并适当调大超时时间后重试。':
    'Check the error above, confirm the target host resolves, and increase the timeout before retrying.',

  /* ── direct mode ─────────────────────────────────────────────────────── */
  '读取本机网络的公网出口与任意 IP 的地理归属、运营商与出口属性；直连模式下当前出口与任意 IP 查询均从本机直连发起。':
    "Read this device's public egress and the geolocation, ISP and egress attributes of any IP. In direct mode, both current egress and arbitrary IP lookups originate directly from this device.",
  '核心运行在直连模式：「查询当前出口」直接使用本机公网出口，不经过当前节点；查询任意 IP 的归属信息也从本机直连发起。':
    "The core is running in direct mode: Look up current egress uses this device's public IP without going through the current node; attribution lookups for any IP also go directly from this device.",
  '经当前代理': 'Via current proxy',
}

export default dict
