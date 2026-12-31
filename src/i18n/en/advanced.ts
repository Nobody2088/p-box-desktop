/**
 * English dictionary for the Advanced proxy page (DNS settings / core
 * management / connection monitor / proxy settings) and its shared helpers.
 * Keys are normalised Chinese source strings; `{name}` placeholders are
 * interpolated by the i18n core.
 */
const dict: Record<string, string> = {
  // ── page shell ────────────────────────────────────────────────────────────
  '高级代理': 'Advanced proxy',
  '高级代理功能': 'Advanced proxy features',
  '管理本机 DNS、代理核心、活动连接和运行参数。':
    'Manage local DNS, the proxy core, active connections, and runtime parameters.',
  'DNS 设置': 'DNS settings',
  '自定义 DNS、FakeIP、监听与解析测试': 'Custom DNS, FakeIP, listener, and resolve tests',
  '核心管理': 'Core management',
  'P-BOX 魔改 sing-box 的来源、版本与路径': 'Source, version, and path of the P-BOX modified sing-box',
  '连接监控': 'Connection monitor',
  '实时活动连接与断开操作': 'Live active connections and disconnect controls',
  '代理设置': 'Proxy settings',
  '日志级别、TUN 协议栈与当前配置': 'Log level, TUN stack, and current configuration',
  '本机执行 · 仅 127.0.0.1 回环 API': 'Runs locally · loopback API on 127.0.0.1 only',
  '高级代理功能全部由随包的 P-BOX 魔改 sing-box 本机核心执行：DNS 修改会写入本机配置，核心随 P-BOX 桌面端应用内置发布，连接列表来自本机核心的':
    'All advanced proxy features run on the bundled P-BOX modified sing-box local core: DNS changes are written to the local config, the core ships with the P-BOX desktop app, and the connection list comes from the local core’s',
  '接口。数据与设置只保存在这台电脑上，不会上传到远程服务器。':
    'endpoint. Data and settings stay on this computer and are never uploaded to remote servers.',
  '当前标签：{label} — {hint}。': 'Current tab: {label} — {hint}.',

  // ── shared helpers ────────────────────────────────────────────────────────
  '未知错误，请稍后重试': 'Unknown error. Please try again later.',
  '当前系统不允许访问剪贴板': 'Clipboard access is not allowed on this system',
  '已复制{label}': 'Copied {label}',
  '{label}已复制': '{label} copied',
  '复制{label}': 'Copy {label}',
  '已保存': 'saved',

  // ── core management ───────────────────────────────────────────────────────
  '标准 Clash 兼容控制接口': 'Standard Clash-compatible control API',
  '桌面端通过本机控制接口读取代理组、分流规则与活动连接。':
    'The desktop app reads proxy groups, routing rules, and active connections through the local control API.',
  'P-BOX 魔改扩展': 'P-BOX modifications',
  'DNS 查询与解析测试、流量与规则统计、规则开关与连接控制等桌面端集成能力。':
    'Desktop integrations: DNS lookups and resolve tests, traffic and rule stats, rule toggles, and connection controls.',
  '随桌面端打包': 'Bundled with the desktop app',
  '核心随 P-BOX 桌面端应用一同发布，不经过官方 GitHub 下载或替换。':
    'The core ships with the P-BOX desktop app; it is never downloaded from or replaced via official GitHub.',
  '核心信息已刷新': 'Core info refreshed',
  '已重新读取本机 P-BOX 魔改 sing-box 的版本与路径':
    'Re-read the version and path of the local P-BOX modified sing-box',
  '刷新核心信息失败': 'Failed to refresh core info',
  '正在读取本机核心信息…': 'Reading local core info…',
  '无法读取核心信息': 'Unable to read core info',
  '尚未读取到本机核心信息': 'No local core info yet',
  '{error}。请确认本机引擎正在运行后重试。':
    '{error}. Make sure the local engine is running, then try again.',
  '未读取到 P-BOX 魔改 sing-box 的核心信息': 'Could not read info for the P-BOX modified sing-box core',
  '本机引擎没有返回内置核心信息，请重试或确认本机引擎正在运行。':
    'The local engine did not return bundled core info. Try again or make sure the local engine is running.',
  '{error}。以下为上次读取的核心信息，可能不是最新状态。':
    '{error}. Showing the last core info read; it may be out of date.',
  '当前核心': 'Current core',
  '{state} · P-BOX 魔改': '{state} · P-BOX modified',
  '核心正在运行': 'Core running',
  '核心已停止': 'Core stopped',
  '已就绪': 'Ready',
  '未检测到核心文件': 'Core binary not found',
  '核心形态': 'Core build',
  '随包内置': 'Bundled',
  '未检测到': 'Not detected',
  'P-BOX Web 魔改版 · 非官方上游': 'P-BOX Web modified build · Not an official upstream',
  'P-BOX 桌面端内置核心': 'Core bundled with P-BOX desktop',
  '运行平台': 'Platform',
  '更新方式': 'Updates',
  '随应用发布': 'Ships with app',
  '不提供官方下载 / 替换': 'No official download or replacement',
  '随 P-BOX 桌面端内置的 Web 端魔改 sing-box 核心；当前仅此一个核心，不支持切换，也不从官方上游下载或替换。':
    'The Web-modified sing-box core bundled with P-BOX desktop. It is the only core available: switching, official upstream downloads, and replacement are not supported.',
  'P-BOX Web 魔改版': 'P-BOX Web modified',
  '重新读取本机核心信息（仅访问本机引擎，不访问网络）':
    'Re-read local core info (local engine only; no network access)',
  '刷新中…': 'Refreshing…',
  '刷新信息': 'Refresh info',
  '当前版本': 'Current version',
  '未读取到': 'Not available',
  '随包内置版本': 'Bundled version',
  '随 P-BOX 桌面端应用一同发布': 'Ships with the P-BOX desktop app',
  '{platform} · 核心与当前系统架构匹配': '{platform} · Core matches the current system architecture',
  '正在读取平台信息…': 'Reading platform info…',
  '可执行文件': 'Executable',
  'P-BOX 魔改 sing-box 可执行文件路径': 'P-BOX modified sing-box executable path',
  '随包路径': 'Bundled path',
  'P-BOX 魔改 sing-box 随包路径': 'P-BOX modified sing-box bundled path',
  '核心来源：': 'Core source:',
  '{source}。非官方上游，随应用打包；不支持替换为官方 sing-box。':
    ' {source}. Not an official upstream build; bundled with the app. Replacing it with official sing-box is not supported.',
  'P-BOX 魔改核心集成': 'P-BOX modified core integrations',
  '随应用内置，不提供从官方 GitHub 下载 / 替换':
    'Bundled with the app; no downloads or replacements from official GitHub',
  '（避免误换成非魔改版）；核心更新随 P-BOX 桌面端应用发布。':
    ' (so it is never swapped for an unmodified build). Core updates ship with P-BOX desktop releases.',
  'P-BOX 桌面端只内置这一份 P-BOX 魔改 sing-box 核心。核心文件只保存在本机应用数据目录，本页信息仅由本机引擎读取，不会访问网络或上传任何数据。':
    'P-BOX desktop bundles only this one P-BOX modified sing-box core. Its files stay in the local app data directory; this page only reads from the local engine and never accesses the network or uploads data.',
  '本页信息读取于 {time}。': 'This page was read at {time}.',

  // ── connection monitor ────────────────────────────────────────────────────
  '规则模式': 'Rule mode',
  '全局模式': 'Global mode',
  '直连模式': 'Direct mode',
  '活动连接': 'Active connections',
  '累计下载': 'Total download',
  '累计上传': 'Total upload',
  '本次运行 · 核心累计': 'This run · core total',
  '当前节点': 'Current node',
  '未选择节点': 'No node selected',
  '连接后可查看活动连接': 'Connect to view active connections',
  '实时 · 每 2 秒': 'Live · every 2 s',
  '自动刷新已暂停': 'Auto-refresh paused',
  '已断开该连接': 'Connection closed',
  '已断开全部活动连接': 'All active connections closed',
  '当前活动连接已清空；代理保持运行，节点与分流规则未改动':
    'Active connections cleared; the proxy keeps running and nodes and routing rules are unchanged',
  '刷新活动连接失败': 'Failed to refresh active connections',
  '上次': 'the last update',
  '{error}。当前显示的是 {time} 的连接快照{tail}':
    '{error}. Showing the connection snapshot from {time}{tail}',
  '；自动刷新会在下个周期重试。': '; auto-refresh will retry on the next cycle.',
  '；自动刷新已暂停，可手动刷新。': '; auto-refresh is paused, so refresh manually.',
  '来自本机核心 Clash API /connections 的活动快照；默认每 2 秒自动刷新。断开连接只结束现有会话，不会关闭代理或修改节点、规则。':
    'Live snapshot from the local core’s Clash API /connections endpoint; refreshes automatically every 2 seconds by default. Closing a connection ends that session only and does not stop the proxy or change nodes or rules.',
  '实时 · 2s': 'Live · 2s',
  '已暂停': 'Paused',
  '暂停每 2 秒的自动刷新': 'Pause the 2-second auto-refresh',
  '恢复每 2 秒自动刷新并立即刷新一次': 'Resume 2-second auto-refresh and refresh now',
  '暂停自动刷新': 'Pause auto-refresh',
  '继续自动刷新': 'Resume auto-refresh',
  '立即读取一次活动连接快照': 'Fetch a fresh active-connections snapshot now',
  '代理未连接，没有可断开的连接': 'Proxy not connected; there are no connections to close',
  '当前没有活动连接': 'There are no active connections',
  '断开当前全部 {total} 条活动连接': 'Close all {total} active connections',
  '断开中…': 'Closing…',
  '断开全部连接': 'Close all connections',
  '断开连接失败': 'Failed to close connection',
  '断开全部连接失败': 'Failed to close all connections',
  '断开连接「{label}」失败：{message}': 'Failed to close connection “{label}”: {message}',
  '断开全部连接失败：{message}': 'Failed to close all connections: {message}',
  '正在读取本机核心的活动连接…': 'Reading active connections from the local core…',
  '无法读取活动连接': 'Unable to read active connections',
  '{error}。请确认本机引擎与代理核心正在运行后重试。':
    '{error}. Make sure the local engine and proxy core are running, then try again.',
  '代理未连接': 'Proxy not connected',
  '连接后可查看由本机核心转发的活动连接。连接成功后，这里会每 2 秒自动刷新；断开代理不会丢失任何节点或规则。':
    'Connect to view active connections forwarded by the local core. Once connected, this list refreshes every 2 seconds; disconnecting the proxy does not lose any nodes or rules.',
  '立即刷新': 'Refresh now',
  '暂无活动连接': 'No active connections',
  '代理已连接，但当前没有经过核心的流量。打开浏览器或应用访问网络后，活动连接会出现在这里。':
    'The proxy is connected, but no traffic is passing through the core right now. Open a browser or app to use the network, and active connections will appear here.',
  '搜索域名、IP、进程、规则或网络…': 'Search domain, IP, process, rule, or network…',
  '搜索活动连接': 'Search active connections',
  '清空搜索': 'Clear search',
  '匹配 {matched} 条 · 共 {total} 条': '{matched} matching · {total} total',
  '共 {total} 条活动连接': '{total} active connection|{total} active connections',
  '仅显示前 {max} 条': 'showing the first {max}',
  '更新于 {time}': 'Updated {time}',
  '尚未更新': 'Not updated yet',
  '核心内存 {size}': 'Core memory {size}',
  '没有匹配的连接': 'No matching connections',
  '没有活动连接匹配「{query}」。可更换关键词，或清空搜索查看全部 {total} 条连接。':
    'No active connections match “{query}”. Try another keyword, or clear the search to see all {total} connections.',
  '活动连接列表': 'Active connections list',
  '目标': 'Destination',
  '进程 / 来源': 'Process / Source',
  '规则 / 链路': 'Rule / Chain',
  '流量': 'Traffic',
  '时长': 'Duration',
  '操作': 'Actions',
  '未知目标': 'Unknown destination',
  'SNI / Host：{host}': 'SNI / Host: {host}',
  '目标地址 {addr}': 'Destination address {addr}',
  '未识别进程': 'Unknown process',
  '来源 {source}': 'Source {source}',
  '未命中规则': 'No rule matched',
  '上传 {size}': 'Upload {size}',
  '下载 {size}': 'Download {size}',
  '开始于 {time}': 'Started at {time}',
  '断开连接 {target}': 'Disconnect {target}',
  '正在断开…': 'Disconnecting…',
  '断开此连接（不影响其它连接）': 'Close this connection (other connections are unaffected)',
  '共 {matched} 条匹配连接，仅显示前 {max} 条{tail}':
    '{matched} matching connection, showing the first {max}{tail}|{matched} matching connections, showing the first {max}{tail}',
  '；可缩小搜索范围查看更精确的结果。': '; narrow the search for more precise results.',
  '；可用搜索缩小范围。': '; use search to narrow the list.',
  '连接列表与累计流量来自本机核心，不会上传到任何服务器。单条「断开」只会结束对应连接，不会修改分流规则、节点选择或代理状态；「断开全部连接」同样保持代理运行。':
    'The connection list and traffic totals come from the local core and are never uploaded to any server. Closing a single connection ends only that connection and does not change routing rules, node selection, or proxy state; “Close all connections” also leaves the proxy running.',
  '断开全部活动连接？': 'Close all active connections?',
  '将通知本机核心关闭当前所有活动连接。': 'The local core will be asked to close every active connection.',
  '当前共有': 'There are currently',
  '条活动连接。断开后，正在使用代理的应用会重新建立连接。':
    'active connections. Apps using the proxy will reconnect after they are closed.',
  '这不会关闭代理、切换节点或更改分流规则，仅清空核心内的现有连接；累计流量统计不会被重置。':
    'This does not stop the proxy, switch nodes, or change routing rules; it only clears current connections in the core. Cumulative traffic stats are not reset.',
  '连接': 'Connection',

  // ── proxy settings ────────────────────────────────────────────────────────
  '调试': 'Debug',
  '信息': 'Info',
  '警告': 'Warning',
  '错误': 'Error',
  '最详细：记录连接、规则匹配与核心调试信息，适合排查问题；日志量与磁盘占用会明显增加，日常不建议长期开启。':
    'Most detailed: logs connections, rule matches, and core debug info for troubleshooting. Log volume and disk usage grow noticeably, so it is not recommended for everyday use.',
  '默认级别：记录启动、连接与重要事件，适合日常使用。':
    'Default: logs startup, connections, and important events. Suited to everyday use.',
  '仅记录警告与错误，日志更少；适合希望减少日志输出的日常使用。':
    'Logs warnings and errors only, producing fewer logs; suited to everyday use when you want less log output.',
  '仅记录错误，最安静；出现问题时可能缺少排查所需的上下文。':
    'Logs errors only and is the quietest; when problems occur, troubleshooting context may be missing.',
  'gVisor 用户态网络栈：更稳定、隔离性更好，兼容大多数场景，是默认选择。':
    'gVisor userspace network stack: more stable and better isolated, compatible with most scenarios, and the default choice.',
  'System 系统栈：使用操作系统网络栈，吞吐与延迟表现通常更好，但不同系统 / 驱动下兼容性可能有差异。':
    'System stack: uses the operating system’s network stack, usually with better throughput and latency, though compatibility may vary across systems and drivers.',
  'Mixed 混合栈：TCP 使用系统栈、UDP 使用 gVisor 栈，兼顾性能与兼容性。':
    'Mixed stack: TCP uses the system stack and UDP uses gVisor, balancing performance and compatibility.',
  '本机引擎未返回有效的代理设置': 'The local engine did not return valid proxy settings',
  '正在读取本机代理设置…': 'Reading local proxy settings…',
  '无法读取代理设置': 'Unable to read proxy settings',
  '刷新代理设置失败': 'Failed to refresh proxy settings',
  '{error}。当前显示的是上次读取的设置。': '{error}. Showing the last settings read.',
  '当前代理配置': 'Current proxy configuration',
  '只读展示本机引擎当前生效的代理参数。端口、局域网、系统代理、TUN、自动连接、延迟测试地址与本地 HTTP / SOCKS5 服务器在「设置」页修改。':
    'Read-only view of the proxy parameters currently in effect on the local engine. Ports, LAN access, system proxy, TUN, auto-connect, the latency test URL, and local HTTP / SOCKS5 servers are changed in Settings.',
  '代理已连接': 'Proxy connected',
  '重新读取本机当前代理设置与状态': 'Reload current local proxy settings and status',
  '前往「设置」页修改端口、局域网、本地 HTTP / SOCKS5 服务器、系统代理、TUN 与延迟测试地址':
    'Go to Settings to change ports, LAN access, local HTTP / SOCKS5 servers, system proxy, TUN, and the latency test URL',
  '打开设置': 'Open Settings',
  '混合端口': 'Mixed port',
  '局域网可访问': 'LAN accessible',
  '仅 127.0.0.1': '127.0.0.1 only',
  '允许局域网': 'LAN access',
  '已允许': 'Allowed',
  '仅本机': 'This device only',
  '同一局域网设备可连接': 'Devices on the same LAN can connect',
  '不向局域网开放代理端口': 'Proxy ports are not exposed to the LAN',
  '当前模式': 'Current mode',
  '按分流规则选择出口': 'Routes by routing rules',
  '全部走当前节点': 'All traffic uses the current node',
  '全部直连': 'All traffic goes direct',
  '版本 {version}': 'Version {version}',
  '版本读取中': 'Reading version',
  '由系统代理接管流量': 'Traffic is handled by the system proxy',
  '连接时由「设置」页决定是否启用': 'Enabled or not by the Settings page when connecting',
  '流量由 TUN 接管 · 需要管理员权限': 'Traffic handled by TUN · requires administrator privileges',
  '可在「设置」页切换；TUN 需要管理员 / root 权限':
    'Toggle in Settings; TUN requires administrator / root privileges',
  'TUN 模式': 'TUN mode',
  '系统代理': 'System proxy',
  '已开启': 'On',
  '未开启': 'Off',
  '未启用': 'Off',
  'TUN 已开启': 'TUN on',
  'TUN 未开启': 'TUN off',
  '本地 HTTP 与 SOCKS5 代理服务器概览': 'Local HTTP and SOCKS5 proxy servers overview',
  '本地 HTTP / SOCKS5 代理服务器': 'Local HTTP / SOCKS5 proxy servers',
  '已启用 {count} / 2': '{count} of 2 enabled',
  '默认关闭': 'Off by default',
  '本地 HTTP / SOCKS5 需在「设置」页启用并自定义端口（位于「本机端口与测速」）；系统代理仍指向混合端口；修改请前往设置页。':
    'Local HTTP / SOCKS5 must be enabled with custom ports in Settings (under “Local ports & speed test”); the system proxy still points to the mixed port. To change these, go to Settings.',
  '本地 HTTP 代理状态': 'Local HTTP proxy status',
  '本地 HTTP 代理': 'Local HTTP proxy',
  '本地 HTTP 代理地址': 'Local HTTP proxy address',
  '本地 SOCKS5 代理状态': 'Local SOCKS5 proxy status',
  '本地 SOCKS5 代理': 'Local SOCKS5 proxy',
  '本地 SOCKS5 代理地址': 'Local SOCKS5 proxy address',
  '已启用 · 局域网已开放': 'Enabled · LAN access open',
  '已启用 · 仅本机 127.0.0.1 可访问': 'Enabled · Local 127.0.0.1 only',
  '{state} · 与混合端口共用节点、模式与分流规则':
    '{state} · Shares nodes, mode, and routing rules with the mixed port',
  '默认关闭 · 启用后与混合端口共用节点、模式与分流规则':
    'Off by default · Once enabled, shares nodes, mode, and routing rules with the mixed port',
  '以上为只读概览，修改端口、允许局域网、本地 HTTP / SOCKS5 服务器、系统代理、TUN 模式、自动连接与延迟测试地址请点击':
    'This overview is read-only. To change ports, LAN access, local HTTP / SOCKS5 servers, system proxy, TUN mode, auto-connect, or the latency test URL, click',
  '「打开设置」': ' “Open Settings”',
  '「设置」页': ' “Settings”',
  '。切换代理模式或 TUN 时会立即应用到本机引擎，在线操作可能让连接短暂中断。':
    '. Switching proxy mode or TUN applies to the local engine immediately; changing it while online may briefly interrupt connections.',
  '日志级别': 'Log level',
  'TUN 协议栈': 'TUN stack',
  'TUN 栈': 'TUN stack',
  '未保存': 'Unsaved',
  '控制本机核心日志的详细程度，影响日志文件大小与排查问题时可获得的信息。':
    'Controls how verbose the local core log is, affecting log file size and the information available for troubleshooting.',
  '当前级别': 'Current level',
  '核心日志级别': 'Core log level',
  '调试（debug）便于排查连接与规则问题，但日志量会明显增加；日常使用建议保持「信息」。保存后若核心正在运行，会自动重载以应用新级别。':
    'Debug helps troubleshoot connection and routing issues but produces significantly more logs; keep “Info” for everyday use. Once saved, a running core reloads automatically to apply the new level.',
  '仅在 TUN 模式下生效，决定核心如何接管系统流量。修改并保存后，运行中的核心会自动重载。':
    'Applies only in TUN mode and determines how the core takes over system traffic. Once changed and saved, a running core reloads automatically.',
  'gVisor 更稳、System 性能更好、Mixed 混合两者；不确定时保持 gVisor。TUN 需要管理员 / root 权限。开启 TUN 时，核心会自动劫持进入虚拟网卡的 DNS 查询，并使用「DNS 设置」中的配置（关闭自定义 DNS 时使用内置 DNS）；当前 TUN {state}。':
    'gVisor is more stable, System performs better, and Mixed blends both; stay on gVisor when unsure. TUN requires administrator / root privileges. With TUN on, the core automatically hijacks DNS queries entering the virtual adapter and uses the configuration from “DNS settings” (or its built-in DNS when custom DNS is off). TUN is currently {state}.',
  '本页只管理核心日志级别与 TUN 协议栈。节点在「节点」页管理，分流规则在「分流规则」页，DNS 解析在「DNS 设置」标签；其它代理参数在「设置」页。这些设置都保存在本机引擎中，不会上传到任何服务器。':
    'This page only manages the core log level and TUN stack. Nodes are managed on the Nodes page, routing rules on the Routing rules page, and DNS resolution on the DNS settings tab; other proxy parameters are in Settings. These settings are stored in the local engine and never uploaded to any server.',
  '代理设置尚未保存': 'Proxy settings not saved yet',
  '修改仍保留在页面中，请修正后重试；如问题持续，可查看设置页的本机引擎诊断信息。':
    'Your changes remain on the page; fix the issue and try again. If it persists, check the local engine diagnostics in Settings.',
  '代理设置操作': 'Proxy settings actions',
  '有未保存的修改': 'Unsaved changes',
  '有未保存的修改（{parts}）': 'Unsaved changes ({parts})',
  '已保存并生效 · {time}': 'Saved and active · {time}',
  '修改保存在本机引擎；核心运行时保存会自动重载':
    'Changes are stored in the local engine; saving while the core runs reloads it automatically',
  '引擎正在处理其它操作，请稍候再保存。':
    'The engine is busy with another operation. Wait a moment before saving.',
  '保存后写入本机设置{tail}。': 'Saved to local settings{tail}.',
  '；代理正在运行，核心会短暂重启以应用日志级别 / TUN 栈':
    '; the proxy is running, so the core restarts briefly to apply the log level / TUN stack',
  '；下次连接时生效': '; takes effect on the next connection',
  '放弃未保存的修改，恢复为已保存的值':
    'Discard unsaved changes and restore the saved values',
  '还原': 'Revert',
  '引擎正在处理其它操作，请稍候': 'The engine is busy with another operation. Please wait.',
  '没有需要保存的修改': 'No changes to save',
  '正在保存…': 'Saving…',
  '保存日志级别与 TUN 协议栈': 'Save log level and TUN stack',
  '保存中…': 'Saving…',
  '保存代理设置': 'Save proxy settings',
  '保存代理设置失败': 'Failed to save proxy settings',
  '代理设置已保存': 'Proxy settings saved',
  '设置已更新；{when}': 'Settings updated. {when}.',
  '{parts}已更新；{when}': '{parts} updated. {when}.',
  '核心会自动重载以应用新设置，连接可能短暂中断':
    'The core reloads automatically to apply the new settings, and connections may drop briefly',
  '下次连接时生效': 'Takes effect on the next connection',

  // ── DNS settings: constants & validation ─────────────────────────────────
  'DNS over HTTPS：加密查询，最常见，默认 443 端口':
    'DNS over HTTPS: encrypted queries, the most common option, default port 443',
  'DNS over TLS：加密查询，默认 853 端口': 'DNS over TLS: encrypted queries, default port 853',
  'DNS over QUIC：基于 QUIC 的加密查询，默认 853 端口':
    'DNS over QUIC: encrypted queries over QUIC, default port 853',
  '明文 UDP DNS：延迟最低，默认 53 端口': 'Plain UDP DNS: lowest latency, default port 53',
  '明文 TCP DNS：默认 53 端口，适合不支持 UDP 的网络':
    'Plain TCP DNS: default port 53, suited to networks that do not support UDP',
  'Cloudflare 备用': 'Cloudflare backup',
  'Google 备用': 'Google backup',
  'Quad9 备用': 'Quad9 backup',
  'Google 主机名（DoH / DoT）': 'Google hostname (DoH / DoT)',
  'Cloudflare 主机名（DoH / DoT）': 'Cloudflare hostname (DoH / DoT)',
  'Quad9 主机名（DoH / DoT）': 'Quad9 hostname (DoH / DoT)',
  '阿里 DNS': 'Alibaba DNS',
  '阿里 DNS 备用': 'Alibaba DNS backup',
  '腾讯 DNSPod': 'Tencent DNSPod',
  '腾讯 DNSPod 备用': 'Tencent DNSPod backup',
  '114 DNS 备用': '114 DNS backup',
  '百度 DNS': 'Baidu DNS',
  '腾讯 DNSPod（DoH）': 'Tencent DNSPod (DoH)',
  '127.0.0.1 · 仅本机': '127.0.0.1 · This device only',
  '0.0.0.0 · 所有网卡（局域网可访问）': '0.0.0.0 · All interfaces (LAN accessible)',
  'A · IPv4 地址': 'A · IPv4 address',
  'AAAA · IPv6 地址': 'AAAA · IPv6 address',
  'CNAME · 别名': 'CNAME · Alias',
  'TXT · 文本记录': 'TXT · Text record',
  'IPv4 地址段': 'IPv4 range',
  'IPv6 地址段': 'IPv6 range',
  '请输入代理 DNS 端口': 'Enter the proxy DNS port',
  '代理 DNS 端口需为 1–65535 的整数': 'Proxy DNS port must be an integer from 1 to 65535',
  '请输入直连 DNS 端口': 'Enter the direct DNS port',
  '直连 DNS 端口需为 1–65535 的整数': 'Direct DNS port must be an integer from 1 to 65535',
  '请输入 DNS 监听端口': 'Enter the DNS listen port',
  'DNS 监听端口需为 1–65535 的整数': 'DNS listen port must be an integer from 1 to 65535',
  '请输入代理 DNS 主服务器': 'Enter the proxy DNS primary server',
  '代理 DNS 主服务器过长（最多 253 个字符）':
    'Proxy DNS primary server is too long (max 253 characters)',
  '代理 DNS 主服务器需为域名或 IP，不含协议、端口与路径':
    'Proxy DNS primary server must be a domain or IP address, without protocol, port, or path',
  '请输入直连 DNS 主服务器': 'Enter the direct DNS primary server',
  '直连 DNS 主服务器过长（最多 253 个字符）':
    'Direct DNS primary server is too long (max 253 characters)',
  '直连 DNS 主服务器需为域名或 IP，不含协议、端口与路径':
    'Direct DNS primary server must be a domain or IP address, without protocol, port, or path',
  '请输入备用 DNS 服务器': 'Enter the backup DNS server',
  '备用 DNS 服务器过长（最多 253 个字符）': 'Backup DNS server is too long (max 253 characters)',
  '备用 DNS 服务器需为域名或 IP，不含协议、端口与路径':
    'Backup DNS server must be a domain or IP address, without protocol, port, or path',
  '请输入 FakeIP {label}': 'Enter the FakeIP {label}',
  '{label}需为 CIDR 格式，例如 {example}': '{label} must be in CIDR format, e.g. {example}',
  '请选择或填写 DNS 监听地址': 'Choose or enter a DNS listen address',
  '监听地址需为有效的 IP 或主机名': 'Listen address must be a valid IP address or hostname',
  '请输入 DNS 缓存条数': 'Enter the DNS cache size',
  '缓存条数需为 128–4096 的整数': 'Cache size must be an integer from 128 to 4096',
  '本机引擎未返回有效的 DNS 配置': 'The local engine did not return a valid DNS configuration',
  '本机引擎未返回重置后的 DNS 配置':
    'The local engine did not return the DNS configuration after reset',

  // ── DNS settings: page copy ──────────────────────────────────────────────
  '正在读取本机 DNS 配置…': 'Reading local DNS configuration…',
  '无法读取本机 DNS 配置': 'Unable to read local DNS configuration',
  '{error}。请确认本机引擎正在运行，然后重试。':
    '{error}. Make sure the local engine is running, then try again.',
  'DNS 配置暂不可用': 'DNS configuration unavailable',
  '本机引擎返回了空的 DNS 配置，请重试读取。':
    'The local engine returned an empty DNS configuration. Try reading it again.',
  '当前地址 · {address}': 'Current address · {address}',
  '请选择监听地址': 'Choose a listen address',
  '正在保存 DNS 设置…': 'Saving DNS settings…',
  '请先修正标红的字段': 'Fix the fields marked in red first',
  '保存并应用到本机核心': 'Save and apply to the local core',
  '刷新 DNS 配置失败': 'Failed to refresh DNS configuration',
  '{error}。当前显示的是上次读取的配置。': '{error}. Showing the last configuration read.',
  'DNS 总开关': 'DNS master switch',
  '控制本机核心是否使用下方自定义 DNS。关闭后保留设置，普通模式不启用此 DNS 模块，TUN 仍使用内置加密解析。':
    'Controls whether the local core uses the custom DNS below. Turning it off keeps your settings: normal mode does not use this DNS module, and TUN still uses the built-in encrypted resolver.',
  '自定义 DNS 已启用': 'Custom DNS enabled',
  '使用核心默认 DNS': 'Using core default DNS',
  '启用自定义 DNS 配置': 'Enable custom DNS configuration',
  '开启后，代理 DNS 与直连 DNS 会写入核心配置；保存时若代理正在运行，核心会自动重载以应用新配置。':
    'When on, proxy DNS and direct DNS are written to the core config; if the proxy is running when you save, the core reloads automatically to apply the new configuration.',
  '作用范围：': 'Scope:',
  'P-BOX 魔改 sing-box 的 DNS 用于核心自身的域名解析，以及 TUN 或本机 DNS 监听收到的查询。仅配置系统 HTTP 代理时，无法强制接管不遵守代理的应用或浏览器自带 DoH 的 DNS 查询；要让所有应用都走本机 DNS，请开启 TUN，或把应用的 DNS 指向下方的本机 DNS 监听地址。':
    'P-BOX modified sing-box DNS handles the core’s own domain resolution plus queries received through TUN or the local DNS listener. With only the system HTTP proxy configured, the app cannot force DNS from apps that bypass the proxy or from browser-built-in DoH. To route all apps through this DNS, enable TUN or point each app’s DNS to the local DNS listen address below.',
  '自定义 DNS 当前已关闭。TUN 仍会劫持 DNS，使用内置 DoH 分流；若代理正在运行，核心会自动重载。':
    'Custom DNS is currently off. TUN still hijacks DNS using the built-in DoH routing; if the proxy is running, the core reloads automatically.',
  '代理 DNS（经代理查询）': 'Proxy DNS (resolved via proxy)',
  '查询会经当前代理节点发出；全局模式统一使用此组 DNS，规则模式用于未命中直连规则的域名，避免本地 DNS 污染。直连模式不使用。':
    'Queries go out through the current proxy node. Global mode uses this DNS group for everything; rule mode uses it for domains that do not match a direct rule, avoiding local DNS pollution. Direct mode does not use it.',
  '传输协议': 'Transport',
  '代理 DNS 协议': 'Proxy DNS protocol',
  '主服务器': 'Primary server',
  '例如 1.1.1.1 或 dns.google': 'e.g. 1.1.1.1 or dns.google',
  '备用服务器 2': 'Backup server 2',
  '备用服务器 3': 'Backup server 3',
  '留空则不使用': 'Leave blank to disable',
  '推荐 Cloudflare → Google，使用 DoH 443。主备共用协议和端口，失败时按顺序尝试同组备用。 DoH / DoT 可填写主机名（如':
    'Recommended: Cloudflare → Google over DoH on 443. Primary and backups share the protocol and port; on failure, backups in the same group are tried in order. DoH / DoT accept hostnames (e.g.',
  '），UDP / TCP 请填写 IP。': '); use IP addresses for UDP / TCP.',
  '直连 DNS（不经代理）': 'Direct DNS (no proxy)',
  '查询不经过代理节点，通常选择低延迟的本地公共 DNS；直连模式统一使用此组 DNS，规则模式用于国内、私有域名和核心自身解析，全局模式仅用于核心引导解析。':
    'Queries bypass proxy nodes, so a low-latency local public DNS is usually best. Direct mode uses this DNS group for everything, rule mode uses it for China domains, private domains and core lookups, and global mode only uses it for the core’s bootstrap resolution.',
  '直连 DNS 协议': 'Direct DNS protocol',
  '例如 223.5.5.5': 'e.g. 223.5.5.5',
  '推荐阿里 DNS → 腾讯 DNSPod，使用 DoH 443。供直连模式与规则模式使用；节点地址始终直连解析。':
    'Recommended: Alibaba DNS → Tencent DNSPod over DoH on 443. Used by direct mode and rule mode; node addresses always resolve directly.',
  '解析策略': 'Resolution policy',
  '未命中规则或核心需要默认解析时使用的上游，以及是否允许 IPv6 查询。':
    'The upstream used when no rule matches or the core needs default resolution, plus whether IPv6 queries are allowed.',
  '默认解析上游': 'Default resolver',
  '仅规则模式生效：未命中规则的域名默认交给哪组 DNS。全局模式固定走代理 DNS，直连模式固定走直连 DNS。':
    'Applies only in rule mode: which DNS group handles domains that match no rule. Global mode always uses proxy DNS, and direct mode always uses direct DNS.',
  '代理 DNS': 'Proxy DNS',
  '直连 DNS': 'Direct DNS',
  '默认 DNS 上游': 'Default DNS upstream',
  '直连模式仍使用代理 DNS': 'Use proxy DNS in direct mode too',
  '默认直连模式仅查直连上游。明确开启后，未匹配的查询仍由代理 DNS 处理，需要可用节点。':
    'Direct mode normally queries only the direct upstream. When explicitly enabled, unmatched queries still go through proxy DNS and require an available node.',
  '允许 AAAA / IPv6 DNS 查询': 'Allow AAAA / IPv6 DNS queries',
  '开启后允许查询并返回 IPv6 地址（AAAA 记录）；若当前网络不支持 IPv6，开启可能导致解析变慢或失败，可按需关闭。':
    'When on, IPv6 address queries and answers (AAAA records) are allowed. If the current network does not support IPv6, enabling this may slow down or break resolution, so turn it off as needed.',
  '规则模式下国内与私有域名优先走直连 DNS；全局模式统一走代理 DNS，不再命中直连规则；直连模式固定使用直连 DNS。关闭 IPv6 查询后，AAAA 记录会被忽略，但代理节点本身的 IPv6 连接不受影响。':
    'In rule mode, China and private domains resolve through direct DNS first. In global mode all DNS goes through proxy DNS and direct-DNS rules no longer apply; in direct mode all DNS uses direct DNS. With IPv6 queries off, AAAA records are ignored, but IPv6 connections of proxy nodes themselves are unaffected.',
  '由核心为域名分配 FakeIP 地址，TUN 反查域名后按规则分流；仅在 TUN 或 DNS 监听场景下有意义。':
    'The core assigns FakeIP addresses to domains, and TUN maps them back to domains before routing by rule. Only meaningful with TUN or the DNS listener.',
  'FakeIP 已开启': 'FakeIP on',
  'FakeIP 已关闭': 'FakeIP off',
  '启用 FakeIP': 'Enable FakeIP',
  '开启后，A / AAAA 查询会返回 FakeIP 段内的地址，再由核心根据域名还原并按规则路由。可能影响依赖真实 IP 的应用或检测；遇到解析异常时可关闭。':
    'When on, A / AAAA queries return addresses from the FakeIP range, and the core maps them back to domains and routes by rule. This may affect apps or checks that rely on real IPs; turn it off if resolution misbehaves.',
  'FakeIP 仅在使用 TUN 或 DNS 监听时生效，且会改变 A / AAAA 的返回结果。默认关闭；不建议与依赖真实 IP 的场景同时使用。规则模式下国内与私有域名仍优先返回真实解析；全局模式不启用这些直连例外；直连模式始终使用直连 DNS，不启用 FakeIP。':
    'FakeIP only takes effect with TUN or the DNS listener and changes the answers for A / AAAA queries. Off by default; not recommended alongside scenarios that rely on real IPs. In rule mode, China and private domains still return real resolution first; global mode does not apply those direct-DNS exceptions; direct mode always uses direct DNS and never enables FakeIP.',
  'DNS 监听与劫持': 'DNS listener & hijacking',
  '让本机核心在指定地址监听 DNS，并在 TUN 或显式开启时劫持 DNS 查询，统一交给本配置解析。':
    'Makes the local core listen for DNS on the specified address and, when TUN is on or hijacking is enabled, intercept DNS queries and hand them to this configuration.',
  '监听 {address}:{port}': 'Listening on {address}:{port}',
  '未监听 DNS': 'DNS listener off',
  '启用 DNS 监听': 'Enable DNS listener',
  '开启后核心会按下方地址与端口监听 DNS，供本机应用或其他设备直接查询。默认 127.0.0.1:5353；如需局域网访问可改为 0.0.0.0，并注意仅用于可信网络。':
    'When on, the core listens for DNS on the address and port below so local apps or other devices can query it directly. Defaults to 127.0.0.1:5353; for LAN access, switch to 0.0.0.0 and use it only on trusted networks.',
  '监听地址': 'Listen address',
  '监听端口': 'Listen port',
  '监听 0.0.0.0 会向局域网开放 DNS 解析，请只在可信网络使用，并确认系统防火墙设置。':
    'Listening on 0.0.0.0 exposes DNS resolution to the LAN. Use it only on trusted networks and check your firewall settings.',
  '端口低于 1024 通常需要管理员 / root 权限；推荐使用 5353，避免启动失败。':
    'Ports below 1024 usually require administrator / root privileges; use 5353 to avoid startup failure.',
  'DNS 劫持（TUN 始终自动）': 'DNS hijacking (always automatic with TUN)',
  '开启后，核心会劫持发往 53 端口的 DNS 查询并按上方 DNS 配置解析，避免 DNS 泄漏。核心还会阻断 DoT/DoQ（853 端口）和常见 DoH 服务，防止应用通过加密 DNS 绕过本机解析。开启 TUN 时核心始终会将进入虚拟网卡的 DNS 查询交给本机 DNS 模块（无论本开关是否关闭）；本开关主要控制非 TUN 场景下的 53 端口劫持规则。':
    'When on, the core intercepts DNS queries sent to port 53 and resolves them with the DNS configuration above to prevent DNS leaks. The core also blocks DoT/DoQ (port 853) and common DoH services so apps cannot bypass local resolution with encrypted DNS. With TUN on, the core always hands DNS queries entering the virtual adapter to the local DNS module, regardless of this switch; this switch mainly controls port-53 hijacking outside TUN.',
  'DNS 监听只在「启用自定义 DNS 配置」开启时生效。若关闭总开关，TUN 仍会自动劫持 DNS，但会回退到内置的简化 DNS 配置，不再使用上方各项。':
    'DNS listening only applies when “Enable custom DNS configuration” is on. With the master switch off, TUN still hijacks DNS automatically, but falls back to the built-in simplified DNS configuration and none of the options above are used.',
  'DNS 缓存': 'DNS cache',
  '控制核心是否缓存解析结果以及缓存条数，减少重复查询、加快常用域名解析。':
    'Controls whether the core caches resolution results and how many entries it keeps, reducing repeat queries and speeding up common domains.',
  '缓存已禁用': 'Cache disabled',
  '缓存 {count} 条': '{count} cached entries',
  '禁用 DNS 缓存': 'Disable DNS cache',
  '开启后核心不缓存解析结果，每次查询都会重新解析。调试 DNS 或排查旧记录问题时可以临时禁用；日常使用建议保持关闭。':
    'When on, the core does not cache results and resolves every query fresh. You can disable it temporarily when debugging DNS or stale records; for everyday use, keep it off.',
  '缓存条数': 'Cache entries',
  '缓存条数越大，可复用的解析记录越多、内存占用也越高；建议保持默认 4096。禁用缓存后每次查询都会重新解析，延迟会略增。':
    'More cache entries mean more reusable results but higher memory use; keep the default of 4096. With caching disabled, every query resolves fresh and latency rises slightly.',
  'DNS 测试': 'DNS test',
  '用当前核心或系统解析器即时查询一个域名，验证 DNS 配置是否生效。测试不会修改任何设置。':
    'Query a domain right away with the current core or system resolver to verify that your DNS configuration works. Tests do not change any settings.',
  '核心运行时，查询由当前核心按': 'While the core is running, queries are resolved by the current core using the ',
  '的 DNS 配置执行；未连接时引擎会回退到本机系统 DNS 解析器，并在结果中标注「系统 DNS」。':
    ' DNS configuration; when disconnected, the engine falls back to the local system DNS resolver and marks the result “System DNS”.',
  '当前有未保存的修改，测试仍使用上次保存的配置；保存后再查询更准确。':
    'You have unsaved changes; tests still use the last saved configuration. Save first for accurate results.',
  '要查询的域名': 'Domain to query',
  'DNS 查询域名': 'DNS query domain',
  '请输入有效域名，例如 example.com（支持字母、数字、连字符与下划线）':
    'Enter a valid domain, e.g. example.com (letters, digits, hyphens, and underscores are supported)',
  '记录类型': 'Record type',
  'DNS 查询记录类型': 'DNS query record type',
  '查询中…': 'Querying…',
  '查询': 'Query',
  '查询失败': 'Query failed',
  '核心运行中时由核心 DNS 解析，未连接时回退到系统解析器。请检查本机引擎与代理连接状态后重试。':
    'When the core is running, resolution uses core DNS; when disconnected, it falls back to the system resolver. Check the local engine and proxy connection, then try again.',
  '本机核心 DNS': 'Local core DNS',
  '系统 DNS': 'System DNS',
  '耗时 {ms} ms': 'Elapsed {ms} ms',
  '上次结果': 'Previous result',
  '清除当前查询结果': 'Clear the current query result',
  '清除结果': 'Clear result',
  '查询失败：{message}': 'Query failed: {message}',
  'DNS 解析结果': 'DNS resolution results',
  '共 {count} 条记录{source}。': '{count} record{source}.|{count} records{source}.',
  ' · 由运行中的核心按已保存的 DNS 配置解析':
    ' · resolved by the running core using the saved DNS configuration',
  ' · 代理未连接，由本机系统解析器返回':
    ' · proxy not connected; returned by the local system resolver',
  '无解析结果 — 该域名没有 {type} 记录，或上游未返回答案。{fallback}':
    'No results — this domain has no {type} records, or the upstream returned no answers.{fallback}',
  ' 当前为系统 DNS 回退结果，连接代理后再测试可验证核心 DNS。':
    ' This result came from the system DNS fallback; connect the proxy and test again to verify core DNS.',
  '输入域名并选择记录类型，点击「查询」验证本机 DNS；测试结果会显示解析来源与耗时。':
    'Enter a domain, choose a record type, and click “Query” to test local DNS; results show the resolver source and elapsed time.',
  '正在通过 {name} 查询 {type} 记录…': 'Querying {type} records for {name}…',
  '本机系统解析器 · 无核心规则、缓存和出站信息。':
    'Local system resolver · no core rules, cache, or outbound info.',
  '未返回': 'Not returned',
  '命中': 'hit',
  '未命中': 'miss',
  '未知': 'unknown',
  '{seconds} 秒': '{seconds} s',
  '规则 {rule} → DNS {server} → 出站 {outbound}': 'Rule {rule} → DNS {server} → Outbound {outbound}',
  '响应码 {status} · 缓存 {cache} · 最小 TTL {ttl}': 'Status {status} · Cache {cache} · Min TTL {ttl}',
  'DNS 设置尚未保存': 'DNS settings not saved yet',
  '修改仍保留在页面中，请修正后重试；如问题持续，查看设置页的本机引擎诊断信息。':
    'Your changes remain on the page; fix the issue and try again. If it persists, check the local engine diagnostics in Settings.',
  'DNS 设置操作': 'DNS settings actions',
  '有 {count} 项待修正': '{count} item to fix|{count} items to fix',
  '修改会写入本机配置；连接中保存会自动重载核心':
    'Changes are written to the local configuration; saving while connected reloads the core automatically',
  '请修正标红字段后再保存；未保存的修改不会影响当前 DNS。':
    'Fix the fields marked in red before saving; unsaved changes do not affect the current DNS.',
  '保存后写入本机引擎；若核心正在运行，会短暂重启以应用 DNS 设置。':
    'Saved to the local engine; if the core is running, it restarts briefly to apply the DNS settings.',
  '恢复为内置默认 DNS 配置': 'Restore the built-in default DNS configuration',
  '恢复中…': 'Restoring…',
  '恢复默认': 'Restore defaults',
  '保存 DNS 设置': 'Save DNS settings',
  '恢复 DNS 默认设置？': 'Restore default DNS settings?',
  '直连使用阿里 DNS 与 DNSPod，代理使用 Cloudflare 与 Google。两组使用 DoH 443，缓存 4096 条。':
    'Direct uses Alibaba DNS and DNSPod; proxy uses Cloudflare and Google. Both use DoH on 443 with a 4096-entry cache.',
  '将重置代理 DNS、直连 DNS、解析策略、FakeIP、DNS 监听与劫持、DNS 缓存等全部 DNS 选项为内置默认值。':
    'This resets proxy DNS, direct DNS, resolution policy, FakeIP, DNS listener and hijacking, DNS cache, and all other DNS options to the built-in defaults.',
  '当前未保存的修改会丢失；': 'Unsaved changes will be lost. ',
  '若代理正在运行，核心会自动重载': 'If the proxy is running, the core reloads automatically',
  '，连接可能短暂中断。节点、规则、代理端口等其它设置不受影响。':
    ', so connections may drop briefly. Nodes, rules, proxy ports, and other settings are unaffected.',
  'DNS 设置已保存': 'DNS settings saved',
  '已写入本机配置；连接中会自动重载核心':
    'Written to the local configuration; the core reloads automatically while connected',
  '保存 DNS 设置失败': 'Failed to save DNS settings',
  'DNS 设置已恢复默认': 'DNS settings restored to defaults',
  '已重置本机 DNS 配置；连接中会自动重载核心':
    'Local DNS configuration reset; the core reloads automatically while connected',
  '恢复 DNS 默认设置失败': 'Failed to restore default DNS settings',

  // ── backend errors surfaced by these tabs ────────────────────────────────
  '无效的日志级别': 'Invalid log level',
  '无效的 TUN 协议栈': 'Invalid TUN stack',
  'DNS 监听端口与代理端口冲突': 'The DNS listen port conflicts with a proxy port',
  '请输入有效的域名，例如 example.com': 'Enter a valid domain, e.g. example.com',
  '不支持的查询类型': 'Unsupported query type',
  '本机核心 DNS 查询失败：{message}': 'Local core DNS query failed: {message}',
  'DNS 查询失败：{message}': 'DNS query failed: {message}',
  '系统 DNS 查询失败：{message}': 'System DNS query failed: {message}',
  '读取活动连接失败：{message}': 'Failed to read active connections: {message}',
  '断开连接失败：{message}': 'Failed to close connection: {message}',
  'DNS 配置无效：{message}': 'Invalid DNS configuration: {message}',
}

export default dict
