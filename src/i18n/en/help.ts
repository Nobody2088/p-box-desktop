export default {
  '按订阅查看节点与暂停订阅': 'View a group or pause a subscription',
  '点击节点列表上方的分组或订阅管理中的名称，查看该组节点。切换分组会清空筛选和勾选。未勾选节点时，列表测速测试筛选后已启用的节点；勾选节点后，列表延迟、下载测速与混合测速只测试所选节点。':
    'Click a source above the node list or a subscription name in Subscriptions. Changing groups clears filters and selections. Without selected nodes, list tests cover visible enabled nodes. With selected nodes, latency, download and mixed tests cover only the selected nodes.',
  '关闭订阅会清除本组节点、手动编辑、收藏、测速记录和 Mieru 前置，保留名称、地址和更新间隔。只想暂停自动刷新时，请关闭自动更新。': 'Turning a subscription off removes its nodes, edits, favorites, test history and Mieru front proxy. Its name, URL and interval are kept. To pause scheduled updates only, turn off auto updates.',
  '重新开启时会重新拉取节点。仅完全匹配时恢复原前置，否则请先重新设置 Mieru 前置或明确选择关闭前置。': 'Re-enabling fetches the nodes again. Only an exact match restores the previous front proxy. Otherwise set it up again or explicitly turn it off.',
  'macOS 上如何隐藏、恢复和退出？': 'How do I hide, restore and quit P-BOX on macOS?',
  '关闭主窗口、按 ⌘Q 或在程序坞选择「退出」时，P-BOX 会隐藏窗口并在后台继续运行代理与定时更新；隐藏后程序坞图标会收起。':
    'Closing the main window, pressing ⌘Q, or choosing Quit in the Dock hides P-BOX and keeps the proxy and scheduled updates running in the background. The Dock icon is hidden while P-BOX runs in the background.',
  '点击屏幕顶部菜单栏的 P-BOX 图标可打开快捷面板，再点「打开主窗口」；右键点击该图标可选择「显示 P-BOX」，应用菜单中也有「显示主窗口」（⌘⇧H）。':
    'Click the P-BOX icon in the menu bar at the top of the screen to open the quick panel, then choose Open main window. Right-click that icon and choose Show P-BOX, or use Show Main Window (⌘⇧H) in the app menu.',
  '要停止代理并真正退出，请右键点击菜单栏的 P-BOX 图标，选择「退出 P-BOX」。':
    'To stop the proxy and quit completely, right-click the P-BOX icon in the menu bar and choose Quit P-BOX.',
  '外观和活动连接': 'Appearance and active connections',
  '在「设置」中切换三套皮肤或调整动态效果。皮肤只影响外观，不会切换节点或代理模式。':
    'Choose one of three skins or adjust motion in Settings. Changing a skin leaves your node and proxy mode unchanged.',
  '在「高级」查看内置魔改 sing-box 核心的版本和路径，查看或断开活动连接。应用可能会自动重新建立连接。':
    'In Advanced, check the bundled P-BOX modified sing-box version and path. You can inspect or close active connections there. Apps may reconnect automatically.',
  '连接入门':
    'Get started',
  '节点与订阅':
    'Nodes & feeds',
  '测速与排查':
    'Tests & errors',
  '工具与隐私':
    'Tools & privacy',
  '快捷键与关于':
    'Shortcuts & about',
  '搜索帮助，如订阅、TUN、DNS':
    'Search help for subscriptions, TUN, DNS…',
  '搜索帮助':
    'Search help',
  '清空搜索':
    'Clear search',
  '帮助主题':
    'Help topics',
  '没有找到匹配的帮助内容':
    'No matching help topics',
  '试试更短的关键词，或清空搜索查看全部主题。':
    'Try a shorter keyword or clear your search to browse topics.',
  '找到 {n} 项':
    '{n} result|{n} results',
  '关闭帮助后可使用页面快捷键。输入时快捷键暂停。':
    'Close Help to use page shortcuts. Shortcuts pause while you type.',
  '本地核心、连接设置与常见问题':
    'Local core, connection settings and troubleshooting',
  '第一次连接':
    'Your first connection',
  '在「节点」中用「添加订阅」粘贴完整订阅地址，或用「添加节点」粘贴分享链接。也可以选择「手动添加」填写参数。':
    'In Nodes, paste the full subscription URL into Add subscription, paste a share link into Add node, or choose Add manually to enter connection details.',
  '启用节点并点「使用」。初次使用建议在「设置」开启系统代理，选择规则模式。在「概览」点击圆盘中央连接。':
    'Enable a node and click Use. For a first connection, we recommend System proxy and Rule mode in Settings. In Overview, click the button in the center of the dial to connect.',
  '显示「已连接」后，在「网络工具 → IP 查询」查询当前出口。断开时也能预选节点，下次连接生效。':
    'Once connected, check the current exit under Network tools → IP lookup. A node selected while offline takes effect on the next connection.',
  '系统代理和 TUN 怎么选？':
    'System proxy or TUN?',
  '浏览器等遵循系统代理的应用会使用本机混合端口。应用若忽略系统代理，可在应用内手动指定代理，或试用 TUN 虚拟网卡。':
    'Browsers and other apps that honor system proxy settings use the local mixed port. For other apps, configure a proxy in the app or try the TUN virtual interface.',
  '两种模式互斥。TUN 可能需要管理员授权。关闭 TUN 会切回系统代理，切换时连接会短暂中断。':
    'Only one mode can be active. TUN may need administrator approval. Turning TUN off restores System proxy and may briefly interrupt traffic.',
  '为什么有些网站仍走直连？':
    'Why do some sites still connect directly?',
  '「规则模式」按分流规则处理流量。在「分流规则」检查匹配顺序、目标分组和绑定节点。直连分组从本机发出，拦截分组拒绝连接。':
    'Rule mode follows your routing rules. Check their order, destination group and assigned nodes in Routing rules. Direct groups use the local network. Block groups reject connections.',
  '切到「全局模式」对比，直连模式会绕过节点。规则集可单独或全部更新，也可定时更新和切换下载源。':
    'Compare with Global mode. Direct mode bypasses nodes. Update one or all rule sets, schedule updates or change the download source.',
  '应用需要手动填写代理？':
    'Configure a proxy in another app',
  '在「设置 → 本机端口与测速」查看混合端口，默认 7890。连接后，应用可用 HTTP 或 SOCKS5 连接 127.0.0.1 和该端口。':
    'Check the mixed port in Settings → Local ports & speed test. It defaults to 7890. Once connected, point the app’s HTTP or SOCKS5 proxy at 127.0.0.1 on that port.',
  '独立 HTTP 和 SOCKS5 端口默认关闭。开启后默认分别为 7892 和 7891。允许局域网连接会开放已启用的端口，仅在可信网络使用。':
    'Separate HTTP and SOCKS5 listeners are off by default. Their default ports are 7892 and 7891 respectively. Allow LAN access exposes enabled ports to the local network. Use it only on trusted networks.',
  '已连接却无法上网？':
    'Connected but no internet?',
  '先测试当前节点延迟，再确认应用使用的代理端口和「设置」一致。检查是否有其他代理、VPN 或 TUN 正在接管流量。':
    'Test the selected node’s latency. Check that the app uses the port shown in Settings and that another proxy, VPN or TUN is not handling traffic.',
  '若断开后仍异常，检查系统代理是否仍指向本机。看到恢复失败提示时，按提示重试开关，并在「连接日志」查看错误。':
    'If access fails after disconnecting, check whether the system proxy still points to this device. If restoration failed, retry the switch as prompted and review Connection logs.',
  '订阅如何自动识别？':
    'How subscription detection works',
  '用「添加订阅」粘贴提供方给出的完整 HTTP(S) 地址，保留原有参数。应用可能用不同客户端标识多次请求同一地址，以补齐缺少的协议。':
    'Paste the provider’s complete HTTP(S) address into Add subscription. Keep all query parameters. P-BOX may request the same URL using different client identifiers to recover missing protocols.',
  '可解析分享链接、Base64、sing-box JSON 和含 proxies 列表的 Clash YAML 或 JSON。只提取节点，不应用订阅里的路由、脚本或远程提供方。':
    'Supported inputs include share links, Base64, sing-box JSON and Clash YAML or JSON with an inline proxies list. Only nodes are imported. Profile routes, scripts and remote providers are ignored.',
  '设置每个订阅的更新间隔':
    'Set each subscription’s schedule',
  '在「节点 → 订阅管理」打开对应订阅的自动更新设置。默认每 6 小时，可选 12 或 24 小时、自定义整小时或整天，也可单独关闭。':
    'In Nodes → Subscriptions, open the update settings for one feed. The default is every 6 hours. Choose 12 or 24 hours, enter whole hours or days, or turn it off for that feed.',
  '应用运行时才会自动刷新，关闭后仍可手动刷新。更新正在使用的订阅会重载核心。刷新失败时保留原配置，可查看失败提示和下次更新时间。':
    'Automatic refresh runs while the app is open. Manual refresh is always available. Updating an active feed reloads the core. A failed refresh keeps the previous settings. Check the error and next update time.',
  '为什么只导入了部分节点？':
    'Why were some nodes skipped?',
  '查看导入结果里的跳过原因。重复项、缺少凭据、核心校验失败或依赖本机文件的节点可能被跳过。通过配置校验仍需实测连通性。':
    'Review the skipped items. Duplicates, missing credentials, unsupported core options and local file references can prevent import. Test connectivity after validation.',
  'SSH 需提供 host_key。Naive 缺少 Cronet，WireGuard 需要独立端点。遇到证书或 REALITY 限制，请向提供方索取兼容配置。':
    'SSH requires host_key. Naive needs Cronet, which is missing here. WireGuard requires a separate endpoint. Ask the provider for a compatible profile if certificate or REALITY checks fail.',
  '同名节点与国旗':
    'Duplicate names and flags',
  '节点保留提供方的原名。同名时可按来源分组，按协议筛选，再查看服务器和端口。':
    'Nodes keep their original names. To distinguish duplicates, group by source, filter by protocol and compare servers and ports.',
  '优先采用名称中的国旗或明确地区。缺少线索时，用服务器 IP 查询本地地区库，域名可能需要先解析。国旗无法确定真实出口。':
    'An explicit flag or region in the name takes priority. Otherwise, P-BOX looks up the server IP in a local database and may resolve a hostname first. The flag cannot confirm the exit location.',
  '查看和编辑节点':
    'View and edit a node',
  '点击节点名称或编辑图标，核对地址、端口和协议参数，再点「保存节点」。本地修改的连接参数会在订阅刷新后保留。':
    'Click the node name or edit icon. Review the address, port and protocol settings, then click Save node. Local connection edits survive subscription refreshes.',
  '上游更换地址时可能出现新节点。只删除节点，刷新后可能再次导入。删除订阅会一并移除其节点。':
    'A changed server address may create a new node. A deleted node can return on refresh. Removing a subscription removes its nodes too.',
  '复制节点 URL 前要注意什么？':
    'Before copying a node URL',
  '在节点行点击复制图标。若分享链接无法完整保留当前参数，导出可能被拒绝。可打开详情核对配置。':
    'Click the copy icon in the node row. Export can be refused if a share link cannot preserve all current settings. Open the node details to review them.',
  '链接可能含密码或密钥。仅粘贴到可信应用，使用后清理剪贴板及历史记录，注意跨设备同步。':
    'Links can contain passwords or keys. Paste only into a trusted app. Clear your clipboard and its history afterward, and check cross-device clipboard sync.',
  '延迟测的是什么？':
    'What does latency measure?',
  '点击单个节点的延迟测试，或用「列表延迟」批量测试。RealPing 经节点访问测试网址两次，取较短的有效耗时，单位为毫秒。':
    'Test one node or use Test latency. RealPing makes two requests through the node to the test URL and reports the shorter valid time in milliseconds.',
  '在「设置 → 本机端口与测速」修改延迟测试地址。如果只有该地址无法访问，可换一个可信且响应较小的网址复测。':
    'Change the test URL in Settings → Local ports & speed test. If only that address is unreachable, retry with a trusted URL that returns a small response.',
  '逐个下载还是混合测速？':
    'Sequential or mixed tests?',
  '「下载测速」逐个测试所选节点；未勾选任何节点时，测试当前列表中已启用的节点，延迟检查通过后再下载。「混合测速」最多同时测试 10 个节点（有勾选时仅测试所选节点），带宽会被共享。比较单个节点时建议逐个测试。':
    'Download test checks selected nodes one at a time; with no selection it tests enabled nodes in the current list, downloading only after a successful latency check. Mixed test shares bandwidth across up to 10 nodes (selected nodes only when you have a selection). Use sequential tests to compare individual nodes.',
  '下载会消耗流量。显示的是采样峰值，受测试源和本机网络影响。用「停止测速」或 Esc 会取消当前任务及排队项，但不会离开节点页。':
    'Downloads use data. The sampled peak depends on the test server and local network. Stop testing or press Esc to cancel active and queued tests without leaving the Nodes page.',
  '为什么刷新后还有上次的结果？':
    'Why do previous results remain?',
  '节点的延迟和下载结果保存在本机，重启或刷新订阅后仍可显示。它们反映上次测试时的网络状况，需要当前结果时请重新测速。':
    'Latency and download results are saved locally and can remain after a restart or subscription refresh. They reflect conditions at test time. Run another test for a current reading.',
  '节点的连接参数改变后，旧结果可能不再适用。「网络工具 → 网络测速」另有测速历史。':
    'After connection settings change, previous measurements may no longer apply. The speed test in Network tools keeps separate history.',
  '连接超时、连接失败或核心错误':
    'Timeout, connection or core errors',
  '超时或连接失败时，先检查本机网络、服务器地址和端口，再换一个节点和测试网址交叉验证。':
    'For a timeout or connection failure, check the local network, server address and port. Retry with another node and a different test URL.',
  '「测速配置无效」时检查节点参数。若提示测速核心启动失败，在「高级」确认核心信息，再查看「连接日志」中的启动错误。':
    'For an invalid test configuration, check the node settings. If the test core cannot start, check the core details in Advanced and review startup errors in Connection logs.',
  'TLS 握手或 REALITY 验证失败':
    'TLS handshake or REALITY verification failed',
  '先校准系统时间，核对服务器名称 SNI 和证书。REALITY 还要核对公钥、短 ID 与提供方要求的验证参数。':
    'Check the system clock, server name (SNI) and certificate. For REALITY, check the public key, short ID and any extra verification parameters required by the provider.',
  '先刷新订阅，再对照本地编辑的参数。若仍失败，向提供方确认服务状态，保留证书校验。':
    'Refresh the subscription and compare any local edits with the provider’s settings. If the error persists, ask the provider about service status. Keep certificate verification enabled.',
  '站点直连与代理出口':
    'Site checks and proxy exits',
  '「站点连通」从本机发起 TCP 或 ICMP 检测，不主动使用节点。系统路由、网关、VPN 或 TUN 仍可能影响路径。ICMP 超时也可能是站点不回应。':
    'Site checks start TCP or ICMP probes locally without explicitly using a node. System routes, gateways, VPNs and TUN can still affect the path. Some sites ignore ICMP.',
  '要核对代理出口，连接节点后在「IP 查询」选择查询当前出口。断开时查询到的是本机网络的公网出口。':
    'To check the proxy exit, connect and use the current exit option in IP lookup. When disconnected, you see the public exit of your local network.',
  '如何看 DNS 泄漏检测结果？':
    'Read a DNS leak test',
  '连接节点，切换到规则或全局模式，在「网络工具 → DNS 泄漏检测」开始检测。通过运行中的核心查询，并把观察到的解析器与预期 DNS 对照。':
    'Connect in Rule or Global mode and run DNS leak test in Network tools. Queries use the running core. Compare the observed resolvers with your expected DNS service.',
  '未发现解析器或上游报错时无法判断。到「高级 → DNS」检查代理与直连 DNS 并测试解析。单次检测不能覆盖所有应用。':
    'No resolvers or an upstream error means the test is inconclusive. In Advanced → DNS, check proxy and direct DNS and test resolution. One test cannot cover every app.',
  '选择合适的网络工具':
    'Choose the right diagnostic',
  '「网络测速」可对比直连与代理，查看延迟、抖动、下载和上传。代理测速需要先连接节点。':
    'Speed test compares direct and proxy paths and shows latency, jitter, download and upload rates. Connect first to test the proxy path.',
  'Ping 用于检查响应，证书检测用于检查网站证书。仅对获授权的目标做端口扫描。':
    'Use Ping to check responses and the certificate tool to inspect a site’s certificate. Scan ports only on systems you have permission to test.',
  '哪些数据会离开本机？':
    'What leaves this device?',
  '节点、订阅、分流配置和测速记录保存在本机。订阅和规则集更新会联系提供方，解析、代理、测速和网络诊断会访问对应的节点或服务。':
    'Nodes, subscriptions, routing settings and test results are stored locally. Feed and rule set updates contact providers. DNS, proxy traffic, tests and diagnostics contact the relevant nodes or services.',
  '排查问题时可查看「流量统计」和「连接日志」。分享截图或日志前，遮盖订阅 URL、令牌、节点凭据和 IP 地址。':
    'Check Traffic and Connection logs when troubleshooting. Before sharing screenshots or logs, redact subscription URLs, tokens, node credentials and IP addresses.',
} satisfies Record<string, string>
