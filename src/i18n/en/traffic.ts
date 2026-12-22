/**
 * English dictionary — Traffic page + shared TrafficChart.
 * Keys are normalised Chinese source strings; `{name}` placeholders are
 * interpolated by the i18n core. English plural forms use `one|many` with the
 * first numeric placeholder deciding the form.
 */
const dict: Record<string, string> = {
  // page header & actions
  '流量统计': 'Traffic',
  '查看本机核心的实时吞吐，以及由本地引擎按日累计的流量历史。数据只保存在这台电脑上。':
    'See live throughput from the local core and daily traffic history accumulated by the local engine. Data stays on this computer.',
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

  // TrafficChart default / caller-provided aria labels (shared with skin homes)
  '最近 60 秒实时流量': 'Live traffic over the last 60 seconds',
  '最近 60 秒实时流量曲线': 'Live traffic over the last 60 seconds',
  '星航实时流量图': 'Xinghang live traffic chart',
}

export default dict
