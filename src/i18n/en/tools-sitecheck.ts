/**
 * English copy for the Site Check tab + site/group/logo manager
 * (`components/networktools/SiteCheckTab.tsx`).
 *
 * Keys are the Chinese source strings (or templates with `{placeholders}`).
 * No module-level t(): labels are translated while rendering.
 */
const dict: Record<string, string> = {
  /* ── hero / stage ── */
  '站点连通': 'Site Check',
  '从本机直连探测常用国际、AI 与国内站点；全球节点轨道实时呈现每一次扫描，默认站点全部使用官方 logo，也支持自建分组、站点与图标。':
    'Probe popular international, AI, and China sites directly from this device. The global node orbit visualizes every scan in real time; default sites use official logos, and you can add your own groups, sites, and icons.',
  '本机直连': 'Direct from device',
  '检测运行中': 'Checking',
  '存在异常': 'Issues found',
  '部分超时': 'Some timed out',
  '全部连通': 'All reachable',
  '部分已检': 'Partially checked',
  '待命': 'Standby',
  '全量扫描中 · 正在探测全部站点': 'Full scan running · probing every site',
  '单点探测中 · 正在检测目标站点': 'Single probe running · checking the selected site',
  '发现 {n} 个异常站点': '{n} site with issues|{n} sites with issues',
  '{n} 个站点响应超时': '{n} site timed out|{n} sites timed out',
  '全部站点连通正常': 'All sites reachable',
  '已完成 {done} / {total} 个站点检测': 'Checked {done} of {total} sites',
  '待命 · 尚未发起检测': 'Standby · no check started yet',
  '正在从本机直连探测目标，轨道节点与读数会随结果实时更新。':
    'Probing targets directly from this device. Orbit nodes and readings update live as results arrive.',
  '失败节点已用红色标记；可点击单个站点重试，或切换到另一种探测方式。':
    'Failed nodes are marked in red. Click a site to retry it, or switch to the other probe method.',
  '部分站点在限定时间内没有响应；可点击超时站点单独重试。':
    'Some sites didn’t respond within the time limit. Click any timed-out site to retry it individually.',
  '全部 {n} 个站点响应正常，整体成功率 {rate}%。': 'All {n} sites responded normally, with an overall success rate of {rate}%.',
  '已完成部分站点检测；继续一键检测或点击任意站点单独探测。':
    'Some sites have been checked. Run a full check or click any site to probe it individually.',
  '当前使用 {type} · {hint}；选择站点或一键开始扫描。': 'Currently using {type} · {hint}. Pick a site or run a full scan.',

  /* ── orbit instrument ── */
  '全球节点轨道，正在扫描': 'Global node orbit, scanning',
  '全球节点轨道': 'Global node orbit',
  '成功率': 'Success rate',
  '待检测': 'Standby',
  '成功率 {rate}': 'Success rate {rate}',
  '检测进度': 'Check progress',
  '站点状态图例': 'Site status legend',
  '成功': 'Success',
  '超时': 'Timeout',
  '错误': 'Error',
  '待检': 'Pending',
  '检测中': 'Checking',
  '已检站点': 'Checked',
  '/ {n} 站': '/ {n} site|/ {n} sites',
  '{n} 个待检测': '{n} pending',
  '{n} 检测中': '{n} checking',
  '全部站点已出结果': 'All sites checked',
  '{n} 站': '{n} site|{n} sites',
  '{n} 组': '{n} group|{n} groups',
  '限定时间内无响应': 'No response within the time limit',
  '握手 / 解析失败': 'Handshake / resolution failed',
  '分组': 'Group',
  '{official} 官方 · {custom} 自定义': '{official} official · {custom} custom',
  '最近检测': 'Last checked',
  '尚未检测': 'Not checked yet',
  '最近检测 {time}': 'Last check {time}',
  '全量扫描中': 'Full scan running',
  '单站探测中': 'Single-site probe running',
  '已完成 {done} / {total}': 'Checked {done} / {total}',
  '等待发起检测': 'Ready to start',

  /* ── probe console ── */
  '检测控制台': 'Probe console',
  '{type} 检测 · 共 {n} 个站点 · {status}':
    '{type} check · {n} site · {status}|{type} check · {n} sites · {status}',
  '成功 {ok} · 超时 {timeout} · 错误 {error}': 'Success {ok} · Timeout {timeout} · Error {error}',
  '检测方式': 'Probe method',
  'TCP 端口连通检测': 'TCP port reachability probe',
  'ICMP Echo 延迟检测': 'ICMP Echo latency probe',
  'TCPing 直接探测目标端口是否可达，更接近真实访问场景；切换到 ICMP 会清空当前结果。':
    'TCPing checks whether the target port is reachable, which is closer to a real visit. Switching to ICMP clears current results.',
  'ICMP Ping 通过 Echo 往返估算延迟，部分网络或系统可能屏蔽 ICMP；切换到 TCPing 会清空当前结果。':
    'ICMP Ping estimates latency from Echo round trips; some networks or systems block ICMP. Switching to TCPing clears current results.',
  '检测进行中，暂不可管理站点': 'A check is running; site management is unavailable',
  '站点清单加载中…': 'Loading site list…',
  '管理自定义分组、站点与 logo': 'Manage custom groups, sites, and logos',
  '管理站点': 'Manage sites',
  '检测中…': 'Checking…',
  '一键检测': 'Check all',
  '检测从本机网络直连发起，不经过当前代理节点；点击任意站点可单独检测，结果仅保留在当前页面。':
    'Checks run directly from this device’s network, bypassing the current proxy node. Click any site to check it individually; results stay on this page only.',
  '检测运行中 · 站点管理已锁定': 'Check running · site management locked',
  '空闲 · 可管理站点': 'Idle · site management available',

  /* ── status / empty / loading ── */
  '未检测': 'Not checked',
  '站点检测失败，请稍后重试。': 'Site check failed. Please try again later.',
  '未返回该站点的检测结果': 'No check result was returned for this site',
  '连接失败': 'Connection failed',
  'ICMP 检测失败': 'ICMP check failed',
  '正在加载站点清单…': 'Loading site list…',
  '正在从本机引擎读取站点与分组配置。': 'Reading site and group configuration from the local engine.',
  '暂无可检测站点': 'No sites to check',
  '本机引擎没有返回站点清单。可点「管理站点」添加自定义站点，或稍后重试。':
    'The local engine didn’t return a site list. Use “Manage sites” to add a custom site, or try again later.',

  /* ── groups & site cards ── */
  '站点分组列表': 'Site groups',
  '{name}分组': '{name} group',
  '自定义分组': 'Custom group',
  '内置 · 官方': 'Built-in · Official',
  '{n} 个站点': '{n} site|{n} sites',
  '{name}检测统计': '{name} check stats',
  '成功 {n}': 'Success {n}',
  '超时 {n}': 'Timeout {n}',
  '错误 {n}': 'Error {n}',
  '向分组 {name} 添加站点': 'Add a site to {name}',
  '添加站点': 'Add site',
  '管理分组 {name}': 'Manage group {name}',
  '在站点管理中编辑分组 {name}': 'Edit group {name} in the site manager',
  '管理': 'Manage',
  '检测站点 {name}': 'Check site {name}',
  '检测 {name}（{target}）': 'Check {name} ({target})',
  '自定义': 'Custom',
  '官方': 'Official',
  '这个分组还没有站点': 'No sites in this group yet',
  '添加自定义站点后，会立即出现在这里并参与一键检测。':
    'Add a custom site and it will appear here right away, included in full checks.',
  '为分组 {name} 添加首个站点': 'Add the first site to {name}',

  /* ── logo helpers / upload errors ── */
  '自定义上传图片': 'Custom uploaded image',
  '官方 logo · {name}': 'Official logo · {name}',
  '官方内置 logo': 'Official built-in logo',
  '自动首字徽标': 'Auto initial badge',
  '仅支持 PNG、JPG、WebP、SVG 或 ICO 图片文件。': 'Only PNG, JPG, WebP, SVG, or ICO image files are supported.',
  '图片文件过大（最大 3 MB），请压缩或更换图片。': 'The image is too large (3 MB max). Compress it or choose another file.',
  '读取图片失败，请重试或更换图片。': 'Couldn’t read the image. Try again or choose another file.',
  '该文件不是有效的图片，请重新选择。': 'That file isn’t a valid image. Please choose another one.',
  '无法解析该图片文件，请确认图片未损坏。': 'Couldn’t decode the image. Make sure the file isn’t corrupted.',
  '当前环境无法处理图片，请稍后重试。': 'Image processing isn’t available in this environment. Please try again later.',
  '无法读取图片尺寸，请更换图片。': 'Couldn’t read the image dimensions. Please choose another file.',
  '图片处理失败，请更换图片后重试。': 'Couldn’t process the image. Please try another file.',
  '图片处理后仍超过 120 KB，请换一张更简单的图片。': 'The processed image is still over 120 KB. Try a simpler image.',

  /* ── group icon labels ── */
  '全球': 'Global',
  '家庭': 'Home',
  '服务器': 'Server',
  '云服务': 'Cloud',
  '安全': 'Security',
  '算力': 'Compute',
  '游戏': 'Gaming',
  '阅读': 'Reading',
  '音频': 'Audio',
  '收藏': 'Favorites',
  '极速': 'Speed',
  '网络': 'Network',
  '探索': 'Explore',

  /* ── group form / CRUD ── */
  '请输入分组名称。': 'Enter a group name.',
  '分组名称不能超过 24 个字符。': 'Group names can be at most 24 characters.',
  '分组说明不能超过 60 个字符。': 'Group descriptions can be at most 60 characters.',
  '已存在同名分组「{name}」，请换一个名称。': 'A group named “{name}” already exists. Choose a different name.',
  '保存分组失败：返回数据格式不正确。': 'Couldn’t save the group: the server returned invalid data.',
  '已创建分组「{name}」': 'Group “{name}” created',
  '已保存分组「{name}」': 'Group “{name}” saved',
  '保存分组失败，请稍后重试。': 'Couldn’t save the group. Please try again later.',
  '请输入站点名称。': 'Enter a site name.',
  '站点名称不能超过 30 个字符。': 'Site names can be at most 30 characters.',
  '请输入站点域名，例如 example.com。': 'Enter a site domain, such as example.com.',
  '站点域名格式不正确，请输入如 example.com 的域名或 IPv4 地址。':
    'That domain isn’t valid. Enter a domain like example.com or an IPv4 address.',
  '端口需为 1–65535 之间的整数。': 'The port must be a whole number from 1 to 65535.',
  '请选择所属分组。': 'Choose a group.',
  '已存在同名站点「{name}」，请换一个名称。': 'A site named “{name}” already exists. Choose a different name.',
  'Logo 数据过大，请更换更小的图片。': 'The logo data is too large. Choose a smaller image.',
  '保存站点失败：返回数据格式不正确。': 'Couldn’t save the site: the server returned invalid data.',
  '已添加站点「{name}」': 'Site “{name}” added',
  '已保存站点「{name}」': 'Site “{name}” saved',
  '保存站点失败，请稍后重试。': 'Couldn’t save the site. Please try again later.',
  '恢复默认站点失败：返回数据格式不正确。': 'Couldn’t restore default sites: the server returned invalid data.',
  '已恢复默认站点与分组，自定义内容已全部清除': 'Default sites and groups restored. All custom content was removed.',
  '恢复默认站点失败，请稍后重试。': 'Couldn’t restore default sites. Please try again later.',
  '删除站点失败：返回数据格式不正确。': 'Couldn’t delete the site: the server returned invalid data.',
  '已删除站点「{name}」': 'Site “{name}” deleted',
  '删除分组失败：返回数据格式不正确。': 'Couldn’t delete the group: the server returned invalid data.',
  '已删除分组「{name}」': 'Group “{name}” deleted',
  '已删除分组「{name}」，同时移除 {n} 个自定义站点':
    'Group “{name}” deleted, along with {n} custom site|Group “{name}” deleted, along with {n} custom sites',
  '删除失败，请稍后重试。': 'Couldn’t delete. Please try again later.',

  /* backend API fallbacks (normally handled by en/api.ts + backend patterns) */
  '分组不存在': 'Group not found',
  '站点不存在': 'Site not found',
  '内置分组不可修改': 'Built-in groups can’t be modified',
  '内置分组不可删除': 'Built-in groups can’t be deleted',
  '内置站点不可修改': 'Built-in sites can’t be modified',
  '内置站点不可删除': 'Built-in sites can’t be deleted',
  '已存在同名分组，请换一个名称': 'A group with this name already exists. Choose a different name.',
  '该分组下已存在同名站点': 'A site with this name already exists in this group.',
  '所属分组不存在': 'The selected group doesn’t exist.',
  'Logo 数据格式无效或超过大小限制': 'The logo data is invalid or too large.',

  /* ── confirm layer ── */
  '恢复默认站点与分组？': 'Restore default sites and groups?',
  '删除分组「{name}」？': 'Delete group “{name}”?',
  '删除站点「{name}」？': 'Delete site “{name}”?',
  '将清除全部自定义分组与自定义站点，内置 24 个官方站点与 3 个内置分组会恢复默认；此操作不可恢复。':
    'This removes every custom group and custom site and restores the 24 official sites and 3 built-in groups. This can’t be undone.',
  '分组内的 {n} 个自定义站点会一并删除，且不可恢复。内置分组与官方站点不受影响。':
    '{n} custom site in this group will also be deleted and can’t be restored. Built-in groups and official sites are unaffected.|{n} custom sites in this group will also be deleted and can’t be restored. Built-in groups and official sites are unaffected.',
  '该分组内没有站点；删除后不可恢复，内置分组与官方站点不受影响。':
    'This group has no sites. Once deleted, it can’t be restored; built-in groups and official sites are unaffected.',
  '该自定义站点将从列表与后续检测中移除；此操作不可恢复，内置站点不受影响。':
    'This custom site will be removed from the list and from future checks. This can’t be undone; built-in sites are unaffected.',
  '仅能删除自定义分组；组内站点会一并级联删除，且无法恢复。':
    'Only custom groups can be deleted. Sites inside the group are deleted with it and can’t be restored.',
  '确认恢复默认': 'Restore defaults',
  '确认删除': 'Delete',
  '处理中…': 'Working…',

  /* ── manager shell ── */
  '站点与分组管理': 'Manage sites & groups',
  '官方分组与站点只读；自定义分组、站点与 logo 仅保存在本机，保存后立即同步到检测列表。':
    'Official groups and sites are read-only. Custom groups, sites, and logos are stored on this device only and sync to the check list as soon as you save.',
  '站点目录概况': 'Catalog overview',
  '官方 {n} 站': '{n} official site|{n} official sites',
  '自定义 {n} 站': '{n} custom site|{n} custom sites',
  '关闭站点管理': 'Close site manager',
  '关闭': 'Close',
  '分组管理': 'Groups',
  '站点管理': 'Sites',
  '新增分组': 'New group',
  '编辑分组': 'Edit group',
  '新增站点': 'New site',
  '编辑自定义站点': 'Edit custom site',

  /* ── group form ── */
  '新增分组表单': 'New group form',
  '编辑分组表单': 'Edit group form',
  '保存后立即出现在站点列表与页面分组卡片': 'Appears in the site list and page group cards as soon as you save.',
  '内置分组不可编辑；此处仅修改自定义分组': 'Built-in groups can’t be edited; this only changes custom groups.',
  '分组名称': 'Group name',
  '必填 · 1–24 字': 'Required · 1–24 characters',
  '可选 · 最多 60 字': 'Optional · up to 60 characters',
  '例如：影音娱乐': 'e.g. Streaming & media',
  '分组说明': 'Group description',
  '一句话说明这个分组': 'A short description of this group',
  '分组图标': 'Group icon',
  '从内置图标中选择': 'Choose from built-in icons',
  '选择分组图标 {name}': 'Choose group icon: {name}',
  '保存中…': 'Saving…',
  '保存分组': 'Save group',
  '保存修改': 'Save changes',
  '未填写说明': 'No description',
  '官方只读分组': 'Official read-only group',
  '编辑分组 {name}': 'Edit group {name}',
  '删除分组 {name}': 'Delete group {name}',
  '新建分组会立即出现在站点列表与页面分组卡片中；内置分组不可修改或删除，自定义分组最多可建 24 个。':
    'New groups appear in the site list and page group cards right away. Built-in groups can’t be edited or deleted; you can create up to 24 custom groups.',

  /* ── site form ── */
  '新增站点表单': 'New site form',
  '编辑站点表单': 'Edit site form',
  '支持粘贴完整 URL 自动规范化；Logo 三选一，未选择时使用名称首字徽标。':
    'Paste a full URL to normalize it automatically. Pick one of three logo options; if none is chosen, the site’s initial is used.',
  '站点名称': 'Site name',
  '必填 · 1–30 字': 'Required · 1–30 characters',
  '例如：我的博客': 'e.g. My blog',
  '所属分组': 'Group',
  '必填': 'Required',
  '（自定义）': ' (custom)',
  '域名 / IP': 'Domain / IP',
  '支持粘贴 URL 自动规范化': 'Paste a URL; it’s normalized automatically',
  'https://example.com/path 或 example.com': 'https://example.com/path or example.com',
  '端口': 'Port',
  '默认 443 · 1–65535': 'Default 443 · 1–65535',
  '站点 Logo': 'Site logo',
  '三选一：上传图片、选择官方内置 logo，或使用名称首字徽标。上传图片会自动居中缩放为 96×96 透明 PNG。':
    'Pick one of three: upload an image, choose an official built-in logo, or use the site’s initial. Uploads are centered and scaled to a 96×96 transparent PNG.',
  '新': 'N',
  '实时预览 · 48px': 'Live preview · 48px',
  '上传图片': 'Upload image',
  '选择图片文件': 'Choose image file',
  '移除图片': 'Remove image',
  '仅接受图片文件；坏文件、超限或处理后超过 120 KB 会在此处提示。':
    'Image files only. Corrupt files, files over the size limit, or images still over 120 KB after processing are flagged here.',
  '取名称首字，配色随名称变化': 'Uses the first character of the name; the color varies by name',
  '使用名称首字': 'Use initial badge',
  '当前已选中': 'Selected',
  '点击切换为自动徽标': 'Click to use the auto badge',
  '官方内置 Logo': 'Official built-in logos',
  '{n} 个可选 · 离线资源 · 点击选中': '{n} available · works offline · click to select',
  '已选：{name}': 'Selected: {name}',
  '选择官方 logo {name}': 'Choose official logo: {name}',
  '保存站点': 'Save site',
  '编辑站点 {name}': 'Edit site {name}',
  '删除站点 {name}': 'Delete site {name}',
  '这个分组还没有站点，点击右上角「新增站点」把它加入「{name}」。':
    'No sites in this group yet. Use “New site” in the top-right to add one to “{name}”.',

  /* ── manager footer ── */
  '官方分组与站点只读；自定义内容仅保存在本机，保存后立即同步到页面与后续检测。':
    'Official groups and sites are read-only. Custom content is stored on this device only and syncs to the page and future checks as soon as you save.',
  'Esc 关闭 · 检测进行中不可编辑': 'Esc to close · editing is locked while a check is running',
  '恢复默认站点': 'Restore default sites',
}

export default dict
