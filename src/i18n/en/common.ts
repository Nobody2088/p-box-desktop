/**
 * Shared English glossary for PBox Desktop.
 * Domain dictionaries (`en/<domain>.ts`) take priority over these entries.
 * Keys = normalised Chinese source text; `{name}` placeholders are interpolated.
 */
const dict: Record<string, string> = {
  // actions
  '保存': 'Save', '保存中…': 'Saving…', '保存修改': 'Save changes', '保存成功': 'Saved', '已保存': 'Saved',
  '取消': 'Cancel', '关闭': 'Close', '关闭弹窗': 'Close dialog', '确认': 'Confirm', '确定': 'OK',
  '删除': 'Delete', '删除中…': 'Deleting…', '已删除': 'Deleted', '编辑': 'Edit', '添加': 'Add', '新增': 'Add',
  '重试': 'Retry', '刷新': 'Refresh', '复制': 'Copy', '已复制': 'Copied', '复制成功': 'Copied', '复制失败': 'Copy failed',
  '移除': 'Remove', '清空': 'Clear', '重置': 'Reset', '恢复默认': 'Reset to defaults', '返回': 'Back',
  '应用': 'Apply', '应用中…': 'Applying…', '打开': 'Open', '下载': 'Download', '上传': 'Upload', '导入': 'Import', '导出': 'Export',
  '管理': 'Manage', '详情': 'Details', '查看': 'View', '查看更多': 'View more', '收起': 'Collapse', '展开': 'Expand',
  '上移': 'Move up', '下移': 'Move down', '处理中…': 'Working…', '正在处理…': 'Working…', '加载中…': 'Loading…',
  // states
  '成功': 'Success', '成功 {count}': '{count} succeeded', '失败': 'Failed', '错误': 'Error', '超时': 'Timeout',
  '未知错误': 'Unknown error', '未知错误，请稍后重试': 'Unknown error. Please try again later.',
  '操作失败，请稍后重试。': 'Operation failed. Please try again later.',
  '加载中': 'Loading', '正在加载…': 'Loading…', '加载失败': 'Failed to load', '保存失败': 'Failed to save',
  '暂无数据': 'No data', '暂无记录': 'No records', '暂无内容': 'Nothing here yet', '无': 'None', '无数据': 'No data',
  '待处理': 'Pending', '处理中': 'In progress', '进行中': 'In progress', '已完成': 'Completed', '未完成': 'Incomplete',
  '已启用': 'Enabled', '已停用': 'Disabled', '启用': 'Enable', '停用': 'Disable', '开启': 'On',
  '是': 'Yes', '否': 'No', '全部': 'All', '其他': 'Other', '其他…': 'Other…', '未知': 'Unknown',
  '当前': 'Current', '默认': 'Default', '可选': 'Optional', '自定义': 'Custom', '官方': 'Official', '内置': 'Built-in',
  '预设': 'Preset', '自动': 'Auto', '手动': 'Manual', '只读': 'Read-only', '必填': 'Required', '本机': 'Local',
  '未连接': 'Not connected', '已连接': 'Connected', '连接中…': 'Connecting…', '连接成功': 'Connected', '断开连接': 'Disconnect',
  '在线': 'Online', '离线': 'Offline', '正常': 'Normal', '异常': 'Abnormal', '警告': 'Warning', '提示': 'Notice', '信息': 'Info',
  '成功 {n}': '{n} succeeded', '失败 {n}': '{n} failed', '共 {n} 项': '{n} items', '共 {n} 个': '{n} total',
  // common labels
  '名称': 'Name', '说明': 'Description', '状态': 'Status', '操作': 'Actions', '类型': 'Type', '时间': 'Time',
  '版本': 'Version', '来源': 'Source', '目标': 'Target', '地址': 'Address', '端口': 'Port', '主机': 'Host', '域名': 'Domain',
  '节点': 'Node', '分组': 'Group', '规则': 'Rule', '模式': 'Mode', '代理': 'Proxy', '直连': 'Direct', '拦截': 'Block',
  '搜索结果': 'Search results', '搜索': 'Search', '筛选': 'Filter', '全部类型': 'All types', '数量': 'Count',
  '请输入': 'Please enter', '请输入名称': 'Enter a name', '请输入内容': 'Enter content', '请选择': 'Please select',
  '当前节点': 'Current node', '代理节点': 'Proxy node', '系统代理': 'System proxy', '手动代理': 'Manual proxy',
  '规则模式': 'Rule mode', '全局模式': 'Global mode', '直连模式': 'Direct mode', 'TUN 模式': 'TUN mode',
  '运行中': 'Running', '已停止': 'Stopped', '就绪': 'Ready', '未就绪': 'Not ready', '准备就绪': 'Ready',
  '已复制内容': 'Copied', '已复制到剪贴板': 'Copied to clipboard', '剪贴板不可用': 'Clipboard unavailable',
  // language switch
  '界面语言': 'Interface language', '外观与界面': 'Appearance & interface',
  '语言': 'Language', '中文': '中文', 'English': 'English',
  'Switch interface language to English': 'Switch interface language to English',
  '选择界面显示语言，立即生效并保存在本机；会随偏好设置一起备份。': 'Choose the interface language. Changes apply instantly, are saved on this device, and are included in preference backups.',
  '切换界面语言为英文': 'Switch interface language to English',
  '切换界面语言为中文': 'Switch interface language to Chinese',
  'Chinese (Simplified)': 'Chinese (Simplified)',
  '简体中文': '简体中文', '界面语言：中文': 'Language: Chinese', '界面语言：English': 'Language: English',
  // time / units
  '毫秒': 'ms', '秒': 's', '分钟': 'min', '小时': 'h', '天': 'days', '次': 'times',
  '请稍后重试': 'Please try again later.', '请稍后重试。': 'Please try again later.',
  '测速配置格式无效': 'Invalid speed test configuration format',
  '刷新失败': 'Refresh failed', '操作成功': 'Done', '操作失败': 'Operation failed', '请求失败': 'Request failed',
  '请求超时，请稍后重试': 'Request timed out. Please try again later.',
  '无法连接 P-BOX 本机引擎，请在设置中查看诊断信息。': 'Unable to reach the local P-BOX engine. Check diagnostics in Settings.',
  // PBox core naming (shared across skins / settings / advanced / help)
  'P-BOX 魔改 sing-box': 'P-BOX modified sing-box',
  'sing-box · P-BOX 魔改': 'sing-box · P-BOX mod',
  'sing-box（P-BOX 魔改核心）': 'sing-box (P-BOX modified core)',
  'P-BOX Core · Nobody2088/p-box-core': 'P-BOX Core · Nobody2088/p-box-core',
  // Default site catalog (shared by Site Check + logo picker)
  '国际站点': 'International', 'AI 服务': 'AI Services', '国内站点': 'China Sites',
  '常用海外服务与网站': 'Popular global services & sites',
  'AI 接口与对话服务': 'AI assistants & APIs',
  '国内常用站点与云服务': 'Popular China sites & cloud services',
  '百度': 'Baidu', '淘宝': 'Taobao', '京东': 'JD.com', '哔哩哔哩': 'Bilibili', '微博': 'Weibo',
  '知乎': 'Zhihu', '抖音': 'Douyin', '腾讯QQ': 'Tencent QQ', '微信': 'WeChat',
  // Routing shared vocabulary
  '域名后缀': 'Domain suffix', '完整域名': 'Exact domain', '域名关键词': 'Domain keyword',
  '域名正则': 'Domain regex', '进程名': 'Process name', '进程路径': 'Process path', 'IP 网段': 'IP CIDR',
  '代理分组': 'Proxy group', '直连分组': 'Direct group', '拦截分组': 'Block group',
  '匹配流量按绑定的节点转发；不选节点则跟随主代理。': 'Matching traffic is forwarded via bound nodes; with none bound it follows the primary proxy.',
  '匹配流量直接从本机发出，不经过任何代理节点。': 'Matching traffic leaves directly from this device, bypassing all proxy nodes.',
  '匹配流量直接丢弃 / 拒绝，不建立连接。': 'Matching traffic is dropped / rejected without opening a connection.',
  '路由': 'Route', '安全': 'Security', '智能': 'Smart', '设备': 'Device', '影音': 'Media', '社交': 'Social',
  '游戏': 'Gaming', '全球': 'Global', '云端': 'Cloud', '家居': 'Home', '加速': 'Accelerate', '分类': 'Category',
  '轮询 round-robin': 'Round robin', '随机 random': 'Random', '哈希 hash': 'Hash',
  '主备故障切换': 'Failover', '轮询': 'Round robin', '随机': 'Random', '哈希': 'Hash', '并发竞速': 'Concurrent race',
  '最小负载': 'Least load', '带宽优先': 'Bandwidth first', '两次随机选择': 'Power of two choices',
  '延迟感知': 'Latency aware', '自适应': 'Adaptive', '会话保持': 'Sticky session',
}
export default dict
