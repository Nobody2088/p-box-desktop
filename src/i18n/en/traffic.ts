/**
 * English dictionary — Traffic page + shared TrafficChart.
 * Keys are normalised Chinese source strings; `{name}` placeholders are
 * interpolated by the i18n core. English plural forms use `one|many` with the
 * first numeric placeholder deciding the form.
 */
const dict: Record<string, string> = {
  // page header & actions
  '流量统计': 'Traffic',
  '查看本机核心的实时吞吐、按日累计的流量历史，以及按实际出口节点统计的上传、下载和占比。数据只保存在这台电脑上。':
    'See live throughput from the local core, daily traffic history, and upload, download and share by actual exit node. Data stays on this computer.',
  '刷新连接状态与流量历史': 'Refresh connection status and traffic history',
  '刷新中…': 'Refreshing…',
  '前往查看本机核心的实时日志': "Open the local core's live log",
  '查看连接日志': 'View connection logs',

  // summary stat cards
  '当前下载': 'Current download',
  '当前上传': 'Current upload',
  '实时采样 · 本机核心': 'Live sample · local core',
  '代理未连接': 'Proxy not connected',
  '近 7 天下载': '7-day download',
  '近 7 天上传': '7-day upload',
  '上传 {size}': 'Upload {size}',
  '合计 {size}': 'Total {size}',
  '近 7 天累计': '7-day total',

  // live throughput card
  '实时吞吐': 'Live throughput',
  '上下行实时速率，曲线保留最近约 60 秒。':
    'Real-time download and upload rates; the curve keeps the last 60 seconds.',
  '实时': 'Live',
  '等待流量采样…': 'Waiting for traffic samples…',
  '未连接 · 暂无实时采样': 'Not connected · no live samples',
  '最近 60 秒 · 数据来自本机核心 /connections 采样':
    "Last 60 seconds · sampled from the local core's /connections",

  // history card
  '历史流量': 'Traffic history',
  '本机按日流量记录': 'Daily traffic records on this device',
  '正在读取本机流量记录…': 'Loading local traffic records…',
  '读取流量历史失败': 'Failed to load traffic history',
  '读取本机流量记录失败': 'Failed to load local traffic records',
  '流量历史加载失败': 'Failed to load traffic history',
  '{start} 至 {end} · 共 {n} 天': '{start} – {end} · {n} days',
  ' · 可横向滚动': ' · scroll sideways',
  '流量统计时间范围': 'Traffic time range',
  '7 天': '7 days',
  '30 天': '30 days',
  '90 天': '90 days',
  '1 年': '1 year',
  '近 7 天': 'Last 7 days',
  '近 30 天': 'Last 30 days',
  '近 90 天': 'Last 90 days',
  '近 1 年': 'Last year',
  '正在加载流量历史': 'Loading traffic history',
  '还没有流量记录': 'No traffic data yet',
  '连接并开始使用后，每天的本机流量会统计在这里。':
    'Once you connect and start using P-BOX, your daily traffic will appear here.',
  '单日峰值 {size} / 天': 'Daily peak {size}',
  '{range}每日流量柱状图，下载与上传双柱': '{range} traffic chart — download and upload bars',
  '{date} 下载 {down} 上传 {up} 合计 {total}':
    '{date}\nDownload {down}\nUpload {up}\nTotal {total}',
  '未知日期': 'Unknown date',
  '区间下载': 'Download in range',
  '区间上传': 'Upload in range',
  '日均流量': 'Daily average',
  '单日峰值': 'Peak day',
  '流量统计仅保存在本机的应用数据目录，由本地引擎按天累计，不会上传到任何服务器。实时吞吐来自本机核心的 /connections 采样，历史数据直接读取自本机引擎。':
    "Traffic stats are stored only in this device's app data folder and accumulated daily by the local engine; nothing is uploaded to any server. Live throughput is sampled from the local core's /connections; history is read directly from the local engine.",

  // per-node traffic breakdown
  '节点流量明细': 'Traffic by node',
  '按实际使用的出口节点汇总所选时间范围的上传与下载；展开可查看每日明细。':
    'Upload and download for the selected range, grouped by the actual exit node in use; expand a row to see daily details.',
  '正在加载节点流量明细': 'Loading traffic by node',
  '节点流量明细加载失败': 'Failed to load traffic by node',
  '还没有节点流量明细': 'No per-node traffic yet',
  '从当前版本开始连接并产生流量后，这里会按实际出口节点分别统计上传、下载和合计。旧版本只保存总流量，无法补回节点归属。':
    'Connect and generate traffic with this version to see upload, download and total grouped by actual exit node. Older versions only stored daily totals and cannot recover node attribution.',
  '包含旧版汇总记录': 'Includes legacy daily totals',
  '{n} 天包含旧版汇总流量，无法还原到具体节点，已计入“未归属流量”。新产生的流量会按实际出口节点统计。':
    '{n} day includes legacy daily totals that cannot be split by node and is included in unattributed traffic. New traffic is attributed to the actual exit node.|{n} days include legacy daily totals that cannot be split by node and are included in unattributed traffic. New traffic is attributed to the actual exit node.',
  '节点流量': 'Node traffic',
  '直连流量': 'Direct traffic',
  '未归属流量': 'Unattributed traffic',
  '已用节点': 'Nodes used',
  '{n} 个节点': '{n} node|{n} nodes',
  '不经代理节点': 'Bypasses proxy nodes',
  '旧版总量或采样间隙': 'Legacy totals or sampling gaps',
  '区间内有流量': 'Traffic recorded in range',
  '节点流量明细表': 'Traffic by node table',
  '出口节点': 'Exit node',
  '上传': 'Upload',
  '下载': 'Download',
  '合计': 'Total',
  '占比': 'Share',
  '当前出口': 'Current exit',
  '已移除节点': 'Removed node',
  '直连': 'Direct',
  '直连（不经代理节点）': 'Direct (no proxy node)',
  '旧版汇总记录或采样间隙': 'Legacy daily total or sampling gap',
  '未知节点': 'Unknown node',
  '展开 {name} 的按日明细': 'Expand daily details for {name}',
  '收起 {name} 的按日明细': 'Collapse daily details for {name}',
  '按日明细': 'Daily details',
  '日期': 'Date',
  '统计来自本机核心 /connections 的连接计数增量，按实际出口节点归属；采样间隙和旧版汇总记录计入“未归属流量”。':
    'Attribution uses connection counter deltas from the local core /connections; sampling gaps and legacy daily totals are counted as unattributed traffic.',

  // TrafficChart default / caller-provided aria labels (shared with skin homes)
  '最近 60 秒实时流量': 'Live traffic over the last 60 seconds',
  '最近 60 秒实时流量曲线': 'Live traffic over the last 60 seconds',
  '星航实时流量图': 'Xinghang live traffic chart',
}

export default dict
