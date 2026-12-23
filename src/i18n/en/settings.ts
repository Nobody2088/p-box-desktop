/**
 * English dictionary for the Settings page (domain: settings).
 * Keys are normalised Chinese source strings; `{name}` placeholders are interpolated.
 */
const dict: Record<string, string> = {
  "仅在连接期间使用临时网络助手，授权由系统处理。P-BOX 不接收或保存管理员密码。": "A temporary adapter helper runs only for the session. The system handles authorization. P-BOX never receives or stores your password.",
  "已选择 TUN 模式，连接时需要系统管理员授权。": "TUN selected. Connecting requires administrator approval.",
  "切换会短暂重启核心并请求系统管理员授权。取消时恢复原设置。": "Switching briefly restarts the core and requests administrator approval. Cancelling restores your previous settings.",
  "开启后，连接时需要系统管理员授权才能创建虚拟网卡。": "When enabled, connecting requires administrator approval to create a virtual adapter.",
  "授权并连接": "Authorize & connect",
  "当前环境无临时 TUN 权限，请使用普通用户启动完整客户端。": "TUN authorization is unavailable. Run the full app as a standard user.",
  // ── page header ────────────────────────────────────────────────────────
  '设置': 'Settings',
  '调整界面、本机代理和数据目录。更改仅影响这台设备。':
    'Adjust the interface, local proxy, and data directories. Changes affect this device only.',
  '帮助与关于': 'Help & about',

  // ── load error banner ──────────────────────────────────────────────────
  '刷新本机引擎设置失败': 'Couldn’t refresh local engine settings',
  '无法读取本机引擎设置': 'Couldn’t read local engine settings',
  '{message}。当前显示的是上次读取的设置。':
    '{message}. Showing the settings from the last successful read.',
  '{message}。连接开关仍可使用，但端口、局域网与测速地址的保存可能失败。':
    '{message}. Connection switches still work, but saving ports, LAN access, or the test URL may fail.',
  '重试': 'Retry',

  // ── appearance & interface ─────────────────────────────────────────────
  '外观与界面': 'Appearance & interface',
  '三套皮肤只改变桌面端界面；窗口外观随当前系统自动适配；连接与分流行为由本机代理引擎决定。':
    'The three skins only change the desktop interface. Window appearance adapts to the current system, and connection and routing behavior is controlled by the local proxy engine.',
  '外观皮肤': 'Appearance skins',
  '{name} 界面预览': '{name} interface preview',
  '使用中': 'In use',
  '晴川': 'Qingchuan',
  '星航': 'Xinghang',
  '深潜': 'Deep Dive',
  '枫林与雪景 · 随连接切换季节': 'Maple woods & snow · seasons shift as you connect',
  '夜间地球 · 航线与节点列表': 'Night Earth · routes & node list',
  '深海微光 · 流量律动': 'Deep-sea glow · traffic in motion',
  '系统外观': 'System appearance',
  '窗口按钮、圆角与排版细节会按当前运行系统自动识别（{os}），无需手动切换，也不会被旧偏好覆盖。':
    'Window buttons, corner radii, and typography are detected from the current system ({os}). Nothing to switch manually, and old preferences can’t override it.',
  '自动识别 · {os}': 'Auto-detected · {os}',
  '减少动态效果': 'Reduce motion',
  '关闭皮肤插画与过渡动画，降低渲染负担；偏好会保存在本机。':
    'Turns off skin artwork and transition animations to reduce rendering load. Saved on this device.',
  '启动时自动连接': 'Auto-connect on launch',
  '打开 P-BOX 且本机引擎就绪后，自动连接上次使用的节点；每次启动只尝试一次。':
    'Once P-BOX opens and the local engine is ready, connect to the last used node automatically. Tried once per launch.',
  '恢复默认外观': 'Restore default appearance',
  '仅重置皮肤与动态效果，不影响收藏、最近节点与测速地址；窗口外观始终自动跟随当前系统。':
    'Only resets the skin and motion effect. Favorites, recent nodes, and the test URL are untouched; window appearance always follows the current system.',

  // ── connection & routing ───────────────────────────────────────────────
  '连接与分流': 'Connection & routing',
  '模式与系统代理的切换会立即应用到本机引擎；在线操作可能让连接短暂中断。':
    'Mode and system proxy changes apply to the local engine immediately; switching while connected may briefly interrupt the connection.',
  '代理模式': 'Proxy mode',
  '规则': 'Rule',
  '全局': 'Global',
  '直连': 'Direct',
  '按规则分流': 'Route traffic by rules',
  '全部走当前节点': 'Send everything through the current node',
  '全部直接连接': 'Connect everything directly',
  '按分流规则匹配流量；未命中的请求走默认代理。':
    'Match traffic against routing rules; unmatched requests go through the default proxy.',
  '所有流量都从当前节点出去，适合需要统一出口的场景。':
    'All traffic exits via the current node — useful when every connection needs one egress.',
  '所有流量直接连接，不经过代理节点转发。':
    'All traffic connects directly, without forwarding through proxy nodes.',
  '{mode}模式': '{mode} mode',
  '代理核心': 'Proxy core',
  '随应用内置的 Web 端魔改核心；不支持切换到其它核心或替换为官方 sing-box。':
    'Bundled with the app as a P-BOX-modified core. Switching to other cores or replacing it with official sing-box is not supported.',
  '随应用内置的 P-BOX 魔改 sing-box 核心': 'Bundled P-BOX modified sing-box core',
  '使用系统代理': 'Use system proxy',
  '上次系统代理未完全恢复，请点击开关重试。':
    'System proxy wasn’t fully restored last time. Toggle the switch to retry.',
  '当前由 TUN 接管流量；开启系统代理会关闭 TUN 并切回系统代理模式。':
    'TUN currently handles all traffic. Enabling system proxy turns TUN off and switches back to system proxy mode.',
  '在线时切换会立即设置或清除系统代理；关闭后本机代理端口仍可手动使用。':
    'While connected, toggling applies or clears the system proxy immediately. Local proxy ports stay usable manually when it’s off.',
  '下次连接时，将系统代理指向 127.0.0.1 的本机端口。':
    'On next connection, the system proxy will point to the local port on 127.0.0.1.',
  'TUN 模式': 'TUN mode',
  '权限不可用': 'Permission unavailable',
  '当前环境无可用的 TUN 权限': 'TUN permissions are unavailable in this environment',
  '当前由 TUN 接管流量。关闭后会切回系统代理模式，切换会短暂重启核心。':
    'TUN currently handles all traffic. Turning it off switches back to system proxy mode and briefly restarts the core.',
  '已选择 TUN 模式；下次连接时尝试用 TUN 接管全部流量，可能需要管理员 / root 权限。':
    'TUN mode is selected. On next connection it will try to take over all traffic, which may require administrator / root privileges.',
  '在线时切换会重启核心并尝试创建虚拟网卡；可能需要管理员 / root 权限，失败时请检查当前连接状态。':
    'While connected, toggling restarts the core and tries to create a virtual network adapter. Administrator / root privileges may be required; if it fails, check the current connection status.',
  '下次连接时尝试用 TUN 接管全部流量；可能需要管理员 / root 权限，日常使用建议系统代理。':
    'On next connection it will try to route all traffic through TUN. Administrator / root privileges may be required; system proxy is recommended for everyday use.',
  '本版本未安装特权服务，无法代为提权。没有创建虚拟网卡的权限时阻止开启 TUN，保留现有代理。请勿以 root 身份启动应用。':
    'This build doesn’t include a privileged helper service, so it can’t elevate permissions on your behalf. If creating a virtual adapter isn’t permitted, TUN won’t be enabled and the current proxy stays in place. Do not launch the app as root.',

  // ── local ports & speed test ───────────────────────────────────────────
  '本机端口与测速': 'Local ports & speed test',
  '混合端口、局域网访问与默认延迟测试地址保存在本机引擎设置中。':
    'The mixed port, LAN access, and default latency test URL are stored in the local engine settings.',
  '正在保存…': 'Saving…',
  '混合代理端口': 'Mixed proxy port',
  'HTTP 与 SOCKS5 共用的本机端口（1024–65535）。macOS / Windows 的系统代理会指向 127.0.0.1 的这个端口；修改后若正在连接，核心会短暂重启。':
    'Local port shared by HTTP and SOCKS5 (1024–65535). System proxy on macOS / Windows points to this port on 127.0.0.1. If you change it while connected, the core restarts briefly.',
  '应用端口': 'Apply port',
  '应用中…': 'Applying…',
  '允许局域网连接': 'Allow LAN connections',
  '已开放局域网': 'LAN access enabled',
  '已开启：同一局域网设备可通过本机 IP 访问混合端口 {port} 及已启用的本地 HTTP / SOCKS5 端口；未启用端口认证，请只在可信网络开启。':
    'Enabled: devices on the same LAN can reach the mixed port {port} and enabled local HTTP / SOCKS5 ports via this device’s IP. Port authentication is not enabled, so use this only on trusted networks.',
  '关闭时仅本机 127.0.0.1 可访问；混合端口与已启用的本地 HTTP / SOCKS5 端口均不暴露给局域网设备。':
    'When off, only 127.0.0.1 on this device can connect; the mixed port and any enabled local HTTP / SOCKS5 ports are not exposed to the LAN.',
  '默认延迟测试地址': 'Default latency test URL',
  '节点测速与健康检查共用的 URL，仅支持 http:// 或 https://。保存后同时写入界面偏好与本机引擎，确保测速使用同一地址。':
    'URL shared by node speed tests and health checks. Only http:// and https:// are supported. Saving stores it in both interface preferences and the local engine so tests always use the same address.',
  '保存地址': 'Save URL',
  '保存中…': 'Saving…',

  // ── local HTTP / SOCKS5 inbounds ───────────────────────────────────────
  '本地 HTTP / SOCKS5 代理入口': 'Local HTTP / SOCKS5 proxy inbounds',
  '除混合端口外，可分别开启独立的本地 HTTP 与 SOCKS5 代理入口，端口可自定义；与混合端口共用当前节点、模式与分流规则，均受「允许局域网连接」影响。':
    'Besides the mixed port, you can enable separate local HTTP and SOCKS5 proxy inbounds on custom ports. They share the current node, mode, and routing rules with the mixed port and all follow “Allow LAN connections”.',
  '已启用 {n} / 2': 'Enabled {n} / 2',
  '可选 · 默认关闭': 'Optional · off by default',
  '本地 HTTP 与 SOCKS5 代理服务器': 'Local HTTP and SOCKS5 proxy servers',
  '本地 HTTP 代理': 'Local HTTP proxy',
  '独立 HTTP 代理入口，适合浏览器或只接受 HTTP 代理的客户端。':
    'A standalone HTTP proxy inbound for browsers or clients that only accept HTTP proxies.',
  '启用本地 HTTP 代理': 'Enable local HTTP proxy',
  '本地 SOCKS5 代理': 'Local SOCKS5 proxy',
  '独立 SOCKS5 代理入口，适合终端工具或支持 SOCKS5 的客户端。':
    'A standalone SOCKS5 proxy inbound for terminal tools or SOCKS5-capable clients.',
  '启用本地 SOCKS5 代理': 'Enable local SOCKS5 proxy',
  '本地 {label} 代理设置': 'Local {label} proxy settings',
  '局域网已开放': 'LAN access enabled',
  '仅本机 127.0.0.1 可访问': 'Local access only (127.0.0.1)',
  '启用后监听此地址': 'Listens on this address once enabled',
  '已启用': 'Enabled',
  '未启用': 'Disabled',
  '启用': 'Enable',
  '关闭本地 {label} 代理': 'Disable local {label} proxy',
  '启用本地 {label} 代理': 'Enable local {label} proxy',
  '端口': 'Port',
  '本地 {label} 端口': 'Local {label} port',
  '应用 {label} 端口': 'Apply {label} port',
  '请输入本地 {label} 端口': 'Enter the local {label} port',
  '请输入本地 HTTP 端口': 'Enter the local HTTP port',
  '请输入本地 SOCKS5 端口': 'Enter the local SOCKS5 port',
  '请输入混合代理端口': 'Enter the mixed proxy port',
  '端口需为 1024–65535 之间的整数': 'Port must be an integer between 1024 and 65535',
  '端口未修改': 'Port unchanged',
  '请输入延迟测试地址': 'Enter a latency test URL',
  '请输入以 http:// 或 https:// 开头的完整地址':
    'Enter a full URL starting with http:// or https://',
  '仅支持 http:// 或 https:// 地址': 'Only http:// and https:// URLs are supported',
  '地址缺少主机名': 'The URL is missing a hostname',
  '地址格式无效，请检查后重试': 'Invalid URL format. Check it and try again.',

  // ── engine status ──────────────────────────────────────────────────────
  '引擎状态': 'Engine status',
  '本机独立引擎与代理核心的实时状态。管理 API 与核心 API 只监听 127.0.0.1，不向局域网暴露。':
    'Live status of the local engine and proxy core. The management API and core API listen only on 127.0.0.1 and are never exposed to the LAN.',
  '刷新中…': 'Refreshing…',
  '刷新状态': 'Refresh status',
  '本机引擎': 'Local engine',
  '混合端口': 'Mixed port',
  '局域网可访问': 'Reachable on LAN',
  '仅 127.0.0.1': '127.0.0.1 only',
  '就绪': 'Ready',
  '启动中': 'Starting…',
  '未就绪': 'Not ready',
  'API 端口 {port}': 'API port {port}',
  '仅监听 127.0.0.1': 'Listening on 127.0.0.1 only',
  '同步中': 'Syncing…',
  '正在连接': 'Connecting',
  '正在断开连接': 'Disconnecting',
  '正在重载': 'Reloading',
  '正在同步': 'Syncing',
  '正在切换代理模式…': 'Switching proxy mode…',
  '正在应用 TUN…': 'Applying TUN…',
  '正在切换系统代理…': 'Switching system proxy…',
  '正在重载引擎…': 'Reloading engine…',
  '正在切换节点…': 'Switching node…',
  '正在测速…': 'Testing speed…',
  '核心版本': 'Core version',
  '引擎版本': 'Engine version',
  '运行时长': 'Uptime',
  '系统代理': 'System proxy',
  '已开启': 'On',
  '未开启': 'Off',
  ' · 当前权限不可用': ' · permissions unavailable',
  '管理 API': 'Management API',

  // ── local data & diagnostics ───────────────────────────────────────────
  '本机数据与诊断': 'Local data & diagnostics',
  '节点、订阅、规则、日志与每日流量都保存在本机应用数据目录；复制出的诊断信息不包含管理口令、节点密钥与订阅地址。':
    'Nodes, subscriptions, rules, logs, and daily traffic are stored in the local app data directory. Copied diagnostics never include admin tokens, node keys, or subscription URLs.',
  '正在读取本机引擎设置与目录…': 'Reading local engine settings and directories…',
  '本机数据目录': 'Local data directories',
  '数据目录': 'Data directory',
  '运行配置': 'Runtime config',
  '日志目录': 'Logs directory',
  '规则目录': 'Rules directory',
  '核心目录': 'Cores directory',
  '复制{label}路径': 'Copy {label} path',
  '已复制{label}': 'Copied {label}',
  '已复制': 'Copied',
  '未读取到本机数据目录，请先重试刷新引擎设置。':
    'Couldn’t read the local data directories. Try refreshing the engine settings first.',
  '已复制诊断': 'Diagnostics copied',
  '复制诊断信息': 'Copy diagnostics',
  '正在重载…': 'Reloading…',
  '重载本机引擎': 'Reload local engine',
  '重置界面设置': 'Reset interface settings',
  '所有数据只保存在本机应用数据目录；无需账号，也不会上传到云服务。界面仅通过 127.0.0.1 回环 API 与本机核心通信。':
    'All data stays in the local app data directory. No account is needed and nothing is uploaded to a cloud service. The interface talks to the local core only through the 127.0.0.1 loopback API.',

  // ── about P-BOX ────────────────────────────────────────────────────────
  '关于 P-BOX 桌面端': 'About P-BOX Desktop',
  '独立桌面端，随应用内置 {core} 核心；所有功能都在本机完成。':
    'A standalone desktop app with the bundled {core} core; everything runs locally.',
  '应用版本': 'App version',
  '开发模式': 'Development build',
  '独立桌面端': 'Standalone desktop app',
  '运行平台': 'Platform',
  '当前外观': 'Current appearance',
  '当前核心': 'Current core',
  ' · 已就绪': ' · Ready',
  ' · 未检测到': ' · Not detected',
  '核心来源': 'Core source',
  '更新方式': 'Updates',
  '随 P-BOX 桌面端应用发布': 'Ships with P-BOX Desktop releases',
  '核心以当前系统用户运行；TUN 模式可能需要管理员 / root 权限。P-BOX 无需账号或云服务，节点、规则与流量数据都留在本机。':
    'The core runs as the current system user; TUN mode may require administrator / root privileges. P-BOX needs no account or cloud service — nodes, rules, and traffic data all stay on this device.',
  '以上设置都保存在这台电脑上；P-BOX 不会把节点、规则或流量数据发送到远程服务器。':
    'All of these settings are stored on this computer. P-BOX never sends node, rule, or traffic data to a remote server.',

  // ── toasts, confirms & actions ─────────────────────────────────────────
  '已切换为「{name}」外观': 'Switched appearance to “{name}”',
  '皮肤只改变桌面端界面，不影响代理与分流规则':
    'Skins only change the desktop interface; they don’t affect the proxy or routing rules.',
  '混合代理端口已更新': 'Mixed proxy port updated',
  '已保存为 {port}；若代理正在运行，核心会短暂重启以应用新端口':
    'Saved as {port}. If the proxy is running, the core restarts briefly to apply the new port.',
  '更新混合代理端口失败': 'Failed to update the mixed proxy port',
  '已启用本地 {label} 代理': 'Local {label} proxy enabled',
  '已关闭本地 {label} 代理': 'Local {label} proxy disabled',
  ' · 局域网已开放': ' · LAN access enabled',
  ' · 仅本机 127.0.0.1 可访问': ' · local access only (127.0.0.1)',
  '；与混合端口共用节点与分流规则': '; shares nodes and routing rules with the mixed port',
  '，运行中的核心会短暂重启': ', and the running core will restart briefly',
  '本机 {label} 入站已关闭；混合端口与其它入站不受影响':
    'The local {label} inbound is off; the mixed port and other inbounds are unaffected.',
  '启用本地 {label} 代理失败': 'Failed to enable the local {label} proxy',
  '关闭本地 {label} 代理失败': 'Failed to disable the local {label} proxy',
  '本地 {label} 端口已更新': 'Local {label} port updated',
  '已启用，核心会短暂重启以应用新端口':
    'Enabled; the core restarts briefly to apply the new port',
  '已启用，下次连接时使用新端口': 'Enabled; the new port will be used on next connection',
  '已保存，启用本地 {label} 代理后生效':
    'Saved. It takes effect once the local {label} proxy is enabled.',
  '更新本地 {label} 端口失败': 'Failed to update the local {label} port',
  '已允许局域网连接': 'LAN connections allowed',
  '已关闭局域网连接': 'LAN connections disabled',
  '同一局域网设备可通过本机 IP 访问混合端口 {port} 及已启用的本地 HTTP / SOCKS5 端口；请只在可信网络使用':
    'Devices on the same LAN can reach the mixed port {port} and enabled local HTTP / SOCKS5 ports via this device’s IP. Use this only on trusted networks.',
  '代理端口仅本机 127.0.0.1 可访问':
    'Proxy ports are reachable only from 127.0.0.1 on this device',
  '更新局域网设置失败': 'Failed to update LAN access',
  '默认延迟测试地址已更新': 'Default latency test URL updated',
  '更新延迟测试地址失败': 'Failed to update the latency test URL',
  '已恢复默认外观': 'Default appearance restored',
  '收藏节点、最近节点、测速地址与连接偏好保持不变':
    'Favorite nodes, recent nodes, test URL, and connection preferences are unchanged.',
  '复制失败': 'Copy failed',
  '当前系统不允许访问剪贴板': 'Clipboard access is not allowed on this system',
  '诊断信息已复制': 'Diagnostics copied',
  '不包含管理口令、节点密钥与订阅地址':
    'Excludes admin tokens, node keys, and subscription URLs',

  // ── confirm modals ─────────────────────────────────────────────────────
  '恢复默认外观？': 'Restore default appearance?',
  '只重置界面外观，不会改动节点、规则与测速地址。':
    'Only the interface appearance is reset. Nodes, rules, and the test URL stay as they are.',
  '取消': 'Cancel',
  '将皮肤恢复为': 'Restore the skin to',
  '，并关闭「减少动态效果」；窗口外观会自动跟随当前系统。':
    ', and turn off Reduce motion. Window appearance will keep following the current system.',
  '只重置界面外观：收藏节点、最近使用的节点、启动时自动连接、系统代理、TUN 与延迟测试地址都会保持不变。':
    'Interface appearance only: favorite nodes, recent nodes, auto-connect on launch, system proxy, TUN, and the latency test URL all remain unchanged.',
  '重载本机引擎？': 'Reload the local engine?',
  '会重启本机引擎并短暂中断当前代理连接。':
    'Restarts the local engine and briefly interrupts the current proxy connection.',
  '重载引擎': 'Reload engine',
  '重载会重启 P-BOX 的本机引擎进程，并重新建立界面与本机引擎的连接。当前代理连接与实时流量会短暂中断，随后界面会自动同步状态。':
    'Reloading restarts the P-BOX local engine process and reconnects the interface to it. The current proxy connection and live traffic are briefly interrupted, then the interface syncs automatically.',
  '节点、订阅、规则与设置都保存在本机应用数据目录，不会丢失；重载完成后如需继续代理，请确认连接状态。':
    'Nodes, subscriptions, rules, and settings are stored in the local app data directory and won’t be lost. After the reload completes, check the connection status if you want to keep using the proxy.',
}

export default dict
