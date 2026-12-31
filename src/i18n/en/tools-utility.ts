/**
 * English dictionary for Network Tools → utility tabs:
 * DNS Leak Test (`DnsLeakTab`) and TLS Certificate (`CertTab`).
 * Keys are the Chinese source strings from UtilityTabs.tsx; `{name}` placeholders
 * are interpolated, and a single numeric placeholder may use `one|many` forms.
 */
const dict: Record<string, string> = {
  // ── DNS leak test: hero / controls ────────────────────────────────────────
  'DNS 泄漏检测': 'DNS leak test',
  '经当前核心': 'Via current core',
  '请确认核心和节点可用，稍后重试。': 'Check that the core and node are available, then try again.',
  '通过当前核心查询 bash.ws 测试域名，结合核心 DNS 路由和解析器记录评估泄漏风险。': 'Query bash.ws through the current core and assess DNS leak risk using the core route and observed resolvers.',
  '请先连接节点，再开始 DNS 泄漏检测。': 'Connect a node before starting the DNS leak test.',
  '请切换到规则或全局代理模式后再检测。': 'Switch to Rule or Global mode before testing.',
  '未收到有效的解析器和出口记录，请重新检测。': 'No valid resolver or egress records were returned. Please try again.',
  '发现直连 DNS': 'Direct DNS detected',
  '未发现直连 DNS': 'No direct DNS observed',
  '有泄漏风险': 'Possible leak',
  '未发现直连': 'No direct DNS observed',
  '正在通过核心检测，请保持节点连接…': 'Testing through the core. Keep the node connected…',
  '点击「开始检测」查看实际解析服务器和核心使用的 DNS 上游。': 'Start the test to see the observed resolvers and the DNS upstream used by the core.',
  '检测过程中请保持当前节点连接。': 'Keep the current node connected during the test.',
  '测试通过核心查询 8 个域名，bash.ws 会看到出口与解析器 IP。': 'The core queries 8 test domains. The bash.ws service sees your egress and resolver IP addresses.',
  '正在读取解析记录…': 'Reading resolver records…',
  '最多约 45 秒': 'Up to 45 seconds',
  'bash.ws 观察到的出口': 'Egress observed by bash.ws',
  '核心使用了直连 DNS，可能存在泄漏': 'The core used direct DNS. A leak is possible.',
  '核心查询或解析器信息不完整': 'The core query or resolver data is incomplete.',
  '核心使用了代理 DNS，解析器归属仍需核实': 'The core used proxied DNS. Check the resolver details before drawing conclusions.',
  '核心使用了代理 DNS，本次未发现直连迹象': 'The core used proxied DNS. No direct connection was observed in this test.',
  '解析器的 IP 和位置仅供参考，不能单独证明是否泄漏。': 'Resolver IP addresses and locations alone cannot establish whether a leak occurred.',
  '中国 DNS {china} · 其他 {overseas}': 'China DNS {china} · Other {overseas}',
  '中国 DNS {china} 个 · 其他 {overseas} 个': 'China DNS {china} · Other {overseas}',
  '共 {n} 个 · 中国 DNS {china} 个 · 其他 DNS {overseas} 个': '{n} total · China DNS {china} · Other {overseas}',
  '通过运行中的 P-BOX 核心查询随机 bash.ws 测试域名，再读取解析结果，确认解析请求是否经当前代理出口发出。':
    'Query random bash.ws test domains through the running P-BOX core, then read the resolution results to check whether DNS queries leave via the current proxy exit.',
  '已连接节点': 'Node connected',
  '尚未连接节点': 'No node connected',
  '约 5 秒 · 经当前核心': 'About 5 s · via current core',
  '检测中': 'Testing',
  '检测失败': 'Test failed',
  '检测到泄漏': 'Leak detected',
  '未发现泄漏': 'No leak found',
  '无法判断': 'Inconclusive',
  '尚未检测': 'Not tested',
  '未连接': 'Not connected',
  '检测中…': 'Testing…',
  '开始检测': 'Start test',
  '检测过程中请保持节点连接；结果只保存在当前页面，不会上传。':
    'Keep the node connected while the test runs. Results stay on this page and are never uploaded.',
  '检测到 DNS 泄漏': 'DNS leak detected',
  '未检测到 DNS 泄漏': 'No DNS leak detected',
  '无法判断 DNS 是否泄漏': 'Unable to determine DNS leak status',
  '个中国 DNS': 'China DNS server|China DNS servers',
  '个泄漏节点': 'leaked resolver|leaked resolvers',
  '正在经当前 P-BOX 核心查询随机测试域，约需 5 秒，请保持节点连接…':
    'Querying random test domains through the current P-BOX core. This takes about 5 seconds — keep the node connected…',
  '本次检测未能完成；请查看下方错误提示后重试。':
    'The test could not be completed. Review the error below and try again.',
  '点击「开始检测」，约 5 秒后查看泄漏结论与解析服务器。':
    'Click “Start test” to see the verdict and resolvers in about 5 seconds.',
  '连接节点后由核心发起检测；也可以直接检测，由核心返回未连接提示。':
    'Connect a node and the core will run the test; you can also start the test directly and the core will report that no node is connected.',
  '共 {n} 个解析服务器，其中 {china} 个位于中国；解析请求可能未经过当前代理出口。':
    'Resolvers returned: {n} · in China: {china}. DNS queries may be bypassing the current proxy exit.',
  '共 {n} 个解析服务器均位于境外；未发现中国 DNS，解析路径与当前代理出口一致。':
    '{n} resolver, all outside China — no China DNS found. The resolution path matches the current proxy exit.|{n} resolvers, all outside China — no China DNS found. The resolution path matches the current proxy exit.',
  '检测结果不完整或未返回解析服务器，暂时无法判断是否存在 DNS 泄漏。':
    'Results are incomplete or no resolvers were returned, so DNS leakage cannot be determined yet.',
  'DNS 泄漏检测失败，请稍后重试。': 'DNS leak test failed. Please try again later.',

  // ── DNS leak test: resolution path / instrument ───────────────────────────
  '本机': 'Device',
  '客户端出口': 'Client exit',
  'P-BOX 核心': 'P-BOX core',
  'DNS 出口': 'DNS exit',
  '8 个测试域': '8 test domains',
  '{n} 个解析': '{n} resolver|{n} resolvers',
  '解析服务器': 'Resolvers',
  '中国 DNS {n}': 'China DNS: {n}',
  '均为境外 DNS': 'All overseas',
  '未返回节点': 'No resolvers returned',
  '解析中…': 'Resolving…',
  '待解析': 'Pending',
  '查询中…': 'Querying…',
  '{n} 个解析节点': '{n} resolver node|{n} resolver nodes',
  '等待检测': 'Awaiting test',
  '解析服务器预览': 'Resolver preview',
  '未知归属': 'Unknown location',
  '中国 DNS': 'China DNS',
  '境外 DNS': 'Overseas DNS',
  '另有 {n} 个解析服务器，完整列表见下方结果':
    '{n} more resolver — see the full list below.|{n} more resolvers — see the full list below.',
  '未获取到解析服务器': 'No resolvers retrieved',
  '本次未返回解析服务器记录': 'No resolver records were returned',
  '未返回解析服务器记录': 'No resolver records returned',
  '检测完成后在此显示解析服务器': 'Resolvers are listed here after the test',

  // ── DNS leak test: metrics ────────────────────────────────────────────────
  '解析服务器数': 'Resolvers',
  '个': 'resolver|resolvers',
  '中国 DNS {china} · 境外 {overseas}': 'China DNS {china} · Overseas {overseas}',
  '等待解析结果': 'Awaiting results',
  '命中规则': 'Matched rule',
  '本次查询命中的路由规则': 'Route rule matched by this test',
  '未返回命中规则': 'No matched rule returned',
  '测试 ID': 'Test ID',
  'bash.ws 检测批次标识': 'bash.ws test batch identifier',
  '每次检测生成唯一标识': 'A unique ID is generated for each test',
  '出口 IP': 'Exit IP',
  '客户端当前出口地址': 'Current client exit address',
  '检测后显示当前出口': 'Current exit shown after the test',

  // ── DNS leak test: pipeline card ──────────────────────────────────────────
  'DNS 泄漏检测流程': 'DNS leak test flow',
  '三步完成 DNS 泄漏检测': 'Run a DNS leak test in three steps',
  '先确认节点连接，再由核心发出随机域名查询，最后读取解析服务器与命中规则。':
    'First confirm the node connection, then the core queries random domains, and finally the resolvers and matched rule are read.',
  '约 5 秒': 'About 5 s',
  'DNS 泄漏检测步骤': 'DNS leak test steps',
  '连接节点': 'Connect a node',
  '确保 P-BOX 核心与当前代理节点正在运行': 'Make sure the P-BOX core and the current proxy node are running',
  '查询测试域名': 'Query test domains',
  '核心向随机 bash.ws 测试域发起 DNS 查询': 'The core sends DNS queries to random bash.ws test domains',
  '读取检测结果': 'Read the results',
  '汇总出口 IP 与 DNS 解析服务器，判断是否泄漏':
    'Compare the exit IP with the DNS resolvers to determine whether queries are leaking',
  '已完成': 'Done',
  '进行中': 'In progress',
  '待连接': 'Waiting for node',
  '待执行': 'Pending',
  '当前尚未连接节点：DNS 泄漏检测需要 P-BOX 核心正在运行。你可以先连接节点，也可以直接点击「开始检测」，由本机引擎返回明确的错误提示。':
    'No node connected: the DNS leak test needs the P-BOX core to be running. Connect a node first, or click “Start test” and the local engine will return a clear error.',
  '当前已连接节点，检测将经当前 P-BOX 核心发起。核心会查询随机 bash.ws 测试域名并等待约 2 秒，整个过程约需 5 秒。':
    'A node is connected, so the test runs through the current P-BOX core. It queries random bash.ws test domains and waits about 2 seconds; the whole test takes around 5 seconds.',
  '请先连接节点，确保 P-BOX 核心 DNS 正在运行，然后再试一次。':
    'Connect a node first to make sure the P-BOX core DNS is running, then try again.',
  '请确认 P-BOX 核心运行正常且当前节点可用；检测约需 5 秒，可稍后重试。':
    'Make sure the P-BOX core is running and the current node works. The test takes about 5 seconds; try again shortly.',

  // ── DNS leak test: loading / idle / result ────────────────────────────────
  '检测中… 约需 5 秒': 'Testing… about 5 s',
  '正在通过本机核心查询 bash.ws 测试域名并读取解析结果，请稍候。':
    'Querying bash.ws test domains through the local core and reading the resolution results. Please wait.',
  '本机 → P-BOX 核心': 'This device → P-BOX core',
  '8 个随机测试域': '8 random test domains',
  '读取解析服务器': 'Read resolvers',
  '汇总结论': 'Summarize verdict',
  '尚未进行 DNS 泄漏检测': 'No DNS leak test yet',
  '连接节点后点击「开始检测」，约 5 秒即可查看结论与解析服务器列表。':
    'Connect a node and click “Start test”. The verdict and resolver list appear in about 5 seconds.',
  '客户端出口 IP': 'Client exit IP',
  '经当前代理出口访问 bash.ws': 'Reaches bash.ws via the current proxy exit',
  '中国 DNS {china} 个 · 境外 {overseas} 个': 'China DNS {china} · Overseas {overseas}',
  '检测时间': 'Test time',
  '本机时间 · 结果仅保存在当前页面': 'Local time · Results stay on this page only',
  '本次未返回命中规则': 'No matched rule returned in this test',
  'DNS 服务器': 'DNS server',
  '核心实际使用的上游 DNS': 'Upstream DNS actually used by the core',
  '本次未返回 DNS 服务器': 'No DNS server returned in this test',
  '服务器类型': 'Server type',
  '上游 DNS 传输协议': 'Upstream DNS transport protocol',
  '本次未返回服务器类型': 'No server type returned in this test',
  '共 {n} 个 · 中国 DNS {china} 个 · 境外 DNS {overseas} 个':
    '{n} total · China DNS {china} · Overseas DNS {overseas}',
  '发现 {n} 个中国 DNS': '{n} China DNS server found|{n} China DNS servers found',
  '未发现中国 DNS': 'No China DNS found',
  '无解析服务器记录': 'No resolver records',
  '没有返回 DNS 服务器记录': 'No DNS resolver records returned',
  '可能是测试域名未产生解析记录，或检测结果不完整；可以稍后重新检测。':
    'The test domains may have produced no resolution records, or the results are incomplete. You can run the test again later.',

  // ── TLS certificate: states / hero ────────────────────────────────────────
  '证书检测': 'TLS certificate',
  '连接目标的 TLS 端口，读取证书主体、签发者、有效期、SAN 与握手参数；证书链与主机名会在本机完成校验。':
    'Connect to the target TLS port and read the certificate subject, issuer, validity, SANs and handshake parameters. Chain and hostname verification runs locally.',
  '校验通过': 'Verified',
  '校验未通过': 'Verification failed',
  '正在读取': 'Reading',
  '本机直连': 'Direct from this device',
  '不发送业务数据': 'No business data sent',
  '证书有效': 'Certificate valid',
  '已过期': 'Expired',
  '即将过期': 'Expiring soon',
  '有效期未知': 'Validity unknown',
  '未知': 'Unknown',
  '正在连接 {host}:{port} 并读取 TLS 证书链…': 'Connecting to {host}:{port} and reading the TLS certificate chain…',
  '目标主机': 'target host',
  '未能读取目标证书；请检查域名解析、端口连通性与 TLS 服务后重试。':
    'Could not read the target certificate. Check domain resolution, port connectivity and the TLS service, then try again.',
  '输入域名或 IP 与端口，读取目标 TLS 证书链、有效期、SAN 与握手参数。':
    'Enter a domain or IP and port to read the target TLS certificate chain, validity, SANs and handshake parameters.',
  '已读取 {host}:{port} 的证书，但本机校验未通过；请查看下方详情。':
    'Read the certificate for {host}:{port}, but local verification failed. See the details below.',
  '已读取 {host}:{port} 的证书链与握手参数。': 'Read the certificate chain and handshake parameters for {host}:{port}.',
  '证书链 + 主机名校验通过': 'Chain + hostname verified',
  '等待校验': 'Awaiting verification',
  'TLS 握手': 'TLS handshake',
  '到期 {date}': 'Expires {date}',
  '证书链或主机名校验未通过，请勿在敏感场景继续访问该站点。':
    'Certificate chain or hostname verification failed. Do not continue to this site in sensitive contexts.',

  // ── TLS certificate: validity / verdict ───────────────────────────────────
  '已过期 {n} 天': 'Expired {n} day ago|Expired {n} days ago',
  '剩余 {n} 天': '{n} day remaining|{n} days remaining',
  '今天到期': 'Expires today',
  '正常': 'Valid',
  '证书已过期': 'Certificate expired',
  '证书已过期 · 校验未通过': 'Certificate expired · Verification failed',
  '证书即将过期': 'Certificate expiring soon',
  '证书即将过期 · 校验未通过': 'Certificate expiring soon · Verification failed',
  '证书校验未通过': 'Certificate verification failed',
  '证书有效期未知': 'Certificate validity unknown',
  '未通过本机证书链或主机名校验；下方信息仍为实际读取到的证书内容。':
    'Local certificate chain or hostname verification failed; the details below still reflect the certificate actually read.',
  '证书已超出有效期，请更换有效证书后再继续使用。':
    'The certificate is past its validity period. Replace it with a valid certificate before using the site.',
  '证书即将到期，建议尽快更新证书以避免服务中断。':
    'The certificate expires soon. Renew it promptly to avoid service interruption.',
  '证书链与主机名校验通过，证书处于有效期内。':
    'Certificate chain and hostname verification passed; the certificate is within its validity period.',
  '未能解析证书有效期，请检查证书内容后重试。':
    'Could not determine the certificate validity period. Check the certificate details and try again.',
  '证书已过期 {n} 天': 'Certificate expired {n} day ago|Certificate expired {n} days ago',
  '剩余有效期 {n} 天': '{n} day of validity remaining|{n} days of validity remaining',
  '正在读取证书有效期': 'Reading certificate validity',
  '未能读取证书有效期': 'Could not read certificate validity',
  '尚未检测证书': 'No certificate checked yet',
  '有效期 {n} 天': 'Validity: {n} days',
  '读取中…': 'Reading…',
  '未获取': 'Not available',
  '剩余': 'Remaining',
  '天': 'day|days',
  '待检测': 'Not tested',
  '有效期弧': 'Validity arc',
  '正常 > 30 天': 'Valid > 30 days',
  '临期 0–30 天': 'Expiring 0–30 days',
  '过期 < 0 天': 'Expired < 0 days',

  // ── TLS certificate: metrics ──────────────────────────────────────────────
  'TLS 版本': 'TLS version',
  'TLS 握手协商结果': 'Negotiated TLS handshake',
  '检测后显示协议版本': 'Protocol version shown after the check',
  '加密套件': 'Cipher suite',
  'TLS 对称加密套件': 'TLS symmetric cipher suite',
  '检测后显示加密套件': 'Cipher suite shown after the check',
  '签发者': 'Issuer',
  '证书颁发机构 (Issuer)': 'Certificate authority (Issuer)',
  '检测后显示签发者': 'Issuer shown after the check',
  '主机名校验': 'Hostname verification',
  '已通过': 'Passed',
  '未通过': 'Failed',
  '证书链 + 主机名 SAN 校验': 'Certificate chain + hostname SAN verification',
  '检测后显示校验结果': 'Verification result shown after the check',

  // ── TLS certificate: target form ──────────────────────────────────────────
  '证书检测目标': 'Certificate check target',
  '检测目标': 'Test target',
  '输入域名或 IP 与端口，读取目标 TLS 证书链、有效期与握手参数。':
    'Enter a domain or IP and port to read the target TLS certificate chain, validity and handshake parameters.',
  '域名或 IP': 'Domain or IP',
  '例如 example.com 或 www.baidu.com': 'e.g. example.com or www.baidu.com',
  '域名或 IP，例如 example.com': 'Domain or IP, e.g. example.com',
  '端口': 'Port',
  '默认 443 · 1–65535': 'Default 443 · 1–65535',
  '检测从本机直连目标端口，仅读取 TLS 握手与证书信息，不会发送业务数据。证书链与主机名会在本机完成校验。':
    'The check connects directly from this device to the target port and reads only the TLS handshake and certificate. No business data is sent. Chain and hostname verification runs locally.',
  '检测证书': 'Check certificate',
  '支持域名与 IP 地址；默认检测 HTTPS 443 端口。':
    'Domains and IP addresses are supported; the default is HTTPS port 443.',
  '请输入要检测的域名或 IP，例如 example.com。':
    'Enter a domain or IP to check, for example example.com.',
  '端口需为 1–65535 之间的整数，默认 443。':
    'Port must be an integer from 1 to 65535; the default is 443.',
  '已返回部分证书信息，请检查下方内容；也可以更换目标域名或端口后重试。':
    'Partial certificate information was returned; check the details below, or try a different domain or port.',
  '请确认域名可解析、端口已开放并运行 TLS 服务；IP 地址同样支持检测。':
    'Make sure the domain resolves and the port is open with a TLS service running. IP addresses are supported too.',
  '证书检测失败，请稍后重试。': 'TLS certificate check failed. Please try again later.',

  // ── TLS certificate: details ──────────────────────────────────────────────
  '证书详情': 'Certificate details',
  '证书链、有效期、SAN 与 TLS 握手信息': 'Certificate chain, validity, SANs and TLS handshake',
  '正在检测': 'Checking',
  '暂无详情': 'No details',
  '生效时间': 'Valid from',
  'Not Before · 证书开始生效': 'Not Before · Certificate becomes valid',
  '到期时间': 'Expires',
  'Not After · 证书到期时间': 'Not After · Certificate expiry',
  '剩余有效期': 'Days remaining',
  '主体 (Subject)': 'Subject',
  '签发者 (Issuer)': 'Issuer',
  'TLS 协议': 'TLS protocol',
  '序列号 (Serial)': 'Serial',
  '授权校验': 'Authorization',
  '已通过证书链与主机名校验': 'Passed chain and hostname verification',
  '未通过校验': 'Verification failed',
  'SAN · 主题备用名称': 'SAN · Subject Alternative Names',
  '{n} 个': '{n} entry|{n} entries',
  '该证书未提供 SAN 扩展。': 'This certificate has no SAN extension.',
  '正在读取 {target} 的证书链与握手信息…':
    'Reading the certificate chain and handshake details for {target}…',
  '检测未完成，暂无证书详情': 'Check not completed — no certificate details yet',
  '请根据上方错误提示修正目标后重新检测，读取到的证书信息会显示在这里。':
    'Fix the target according to the error above and check again; certificate details will appear here.',
  '输入域名或 IP 并点击「检测证书」，有效期与签发信息会显示在这里。':
    'Enter a domain or IP and click “Check certificate”; validity and issuer details will appear here.',

  // ── direct mode ───────────────────────────────────────────────────────────
  '当前为直连模式，DNS 泄漏检测需通过代理节点发起；请先切换到规则或全局代理模式。':
    'The core is in direct mode. DNS leak tests must go through a proxy node; switch to Rule or Global mode first.',
  '切换到代理模式': 'Switch to proxy mode',
  '直连模式下不可检测；请先切换到规则或全局代理模式': 'Unavailable in direct mode. Switch to Rule or Global mode first.',
  '直连模式不可用': 'Unavailable in direct mode',
  '需切换模式': 'Switch mode',
  '待切换模式': 'Switch mode first',
  'DNS 泄漏检测需经当前代理节点发起；当前核心运行在直连模式，检测暂不可用。':
    'DNS leak tests must go through the current proxy node. The core is running in direct mode, so this test is unavailable.',
  '直连模式': 'Direct mode',
  '需切换到代理模式': 'Switch to proxy mode',
  '直连模式下无法开始检测。': 'DNS leak testing cannot start in direct mode.',
}

export default dict
