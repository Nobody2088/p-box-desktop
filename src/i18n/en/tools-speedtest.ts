/**
 * English dictionary — Network Tools · Speed Test dashboard
 * (`src/components/networktools/SpeedTestTab.tsx`).
 *
 * Keys are normalised Chinese source strings; `{name}` placeholders are
 * interpolated by the i18n core. Pure plural templates use the `one|many`
 * pipe form (only when a single numeric variable is involved).
 *
 * Notes:
 *  - Speed-test source descriptions come from the backend (`s.description`,
 *    `source_name`); the three built-in descriptions live in `en/api.ts` and
 *    are reached through `t(...)` lookup order. Source names are wrapped in
 *    `t(...)` too so backend-localised names keep working.
 *  - Server names, sponsors, locations and timestamps are device/user data and
 *    stay verbatim.
 */
const dict: Record<string, string> = {
  /* ───────────── hero / stage ───────────── */
  '网络测速': 'Speed Test',
  '多源双向测速 · 实时仪表 · 采样曲线 · 本机历史':
    'Multi-source up/down tests · Live gauge · Sample chart · Local history',
  '已连接节点': 'Node connected',
  '未连接节点': 'Node not connected',
  '实时状态': 'Live status',
  '总进度': 'Overall progress',
  '测速总进度': 'Speed test progress',
  '阶段进度': 'Phase progress',
  '已用': 'Elapsed',
  '已用时间': 'Elapsed',
  '当前代理': 'Current proxy',
  '直连': 'Direct',
  '开始测速': 'Start test',
  '停止测速': 'Stop test',
  '重置': 'Reset',
  '测速进行中，请保持网络连接；可随时停止。': 'Test in progress. Keep your network connected; you can stop at any time.',
  '经当前 P-BOX 节点测速，流量会消耗节点配额。': 'Tests through the current P-BOX node. Traffic counts toward your node quota.',
  '代理尚未连接：开始测速时将由引擎返回错误。': 'Proxy is not connected. The engine will return an error when you start.',
  '绕过代理节点，直接使用本机网络测速。': "Bypasses proxy nodes and tests directly over this device's network.",
  '实时指标': 'Live metrics',
  '延迟': 'Latency',
  '抖动': 'Jitter',
  '下载': 'Download',
  '上传': 'Upload',
  '峰值下载': 'Peak download',
  '峰值上传': 'Peak upload',
  '测速已停止': 'Test stopped',
  '本次测速未完成，不会写入历史记录。可调整设置后重新开始。':
    'The test did not finish and was not saved to History. Adjust settings and start again.',
  '当前尚未连接节点。请先连接节点，或切换为「直连」后重新测速。':
    'No node is connected. Connect a node or switch to Direct, then run the test again.',
  '可检查网络或更换测速源后重新开始；历史记录不受影响。':
    'Check your network or choose another source, then try again. History is not affected.',

  /* ───────────── phase labels / badges / status copy ───────────── */
  '准备就绪': 'Ready',
  '就绪': 'Ready',
  '延迟测量中…': 'Measuring latency…',
  '正在测试下载': 'Testing download',
  '正在测试上传': 'Testing upload',
  '测速完成': 'Test complete',
  '测速失败': 'Test failed',
  '已停止': 'Stopped',
  '完成': 'Done',
  '失败': 'Failed',
  '正在测量延迟': 'Measuring latency',
  '正在测量延迟…': 'Measuring latency…',
  '选择测速源与出口后开始。先测延迟与抖动，再依次采样下载与上传。':
    'Choose a source and route, then start. Latency and jitter are tested first, followed by download and upload sampling.',
  '正在探测出口的延迟与抖动；完成后立即进入下载采样。':
    'Probing route latency and jitter; download sampling starts as soon as this finishes.',
  '多线程下载采样中，实时速率、仪表与曲线同步刷新。':
    'Multithreaded download sampling in progress; live speed, gauge, and chart update together.',
  '下载采样已完成，正在测量上行带宽并绘制上传曲线。':
    'Download sampling is complete. Measuring upload bandwidth and plotting the upload curve.',
  '延迟、下载与上传采样全部完成，成绩已整理到下方结果卡。':
    'Latency, download, and upload sampling are complete. Results are in the card below.',
  '本次测速未能完成，请查看下方提示，修正后重新开始。':
    'This test could not finish. Check the message below, fix the issue, then start again.',
  '本次测速已中止，不会写入历史记录；可调整设置后重新开始。':
    'This test was stopped and was not saved to History. Adjust settings and start again.',

  /* ───────────── gauge / stepper ───────────── */
  '测速仪表：{value} {unit}，{label}': 'Speed gauge: {value} {unit}, {label}',
  '实时速率': 'Live speed',
  '测速阶段': 'Test phases',

  /* ───────────── chart empty states / legend / peaks ───────────── */
  '速度曲线待命中': 'Speed chart standing by',
  '点击「开始测速」，下载 / 上传的实时采样会在这里逐点绘制。':
    'Select "Start test" and live download / upload samples will be plotted here point by point.',
  '延迟测量完成后，将开始下载采样并绘制速度曲线。':
    'After latency is measured, download sampling starts and the speed chart is drawn.',
  '等待首个采样点…': 'Waiting for the first sample…',
  '下载采样约每 200 ms 到达一个点，曲线会实时生长。':
    'Download samples arrive about every 200 ms; the chart grows in real time.',
  '重新开始后会生成新的采样曲线，本次结果不会写入历史。':
    'Starting again creates a new sample chart; this result is not saved to History.',
  '未能生成速度曲线': 'No speed chart generated',
  '请查看上方错误信息，修正后重新测速。':
    'Check the error above, fix the issue, then run the test again.',
  '本次测速没有采样点': 'This test has no samples',
  '请查看测速结果与历史记录，或重新测速获取曲线。':
    'See the result and History, or run the test again to capture a chart.',
  '实时速度曲线：下载 {dl} 个采样点，上传 {ul} 个采样点':
    'Live speed chart: {dl} download samples, {ul} upload samples',
  '实时速度曲线': 'Live speed chart',
  '实时采样中，下载与上传分阶段绘制': 'Live sampling — download and upload are plotted by phase',
  '测速已停止，保留已采集的采样轨迹': 'Test stopped; collected samples remain on the chart',
  '本次测速的完整采样轨迹': 'Full sample trace from this test',
  '测速已停止，未采集到速度样本': 'Test stopped; no speed samples were collected',
  '本次测速未产生可用的采样轨迹': 'This test produced no usable sample trace',
  '开始测速后，速率会随时间逐点绘制': 'Speed samples are plotted over time once the test starts',
  '曲线图例': 'Chart legend',
  '{n} 个采样点 · 下载 {dl} / 上传 {ul}': 'Samples: {n} · Download {dl} / Upload {ul}',
  '实时采样': 'Live sampling',
  '历史轨迹': 'Recorded trace',
  '等待测速': 'Awaiting test',
  '采样峰值': 'Sample peaks',
  '下载峰值': 'Download peak',
  '上传峰值': 'Upload peak',

  /* ───────────── setup card ───────────── */
  '测速设置': 'Test settings',
  '测速源、出口与采样参数': 'Source, route, and sampling options',
  '测速进行中 · 设置已锁定': 'Test in progress · Settings locked',
  '更改将在下次测速时生效': 'Changes apply to the next test',
  '测速源': 'Source',
  '三选一 · 按需切换': 'Choose one of three · Switch as needed',
  '正在加载测速配置…': 'Loading speed test settings…',
  '仅代理': 'Proxy only',
  '（直连不可用）': ' (unavailable in direct mode)',
  '多线程双向测速': 'Multithreaded up/down test',
  '{name} 仅支持经代理测速，直连模式不可用':
    '{name} only works through a proxy and is unavailable in direct mode',
  '测速出口': 'Test route',
  '经当前节点': 'Via current node',
  '需先连接节点': 'Connect a node first',
  '本机直连': 'Local direct',
  '并发线程': 'Threads',
  '推荐 {n}': 'Recommended: {n}',
  '并发连接': 'Concurrent connections',
  '自动 {n} 连接': 'Auto {n} connection|Auto {n} connections',
  'Ookla 由引擎自动管理 4 条连接，线程选择不生效':
    'Ookla manages 4 connections automatically in the engine; the thread setting has no effect.',
  '每阶段时长': 'Duration per phase',
  '下载 / 上传各一次': 'One download and one upload',
  'Ookla 服务器': 'Ookla server',
  '自动选择延迟最低的节点': 'Automatically use the lowest-latency server',
  '正在获取服务器…': 'Fetching servers…',
  '自动（推荐）': 'Auto (recommended)',
  '✖ 不可达': '✖ Unreachable',
  '未测延迟': 'Not tested',
  '刷新 Ookla 服务器列表': 'Refresh Ookla server list',
  '重新探测 Ookla 服务器延迟': 'Re-probe Ookla server latency',
  '正在获取 Ookla 服务器列表…': 'Fetching Ookla server list…',
  '未找到可用服务器，将使用自动选择。': 'No servers available; Auto selection will be used.',
  '{n} 个服务器': '{n} server|{n} servers',
  '缓存结果': 'Cached results',
  '刚刚探测': 'Just probed',
  '重新加载测速配置': 'Reload speed test settings',
  '当前尚未连接节点：代理测速会通过当前 P-BOX 节点发起，请先连接节点；也可以切换到「直连」使用本机网络。仍然点击「开始测速」时，将由引擎返回明确错误。':
    "Not connected: proxy tests go through the current P-BOX node, so connect first — or switch to Direct to use this device's network. Starting anyway will show a clear error from the engine.",

  /* ───────────── options / units / misc ───────────── */
  '{n} 线程': '{n} thread|{n} threads',
  '{n} 秒': '{n} s',
  '{n} 秒 / 阶段': '{n} s / phase',

  /* ───────────── result card ───────────── */
  '自动选择': 'Auto select',
  '已保存至本机': 'Saved on this device',
  '峰值 {speed}': 'Peak {speed}',
  '服务器': 'Server',
  '流量': 'Data',
  '耗时': 'Elapsed',
  '线程': 'Threads',
  '时长': 'Duration',
  '模式': 'Mode',
  '时间': 'Time',
  '共 {size}': 'Total {size}',
  '结果已保存在本机历史记录中': 'Result saved in local history',
  '最新': 'New',
  '删除测速记录 {id}': 'Delete speed test record {id}',
  '删除这条测速记录': 'Delete this speed test record',
  '延迟 {ping} · 抖动 {jitter}': 'Latency {ping} · Jitter {jitter}',

  /* ───────────── history ───────────── */
  '历史记录': 'History',
  '最多保留 {n} 条': 'Up to {n} record kept|Up to {n} records kept',
  '最近 {n} 条测速结果，新记录置顶显示。':
    'Latest {n} speed test result, newest first.|Latest {n} speed test results, newest first.',
  '清空': 'Clear history',
  '重试': 'Retry',
  '正在加载历史记录…': 'Loading history…',
  '读取保存在本机的测速结果': 'Reading speed test results saved on this device',
  '暂无测速记录': 'No speed test records yet',
  '完成一次测速后，下载 / 上传速度、延迟与服务器信息会自动保存在这里（最多 {n} 条）。':
    'After a test completes, download / upload speeds, latency, and server details are saved here automatically (up to {n} records).',
  '测速历史记录': 'Speed test history',
  '测速会消耗流量：下载与上传各持续所选时长，请留意代理节点配额；结果只保存在这台电脑上。':
    'Speed tests use data: download and upload each run for the selected duration, so watch your node quota. Results stay on this computer only.',

  /* ───────────── clear-history confirmation modal ───────────── */
  '清空全部测速记录': 'Clear all speed test records',
  '将删除本机保存的 {n} 条历史记录，此操作无法撤销。':
    'This deletes {n} saved record from this device and cannot be undone.|This deletes {n} saved records from this device and cannot be undone.',
  '取消': 'Cancel',
  '正在清空…': 'Clearing…',
  '确认清空': 'Clear all',
  '清空后将无法恢复这些测速结果。当前正在显示或进行中的测速不受影响，已下载的测速结果也不会被删除。':
    'Cleared results cannot be recovered. Any test currently shown or in progress is unaffected, and downloaded results are not deleted.',
  '共': 'Total:',
  '条记录将被移除。': 'records will be removed.',

  /* ───────────── error fallbacks (non-API) ───────────── */
  '测速配置格式无效': 'Invalid speed test configuration format',
  '加载测速配置失败，请稍后重试。': 'Failed to load speed test settings. Please try again later.',
  '无法加载 Ookla 服务器列表，请稍后重试。': 'Could not load the Ookla server list. Please try again later.',
  '加载历史记录失败，请稍后重试。': 'Failed to load history. Please try again later.',
  '测速失败，请稍后重试。': 'Speed test failed. Please try again later.',
  '停止测速失败，请稍后重试。': 'Failed to stop the speed test. Please try again later.',
  '测速任务已结束或不存在（404），请查看历史记录或重新测速。':
    'This speed test has ended or no longer exists (404). Check History or run a new test.',
  '获取测速进度失败，请稍后重试。': 'Failed to fetch speed test progress. Please try again later.',
  '启动测速失败，请稍后重试。': 'Failed to start the speed test. Please try again later.',
  '删除测速记录失败，请稍后重试。': 'Failed to delete the speed test record. Please try again later.',
  '清空历史记录失败，请稍后重试。': 'Failed to clear history. Please try again later.',
  '核心运行在直连模式：绕过当前节点，直接使用本机网络测速。':
    'The core is in direct mode: bypasses the current node and tests directly from this device.',
  '核心运行在直连模式；请先切换到规则或全局代理模式，再经当前节点测速。':
    'The core is in direct mode. Switch to Rule or Global mode before testing through the current node.',
}

export default dict
