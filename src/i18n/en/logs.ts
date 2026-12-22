/**
 * English dictionary — Logs page (log viewer + recent-activity panel).
 * Keys are normalised Chinese source strings; `{name}` placeholders are
 * interpolated by the i18n core. English plural forms use `one|many` with the
 * first numeric placeholder deciding the form.
 */
const dict: Record<string, string> = {
  // page header & actions
  '连接日志': 'Connection Logs',
  '查看代理核心与桌面引擎的实时日志。记录仅保存在本机内存中。':
    'View real-time logs from the proxy core and desktop engine. Records are kept only in memory on this device.',
  '立即读取最新日志': 'Fetch the latest logs now',
  '刷新中…': 'Refreshing…',
  '暂停自动刷新（当前日志保留在屏幕上）': 'Pause auto-refresh (current logs stay on screen)',
  '继续每 3 秒自动刷新': 'Resume auto-refresh every 3 seconds',
  '暂停刷新': 'Pause refresh',
  '继续刷新': 'Resume refresh',
  '复制全部 {n} 行日志（不含行号）': 'Copy all logs ({n}, no line numbers)',
  '暂无日志可复制': 'No logs to copy',
  '复制全部': 'Copy all',
  '前往查看实时吞吐与按日流量历史': 'Open live throughput and daily traffic history',
  '查看流量统计': 'View traffic stats',
  '自动刷新 · {s}s': 'Auto-refresh · {s}s',
  '自动刷新已暂停': 'Auto-refresh paused',

  // stat cards
  '日志行数': 'Log lines',
  '环形缓冲 · 最多 {n} 行': 'Ring buffer · up to {n} lines',
  '读取失败，请看下方提示': 'Load failed — see the notice below',
  '红色行需要优先关注': 'Red rows need attention',
  '没有错误日志': 'No errors logged',
  '警告 / 信息': 'Warnings / info',
  '调试 {debug} 行 · 筛选后 {shown} 行': 'Debug {debug} · {shown} shown',
  '自动刷新': 'Auto-refresh',
  '每 3 秒': 'Every 3s',
  '已暂停': 'Paused',
  '正在拉取最新日志': 'Fetching latest logs',
  '{s}s 后拉取': 'Next fetch in {s}s',
  '点击继续恢复': 'click to resume',

  // core logs section / toolbar
  '核心日志': 'Core logs',
  '本机核心与桌面引擎的 stdout / stderr · 内存环形缓冲约 {n} 行':
    'stdout / stderr from the local core and desktop engine · in-memory ring buffer of about {n} lines',
  '搜索日志关键词…': 'Search log keywords…',
  '搜索日志': 'Search logs',
  '清空搜索': 'Clear search',
  '日志级别': 'Log level',
  '显示': 'Showing',
  '行': 'lines',
  '共 {n} 行': '{n} line|{n} lines',
  '正在读取本机日志': 'Loading local logs',
  '读取本机日志失败': 'Failed to load local logs',
  '读取连接日志失败': 'Failed to load connection logs',
  '重试中…': 'Retrying…',
  '暂无日志': 'No logs yet',
  '本机核心已连接，暂时还没有日志输出；有新输出时会自动显示在这里。':
    'The local core is connected but has not produced any logs yet. New output will appear here automatically.',
  '连接后核心日志会显示在这里。': 'Core logs will appear here once you connect.',
  '刷新连接状态': 'Refresh connection status',
  '刷新失败，当前显示的是上次读取的日志。':
    'Refresh failed — showing the logs from the last successful read.',
  '没有匹配的日志': 'No matching logs',
  '当前关键词或级别下没有结果，换个关键词或放宽级别再试试。':
    'Nothing matches the current keyword or level. Try a different keyword or broaden the level.',
  '清空筛选': 'Clear filters',
  '本机核心日志': 'Local core logs',
  '滚动到最新日志': 'Scroll to the latest log',
  '跳到最新': 'Jump to latest',
  '上次刷新 {time}': 'Last refreshed {time}',
  '已刷新 {n} 次': '{n} refresh|{n} refreshes',
  '复制筛选结果': 'Copy filtered results',

  // recent activity side panel
  '最近操作': 'Recent activity',
  '本机桌面端里最近发生的连接、切换与设置操作。':
    'Recent connection, switching, and settings actions on this device.',
  '最近 {n} 条': 'Last {n}',
  '暂无操作记录': 'No recent activity',
  '连接、断开、切换节点或修改设置后，这里会记下刚才做了什么。':
    'Connecting, disconnecting, switching nodes, or changing settings will be recorded here.',
  '仅记录本次运行的本机操作，不会发送到网络；重启应用后清空。':
    'Only actions from this run are recorded locally and never sent over the network. Cleared when the app restarts.',

  // filter values / activity kind labels (shared keys)
  '全部': 'All',
  '连接': 'Connect',
  '断开': 'Disconnect',
  '设置': 'Settings',
  '调试': 'Debug',
  '规则': 'Rule',
  '全局': 'Global',
  '直连': 'Direct',

  // notifications
  '暂无可复制的日志': 'No logs to copy',
  '等待本机核心输出日志后再试': 'Wait for the local core to output logs, then try again.',
  '已复制全部日志': 'Copied all logs',
  '已复制筛选结果': 'Copied filtered results',
  '共 {n} 行，已写入系统剪贴板':
    '{n} line copied to the clipboard|{n} lines copied to the clipboard',
  '复制失败': 'Copy failed',
  '当前系统不允许访问剪贴板': 'Clipboard access is not allowed on this system.',

  // footnote
  '日志由本机核心与桌面引擎写入内存环形缓冲（约最近 {n} 行），不落盘、不做文件管理，重启应用后清空；内容可能包含节点地址与连接信息，分享或反馈前请留意脱敏。':
    'Logs from the local core and desktop engine go into an in-memory ring buffer (about the last {n} lines). They are not written to disk or managed as files, and are cleared when the app restarts. Entries may contain node addresses and connection details — redact them before sharing or reporting.',

  // activity text produced by usePbox / the local engine (translated at render)
  'P-BOX 本机引擎已就绪': 'P-BOX local engine ready',
  '本机引擎已重启': 'Local engine restarted',
  '代理已连接': 'Proxy connected',
  '代理已断开': 'Proxy disconnected',
  '已开启系统代理': 'System proxy enabled',
  '已关闭系统代理': 'System proxy disabled',
  '已开启 TUN 模式': 'TUN mode enabled',
  '已关闭 TUN 模式，恢复系统代理': 'TUN mode disabled; system proxy restored',
  '已切换到 {name}': 'Switched to {name}',
  '代理模式已切换为{mode}': 'Proxy mode switched to {mode}',
  '已完成 {n} 个节点的延迟测速': 'Latency tested for {n} node|Latency tested for {n} nodes',
  '无法确认代理状态': 'Unable to confirm proxy status',
  '核心已运行，连接流程未完成': 'Core is running, but the connection did not complete',
  '核心已停止，断开流程未完成': 'Core is stopped, but disconnecting did not complete',
  '连接失败': 'Connection failed',
  '断开连接失败': 'Disconnect failed',
}

export default dict
