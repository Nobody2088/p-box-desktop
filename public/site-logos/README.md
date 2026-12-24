# 站点连通 · 官方品牌 Logo 资源

本目录包含站点连通工具 24 个内置站点的**官方品牌图标**，全部随应用离线打包
（`public/site-logos/`），运行时不依赖外网。

- 获取日期：**2026-12-22**（来源 URL 与哈希文件名以当日抓取为准，官方 CDN 可能随版本更新）。
- 规格：统一输出为 **128×128 PNG**（RGBA，透明底 / 官方圆角图标，文件体积约 4–24 KB，24 个合计约 267 KB；含联系表与 README 的目录总计约 0.65 MB，< 800 KB）。
- 处理：仅做缩放（Lanczos）；对原本为直角方块的官方 App 图标加 28 px 圆角透明蒙版，
  对 Spotify 的 App 图标裁剪出官方绿色圆形标识并加圆形透明蒙版，其余保持官方原貌（透明或官方自带圆角）。
- 联系表：`contact-sheet.png`（24 个图标 × 名称，含 36 px 浅底 / 深底缩略预览，供人工复核）。
- 文件名与内置站点 `id` 一一对应：`<siteId>.png`；前端通过 `src/components/networktools/siteLogos.ts`
  的 `resolveSiteLogo()` 以相对路径 `./site-logos/<siteId>.png` 加载。
- 商标声明：**所有名称、Logo 与商标均归各自所有者所有**；此处仅用于在站点连通检测中标识对应站点，
  不代表 PBox 与这些品牌存在合作、赞助或背书关系，亦不构成对任何品牌资产的授权许可。
  如权利人要求移除，请删除对应文件并更新 `siteLogos.ts` 与 `shared.tsx` 中的内置映射。

## 逐项来源

| siteId | 站点 | 来源（官方站点 / 官方 App Store 图标） | 原始规格 | 处理 |
| --- | --- | --- | --- | --- |
| `google` | Google | <https://www.gstatic.com/images/branding/product/2x/googleg_96dp.png>（Google 官方品牌资源） | 192×192 PNG | 缩放 128 |
| `youtube` | YouTube | <https://www.youtube.com/s/desktop/17af9725/img/favicon_144x144.png>（YouTube 站点 favicon 144） | 144×144 PNG | 缩放 128 |
| `github` | GitHub | <https://github.com/fluidicon.png>（GitHub 官方 fluid icon） | 512×512 PNG | 缩放 128 |
| `twitter` | X (Twitter) | <https://abs.twimg.com/responsive-web/client-web/icon-ios.77d25eba.png>（X 官方 CDN App 图标） | 1024×1024 PNG | 缩放 128 + 圆角 |
| `facebook` | Facebook | <https://www.facebook.com/images/fb_icon_325x325.png>（Facebook 官方图标） | 325×325 PNG | 缩放 128 |
| `instagram` | Instagram | <https://static.cdninstagram.com/rsrc.php/yw/r/icwX0xAk0pz.webp>（Instagram 站点 apple-touch-icon） | 180×180 WebP | 缩放 128 |
| `telegram` | Telegram | <https://telegram.org/img/t_logo.png>（Telegram 官方 Logo） | 128×128 PNG | 原样 |
| `discord` | Discord | <https://discord.com/assets/favicon.ico>（Discord 站点 favicon） | 256×256 ICO | 缩放 128 |
| `netflix` | Netflix | <https://www.netflix.com/favicon.ico>（Netflix 站点 favicon） | 64×64 ICO | 放大 128（Lanczos） |
| `spotify` | Spotify | App Store 官方图标（Spotify，id `324684580`）：<https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/b6/7e/e9/b67ee97c-2d08-5e8d-b010-730e05436421/AppIcon-0-0-1x_U007epad-0-1-0-0-85-220.png/512x512bb.jpg> | 512×512 JPG | 裁剪官方绿色圆形标识 + 圆形蒙版 + 缩放 128 |
| `chatgpt` | ChatGPT | App Store 官方图标（ChatGPT，id `6448311069`）：<https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/79/d5/73/79d57389-3bdc-2667-60a5-bdbfe128f6a5/AppIcon-0-0-1x_U007epad-0-0-0-1-0-0-85-220.png/512x512bb.jpg> | 512×512 JPG | 缩放 128 + 圆角 |
| `claude` | Claude | <https://claude.ai/images/claude_app_icon.png>（Claude 官方 App 图标） | 338×338 PNG | 缩放 128 + 圆角 |
| `gemini` | Gemini | <https://www.gstatic.com/lamda/images/gemini_sparkle_4g_512_lt_f94943af3be039176192d.png>（gemini.google.com 声明的官方图标） | 512×512 PNG | 缩放 128 |
| `perplexity` | Perplexity | <https://www.perplexity.ai/favicon.png>（Perplexity 站点 192 图标） | 192×192 PNG | 缩放 128 |
| `coze` | Coze | <https://sf-coze-web-cdn.coze.com/obj/coze-web-sg/obric/coze/favicon.1970.png>（coze.com 站点 favicon） | 144×144 PNG | 缩放 128 |
| `baidu` | 百度 | App Store 官方图标（百度，id `382201985`）：<https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/0a/8e/03/0a8e034b-96f9-7889-5924-67d3176275f2/AppIcon-0-0-1x_U007epad-0-1-0-0-sRGB-85-220.png/512x512bb.jpg> | 512×512 JPG | 缩放 128 + 圆角 |
| `taobao` | 淘宝 | <https://img.alicdn.com/tps/i3/T1OjaVFl4dXXa.JOZB-114-114.png>（taobao.com 声明的 apple-touch-icon） | 114×114 PNG | 放大 128 + 圆角 |
| `jd` | 京东 | <https://img12.360buyimg.com/img/jfs/t1/401590/21/4038/26890/69aab4aeFa478e02e/02760c00c0a358ab.png>（jd.com `manifest.json` 声明的 192 图标） | 192×192 PNG | 缩放 128 |
| `bilibili` | 哔哩哔哩 | <https://i0.hdslb.com/bfs/static/jinkela/long/images/512.png>（bilibili.com 声明的 apple-touch-icon） | 512×512 PNG | 缩放 128 + 圆角 |
| `weibo` | 微博 | App Store 官方图标（微博，id `350962117`）：<https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/17/f5/9a/17f59acb-2fd8-7d06-aac6-a6cd62b4683b/WeiboAppIcon-0-0-1x_U007epad-0-1-0-85-220.png/512x512bb.jpg> | 512×512 JPG | 缩放 128 + 圆角 |
| `zhihu` | 知乎 | <https://static.zhihu.com/heifetz/assets/apple-touch-icon-152.81060cab.png>（zhihu.com 声明的 apple-touch-icon） | 152×152 PNG | 缩放 128 + 圆角 |
| `douyin` | 抖音 | App Store 官方图标（抖音，中国区 id `1142110895`）：<https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/4f/47/1a/4f471a17-dc88-2e51-0155-071935b78b70/AppIcon-0-0-1x_U007emarketing-0-0-0-7-0-0-85-220.png/512x512bb.jpg> | 512×512 JPG | 缩放 128 + 圆角 |
| `qq` | 腾讯QQ | <https://mat1.gtimg.com/qqcdn/qqindex2021/favicon.ico>（qq.com 站点 favicon） | 96×96 ICO（PNG 数据） | 放大 128（Lanczos） |
| `wechat` | 微信 | App Store 官方图标（WeChat，id `414478124`）：<https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/f3/40/1f/f3401fb5-9ad1-23f8-4494-ab4cdf7931dc/AppIcon-0-0-1x_U007epad-0-1-0-0-sRGB-0-0-85-220.png/512x512bb.jpg> | 512×512 JPG | 缩放 128 + 圆角 |

说明：
- 优先使用站点自身声明的 favicon / apple-touch-icon / 品牌图片；Claude、X、WeChat、微博、抖音、百度、ChatGPT、Spotify 的站点 favicon 仅 32–64 px 或受访问限制，因此改用品牌方在 Apple App Store 发布的官方 App 图标（高分辨率、无歧义）。
- 所有处理仅限裁剪 / 缩放 / 圆角蒙版，未重绘、未改色、未替换为通用占位图。
- 联系表 `contact-sheet.png` 由最终落盘的 24 个 PNG 直接生成；复核结论：24 个图标均与站点品牌一一对应、清晰可辨、无空白/坏图/重复错配，浅底与深底 36 px 缩略均可辨识。
