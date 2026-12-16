# v185 · iOS PWA 顶部状态栏（时间/信号/电池）背景透明沉浸透底

1. **iOS Standalone PWA 全屏透明状态栏透底（`public/index.html`、`public/src/boot-ios.js`、`public/src/main.js`、`public/styles/vane.css`）**：
   - 将 `<meta name="apple-mobile-web-app-status-bar-style">` 由 `default`（导致系统保留顶部纯色实体条、遮挡网页网格/光晕背景）统一设为 **`black-translucent`**，让网页坐标系直接延伸至屏幕物理顶端 `y = 0`（时间、灵动岛、信号与电池正下方即可透出完整格纹与主题光晕背景）。
   - 为浅色 Pass Skin 桌面独立模式（`data-pwa-standalone="true"`）在 `.wash`、全屏歌词 `#lyricOverlay`、设置页 `#settingsScrim` 与进站门禁 `#loginGate` 顶部叠加极轻柔半透明渐变（保留底纹透出感的同时兼顾系统白色时间/电量字迹清晰可读），并移除暗色表盘模式下 `.wash` / 浮层顶部的纯黑遮盖带。
   - **升级 PWA 缓存版本至 `v185`（`public/sw.js` `vplayer-runtime-v185`）**。

---

# v184 · 三平台搜索原唱统一置顶、屏蔽 58s/78s 假原版与纯音乐误判、加速并保障歌曲宝兜底可达

1. **彻底根治“假原版 / 纯音乐 / 试听截断”抢占播放（`functions/api/[[path]].js`、`public/src/api.js`、`public/src/engine.js`、`public/src/main.js`）**：
   - 新增 `isInstrumentalLyric()` 检测：主源 `/qq_music` 或缓存歌词若对非纯音乐曲目仅返回 `编曲：xx / 纯音乐，请欣赏`，在 `assertFullPrimaryTrack()` 与 `/api/lyric`、`api.js` 客户端缓存层直接判废并切走真实原唱线路。
   - 封堵 `resolveCrossSourceUrl()` 漏洞：此前网易云搜不到正版时回退 `fetchGdSearch('163')` 因缺失时长字段，导致 `春娇与志明(正式版）`（`78s`）与 `春娇与志明（罗生门（原版）`（`58s`、`编曲：呱唧`）绕过时长筛选劫持 QQ/酷狗 原唱。现严禁在 `cloudsearch` 已成功且故意淘汰杂牌后回退无时长 `gdSearch`，并对 `>=90s` 曲目一票硬拒 `<65%` 时长的残缺克隆、`（原版）` / `正式版` / `电台版`、嵌套未闭合括号与 `+` 串烧。
   - 收紧酷狗与主源试听阈值：将 `assertFullPrimaryTrack()` 与 `fetchKgSongDirectInfo()` 试听拦截从 `<48s / 680KB` 升级至 `< max(65s, 65%预期时长) / 1.05MB`，拦住 `57s~60s` 假完本与试听流。
   - 确保兜底源**歌曲宝（`gequbao.com`）**稳定生效：`resolveViaLx()` 增加 `8.5s` 节点波次时间熔断（防止死节点拖满客户端 `22s` 超时前根本跑不到 Layer 3），将 `api.song` 备用超延提升至 `30s`；在出现短试听重切或用户点击「点这里换线试试（`rotate >= 1`）」时跳过旧克隆直接优先尝试歌曲宝并同步刷新正确歌词（同时清理 `engine.js` `isShortTrialClip` 原先无 `rotate` 重复撞同一缓存的无效重试）。
2. **网易 / QQ / 酷狗三端搜索统一“真原唱置顶”（`functions/api/[[path]].js`）**：
   - 将原唱补全推广为三平台统一的 `supplementOriginalSearch()`：网易搜单一歌名如「春娇与志明」或 QQ/酷狗主搜只返回 `Live` / DJ 杂牌时，自动跨端比对并合入跨平台共识的原唱录音室曲目（`prioritizeOriginalSearchItems()` 新增跨平台 `(歌名, 原唱)` 共识加分与 `DJxxx` / `+` 串烧重罚），保证无论停在哪个搜歌标签页，真原唱都在首位。
3. **版本升级至 `v184`（`public/sw.js`、`public/index.html`、`public/src/boot-ios.js`、`public/src/main.js`）**。

---

# v183 · 搜索/VIP 原唱人声优先、YRC 逐字流金歌词同步、INVITE ONLY 门禁精简与首次入场非杰伦 4 曲精选

1. **搜索与榜单 VIP 全面“原唱优先”、绝不播纯音乐/钢琴伴奏（`functions/api/[[path]].js`、`public/src/api.js`、`public/src/engine.js`、`public/src/main.js`）**：
   - 新增 `isInstrumentalTrack()`、`COVER_EXPLICIT_RE`、`NON_ORIGINAL_EDITION_RE`（同步拦截 `治愈版 / 温柔版 / 纯享版 / 抖音版 / 气泡音` 等二创版本而保留合法 `国语版`）与 `splitArtistTokens()`/`artistsOverlap()`，跨源匹配 `scoreMatchedSongCandidate()` 对 `伴奏 / 纯音乐 / 钢琴版 / 吉他版 / karaoke / 纯音乐专辑` 一票硬拦截（即使同艺人同时长亦不误选），并修复 `prioritizeOriginalSearchItems()` / `supplementNeteaseOriginalSearch()` 同名盗传者（如 `告白气球 / 告白气球`）与多人二创反超原唱独唱录音室版本的问题。
   - `/api/search` 全平台接入 `prioritizeOriginalSearchItems()` 原唱重排与 `vip`/`duration` 字段；网易云搜索若因版权屏蔽仅剩翻唱、钢琴版，或搜索歌手名（如「周杰伦」）时其主导录音室原唱不足 3 首，自动通过 `supplementNeteaseOriginalSearch()` 并发拉取 QQ/酷狗 正版专辑原唱曲目并置顶展示。
   - 接入实测可用的**第三层公共破解与可下载源兜底**：当主源与 `LX_POOL` 备用源均未命中原唱时，按平台拉起 `fetchXunhuisiQqInfo`（巡回寺 QQ 车机通道）、`fetchPublicWyVipUrl`（`nianxin-wy` / `kxwa-wy`）与 `resolveCrossSourceUrl()`（并修正 Meting/直连命中时的真实 `backend` 与 `levelLabel` 汇报，不再误标 `gd-api`）；若仍全部未命中，再触发 **歌曲宝（`fetchGequbaoUrl` -> `gequbao.com`）** 搜索+详情 `play_id` 公共可下载通道作为最终兜底，同样经过严格歌名/原唱一致性与完整性校验。
   - `resolveCrossSourceUrl()` 每平台测试前 2 个原唱候选（非 VIP 官方原版优先），且 `fetchGdApiUrl()`、`askLxBackend()` 全协议分支、`fetchQqSongDirectInfo()`、`fetchKgSongDirectInfo()` 与 `assertFullPrimaryTrack()` 将 30 秒试听截断门槛提升至 `1.05MB`（精准拦截如 `721KB` 的试听流），同时在 `/api/stream` 代理修正 QQ CDN `application/x-www-form-urlencoded` MIME 为 `audio/mp4`。
2. **全屏歌词逐字进度条节奏与高精度同步优化（`functions/api/[[path]].js`、`public/src/api.js`、`public/src/lyrics.js`）**：
   - `fetch163LyricDirect()` 请求 `&yv=1` 并通过 `yrcToEnhancedLrc()` 将毫秒级逐字 `yrc` 转为 `<mm:ss.mmm>` Enhanced LRC；`api.js` `parseLrc()` 抽取 `wordMarks` 并保留 `[offset:]` 与双语同时间戳合并。
   - `lyrics.js` 升级 60fps（`16ms`）平滑渲染：有逐字 `wordMarks` 时按每个词/字的精确起止时间戳驱动 `--c` 与 `--g`；普通行级歌词分离 `vocalEnd`（基于字音权重估计合理人声结束时间，长气口停顿不再拉慢整句填色）与 `end`（行保持高亮至下句切换），并按音节权重 `computeCharRanges()` 跳过空格/标点空耗，彻底解决歌词或快或慢对不准的问题。
3. **门禁徽标与首次邀请入场曲单焕新（`public/index.html`、`public/src/main.js`）**：
   - 进站门禁 `.gate__badge` 文案由 `私有声场 · INVITE ONLY` 精简为 `INVITE ONLY`。
   - 将首次通过邀请码进入站点的周杰伦默认精选与 `FALLBACK_CHART_TRACKS` 替换为 4 位不同歌手且已实测可稳定直出音频/封面/歌词的精选单曲：`消愁（毛不易）`、`富士山下（陈奕迅）`、`泡沫（G.E.M.邓紫棋）`、`年少有为（李荣浩）`。
4. **版本升级至 `v183`（`public/sw.js`、`public/index.html`、`public/src/boot-ios.js`、`public/src/main.js`）**。

---

# v182 · 全屏歌词去白边、PWA 甩牌帧率深度优化、设置折叠面板打磨与非塑料进站页重设计

1. **彻底消除全屏歌词白边 / 发光光晕（`public/styles/vane.css`）**：
   - 移除亮色 Pass Skin 下 `#lyricOverlay .lyrics p.lyric.is-seek-target` 与 `.c` 字符上的纯白发光阴影（`rgba(255, 255, 255, 0.96)`），并统一设置 `text-shadow: none !important`、`-webkit-text-stroke: 0` 与 `-webkit-font-smoothing: antialiased`。
   - 取消亮色全屏歌词常驻 `will-change: transform, opacity` 与 `translateZ(0)` 强制离屏放大产生的 WebKit 次像素边缘渗白问题。
2. **PWA 3D 铭牌甩牌流畅度深度优化（`public/src/lanyard.js`、`public/src/main.js`）**：
   - **消除甩牌手势同步阻塞**：将 `saveSession()` 改为 800ms 防抖异步落盘（`scheduleSaveSession()`），并将 `track` 与 `favorites` 触发的跨列表封面合并与全列表重绘包裹进 `deferred()`，避免切歌/双击红心时在 `pointerup` 帧内序列化数百首队列引发掉帧。
   - **静态 PVC/缎面卡底缓存 + 轻量化纹理**：在 `paintVPlayerPassCard()` 中抽离静态底图缓存 `getPassBaseCanvas()`（避免每次歌词与进度更新重绘渐变/网格/丝带），采用轻量签名函数 `buildCardMetaSignature()` 替代每帧全对象 `JSON.stringify`；贴图宽度调优至 `560px`、粗指针移动端 DPR 上限调优至 `1.65`、各向异性采样收敛至 `4`。
   - **延长甩牌保护窗 + O(1) 挂绳曲线**：将 `triggerTrackTransition` 动效保护期 `flingBoostUntil` 从 `260ms` 延至 `620ms`，并保护异步封面回调 `pendingImgTimer` 不抢占飞行帧；将挂绳几何精简至 `44` 段并用 `getPoint`/`getTangent` 替代逐点 200 抽样二分查表，同时收敛物理步进预算（`MAX_STEP = 1/480`、`MAX_SUBSTEPS = 10`）并用 `requestAnimationFrame` 替换 `hintPill.offsetWidth` 强迫重排。
3. **设置面板折叠手风琴与文字布局优化（`public/index.html`、`public/styles/vane.css`）**：
   - 将「离线空间上限」说明从右侧挤占行迁至 `.si__sub`，允许 `.sn` 自动温和换行并防止 `#ownerRoleBadge` 等徽章换行折断；为亮色 Pass Skin 补齐折叠展开高亮、`opt__badge`、`.set-check-pill` 与 `.source-ha-bar` 对比度样式，修复暗色表盘模式下 `.owner-uses-select` 错位白底问题。
   - 移动端（`<= 560px` / `<= 640px`）统一 `#quotaPick` 3 列网格、对齐自定义音源输入网格按钮，防止窄屏挤压。
4. **重新设计高质感私有声场进站页 `#loginGate`（`public/index.html`、`public/styles/vane.css`）**：
   - 彻底移除挂绳织带、金属扣环、打孔槽、塑料工牌图标与装饰条形码等元素，重构为磨砂工作室玻璃 + 唱片同心声场徽章（沿用经典 `#i-vane` 风向标图腾）与清晰的「邀请码 + 昵称」入席表单，并在卡片下方提供 9 款声场色调点缀条，同时完整保留所有原 DOM ID、老成员找回/口令防撞折叠与站长认领入口。
5. **版本升级至 `v182`（`public/sw.js`、`public/index.html`、`public/src/boot-ios.js`、`public/src/main.js`）**。

---

# v181 · 根治收藏/云端封面丢失（同步覆盖与 D1 自动补齐）& 榜单平台按钮居中修复

1. **彻底修复收藏/云端/切歌封面不显示问题（`public/src/main.js`、`public/src/list.js`、`functions/api/_members.js`、`functions/api/[[path]].js`）**：
   - **修复 `flushFav()` 覆写清空本地封面**：服务端返回空 `cover: ''` 收藏条目时，合并本地队列（`tracks`）、收藏（`favorites`）、云端（`cloudTracks`）与本机（`offlineTracks`）已知封面后再写回状态，并将补齐后的封面同步持久化至 D1；同步修复 `_members.js` `patchFavorites` 的 `ON CONFLICT DO UPDATE` 逻辑，阻止空字符串覆盖 D1 已有封面。
   - **跨列表双向封面共享（`syncCoversAcrossLists()`）**：队列（`tracks`）、收藏（`favorites`）、云端（`cloudTracks`）、本机（`offlineTracks`）、榜单（`chartTracks`）与当前曲目按 `normId` / `normKey` 双向互通已知封面，切换打开收藏/云端页立即显示封面，无需等到切歌才显现。
   - **后端批量自动自愈空封面（`enrichMissingNeteaseCovers()`）**：访问 `/api/library`、`/api/members/favorites` 或播放缺封面的 R2 `/api/song` 时，批量通过网易云详情接口补齐 `cover` / `album` 并后台回写 D1 持久化；同步放宽 `/api/library/repair` 修复缺封面的已命名曲目。
   - **`list.js` 断图自愈**：针对 iOS Safari 后台中止图片加载导致的 `complete && naturalWidth === 0` 态增加最多 2 次自动重试，避免永久停留在空徽章。
2. **修复 `#viewCharts` 顶部平台切换芯片文字左偏问题（`public/styles/vane.css`）**：
   - 为 `.panel.card .chart-platforms .chip` 显式补充 `display: inline-flex; align-items: center; justify-content: center;`，修复因继承全局 `.chip` `inline-flex` 导致 `text-align: center` 未能水平居中的问题。
3. **版本升级至 `v181`（`public/sw.js`、`public/index.html`、`public/src/boot-ios.js`、`public/src/main.js`）**：确保已安装 iOS PWA 自动替换缓存并激活新逻辑。

---

# v180 · 亲友全端体验打磨：歌词悬浮播控、行菜单、分平台榜单、搜索分页与设置重排

1. **音质档位与全端白话文案优化（`public/src/api.js`、`public/src/lyrics.js`、`public/index.html`、`public/src/main.js`）**：
   - `api.QUALITY` 以直观音质等级作为主标题（`智能自动 / 流畅 128K / 高清 320K / 无损 FLAC / 高解析 24bit / 至臻母带`），保留航海风级（`轻风 / 强风 / 大风 / 狂风 / 飓风`）作为副标题与音质弹层徽章；`api.labelOf()` 同步输出清晰组合标签。
   - 清理界面内部术语：移除全屏歌词 `N 000°` / `STBY`（改为 `歌词 · 0:23` 进度与 `▶ 跳播 0:00` 胶囊），并将设置与按钮文案中的 `XPBD 物理摆动`、`入库`、`我的上传申请` 优化为「物理垂摆挂绳」、「存云端 / 确认上传」、「我的曲库推荐」。
2. **全屏歌词迷你播控条 & 铭牌手势轻提示（`public/index.html`、`public/styles/vane.css`、`public/src/main.js`）**：
   - `#lyricOverlay` 底部新增悬浮玻璃胶囊播控条（`.lyric-ctl`：`上一首 / 播放暂停 / 下一首 / 收藏 / 复制分享链接`），歌词滚动区底部自动预留安全内边距。
   - 3D 挂绳铭牌舞台底部新增一次性可关闭手势提示条（`#lanyardGestureTip`：`轻点铭牌看歌词 · 左右甩切歌 · 下拉出歌票`），点「知道了」持久化不再打扰；同步收紧窄屏移动端的垂直间距。
3. **分平台榜单筛选、搜索加载更多与列表 `···` 快捷菜单（`public/src/api.js`、`public/src/list.js`、`public/index.html`、`public/styles/vane.css`、`public/src/main.js`）**：
   - 榜单页顶部新增平台切换栏（`#chartPlatformPick`：`全部 / 网易云 / QQ 音乐 / 酷狗`），切换平台自动筛选对应榜单并定位首榜。
   - 搜索支持分批分页（`api.search` 透传 `offset` / `limit`）：列表底部提供 `#searchMoreBar`（`加载更多结果`），自动去重追加并更新本地搜索缓存。
   - `TrackList` 集成紧凑 `more`（`···`）上下文菜单 `#rowMenu`（单行最多 3 个动作图标）：集中提供「设为下一首播 / 加入队列末尾 / 复制分享链接 / 下载到本机 / 存到共享曲库」（含云端管理员二次确认删除），并支持 `?song=` 分享直达链接生成。
4. **设置页高频优先重排与折叠整合（`public/index.html`）**：
   - 调整设置页分组优先级为：`安装到桌面 (#installRow)` → `我的通行证与共享 (#memberRow)` → `播放与常用设置 (#resolverRow)` → `离线与存储 (#storageRow)` → `折叠扩展组 (#ambienceFold / #lockScreenGroup / #batchImportFold / #advancedSettingsFold)`，将氛围白噪音、容量配额与常驻/自动缓存等低频项优雅折叠收纳。

---

# v179 · 修复列表（榜单/队列/云端）封面未加载与云端封面回填

1. **根治 `v178` 列表封面（榜单、队列、云端、搜索、收藏）不加载问题（`public/src/list.js`、`public/styles/vane.css`、`public/sw.js`）**：
   - **根因**：`v178` 在 `list.js` 中为待加载图片的 `<img>` 提前添加了 `is-empty` 类，而 `vane.css` 存在 `.row__thumb.th .row__art.is-empty { display: none; }` 且图片默认 `loading="lazy"`；浏览器对处于 `display: none` 的懒加载 `<img>` 直接跳过发起 `/api/image` 请求与触发 `load` 事件，导致切歌主页（走 JS `new Image()`）封面正常，但所有列表内缩略图全部停留为空白占位。
   - **修复**：仅在确实无封面 URL（`!art`）或 `error` 时保留 `.is-empty`（`display: none`）；有封面地址时立即移除 `is-empty` 并改为 `loading="eager"`（配合虚拟列表仅渲染可见行），通过 `.row__thumb.th .row__art { opacity: 0 }` 与 `.row__thumb.th.has-art .row__art:not(.is-empty) { opacity: 1 }` 实现加载前先展示底层徽章、解码完毕平滑显影，彻底避免灰框与阻断加载。
   - **封面缓存加固**：`sw.js` 升级至 `vplayer-runtime-v179` / `vplayer-covers-v4` 并强制校验 `ct.startsWith('image/') && !ct.includes('svg')` 才允许写入本地封面缓存，同时清扫历史 `v1..v3` 封面缓存。
2. **云端曲库同步自动回填队列/收藏缺失封面（`public/src/main.js`）**：
   - `adoptCloudLibrary()` 现会同步将云端曲库已存储的封面图回填给当前队列（`tracks`）、收藏（`favorites`）及当前曲目（`track`）中缺失 `cover` 的同名同 ID 条目并即时重绘列表。

---

# v178 · 线上实测问题全量修复：自定义域 R2 鉴权、跨源歌名错配、试听片段防跳歌与零 CORS/零闪屏打磨

1. **修复自定义域名 R2 音频 `401` 与浏览器 `CORS` 控制台报错（`functions/api/_library.js`、`functions/api/[[path]].js`、`public/src/api.js`、`public/src/engine.js`）**：
   - `trackAsSong()` 在未配置 `R2_PUBLIC_BASE` 时改返回相对路径 `/api/library/audio/:id`，`[[path]].js` 新增 `formatPlayableUrl()` 对 HTTP 外链统一返回相对路径 `/api/stream?url=...`，彻底避免自定义反向代理域名（如 `vane4.cc.cd -> vplayer4.pages.dev`）误将曲库链接当作跨域地址转发导致 `401`。
   - `api.isApiUrl()` 与 `withToken()` 增强对 `.pages.dev/api/(library/audio|stream|image)` 的兼容归一化；边缘热链缓存键升级至 `song-url.cache/v2/` 使旧缓存失效。
   - 桌面端与移动端统一采用 `dial.js` 平滑行波动画，取消在单例 `<audio>` 上挂载 `crossOrigin="anonymous"` 与 `createMediaElementSource()`（`WANT_ANALYSER = false`），彻底消除外链 CDN 无 ACAO 响应头导致的浏览器 CORS 报错、双倍重放与切回 R2 后外链静音问题。
2. **根治跨源歌曲元数据/歌词错配（如「晴天」误配 `210049 / 布拉格广场`）与 `0:28` 试听截断误跳下一首（`functions/api/[[path]].js`、`public/src/engine.js`）**：
   - 抽离共享候选评分器 `scoreMatchedSongCandidate()` / `pickScoredSongCandidate()`：在 `resolveCrossSourceUrl()`（NetEase / QQ / 酷狗）与 `fetchCrossSourceBilingualLyric()` 中强制校对清洗后的歌名一致性与歌手/时长匹配度，拒绝仅因歌手和时长接近而误中无关曲目。
   - **试听片段双重拦截**：后端 `verifyPlayableCandidateUrl()`、`assertFullPrimaryTrack()` 与 `fetchKgSongDirectInfo()` 对标称时长 `>= 75s` 的曲目校验响应 `Range` 总字节数与酷狗付费状态（拒绝 `32KB..720KB` 的 30 秒试听剪辑）；前端 `engine.js` 在 `ended` 事件新增 `isShortTrialClip` 分支，遇真实文件时长明显短于标称时长时不再重复 `_r=` 寻址并误跳队列下一首，而是自动无缝切换至完整备用源。
3. **`LX_POOL` 节点清洗与高可用熔断滞回优化（`functions/api/[[path]].js`）**：
   - 移除触发 SafeLine WAF `HTTP 468` 拦截页的 `meting-duanjinglin` 节点；将 `meting-injahow` 地址补全尾斜杠免除 `301` 跳转，并将仅在网易云可用的 `meting-pentsuo` 收窄为 `['wy']`（隔离其重定向至无效 `https://aqqmusic.tc.qq.com/` 的 Tencent 分支），保留 6 个实测可用协议节点。
   - 区分软内容空返回（如 VIP 曲目在某节点暂无资源）与硬网络/WAF 故障（`403` / `468` / `429` / `5xx` / 超时）：运行期软空返需连续 3 次失败才触发冷却熔断，防止单个 VIP 曲目误杀健康公共节点；主动探针保持即时摘除。
4. **冷启动零闪屏、成员端设置权限收敛与搜索/抽屉/封面细节打磨（`public/src/boot-ios.js`、`public/src/main.js`、`public/src/list.js`、`public/styles/vane.css`、`public/sw.js`）**：
   - `boot-ios.js` 对携带 `?invite=` / `?code=` 或 `/XXXX-XXXX` 短码的未登录访问首帧前即设置 `data-pre-gate="1"`；`boot()` 对无本地缓存状态的首次访问先在首帧幕布下等待 `/api/health`（上限 900ms）后再显影，彻底消除主界面闪现；静态音频恢复延后至 `refreshCloudLibrary()` 完成之后执行，消除冷启对 R2 歌曲的冗余 `/api/song` 请求与中止。
   - `paintMembership()` 在私密部署非站长成员下完整隐藏 `#advancedSettingsFold`（站长管理控制台）；`searchInput` 支持 `e.isComposing` 中文输入法回车保护；收紧移动抽屉滑入过渡并强化 `#libPick` 轻点捕获确保「云端」子标签首次轻点即生效；`list.js` 默认保持 `.is-empty` 图标徽章直至封面解码 `load` 完成，避免灰框闪烁。

---

# v177 · 亲友零门槛改版：极简双框入场、主屏幕免重登接力 & 主舞台文案白话化

1. **添加主屏幕（PWA）免重登接力（`functions/api/[[path]].js`、`public/src/boot-ios.js`、`public/src/main.js`）**：
   - 新增 `GET /api/manifest` 私有无缓存清单路由（`Cache-Control: private, no-store`），在成员登录后动态更新 `<link rel="manifest" id="appManifest">`，将 `start_url` 绑定为 `/?source=pwa&mt=<token>`；iOS 非独立模式下开启安装提示时同步临时接力地址并在关闭提示后立即清理。
   - `boot-ios.js` 在 `<head>` 首帧绘制前同步提取 `mt` / `install_pass` 写入桌面 PWA 的独立 `localStorage` 并用 `history.replaceState` 清空地址栏参数，彻底避免从 Safari 添加到主屏幕后再次要求填邀请码。
   - 识别微信/QQ 内置浏览器，仅呈现一行轻量化顶部/底部引导（提示用系统默认浏览器打开）；首次主屏幕安装横幅改为入站后触发，不遮挡登录卡片。
2. **极简登录核验铭牌（`public/index.html`、`public/styles/vane.css`、`public/src/main.js`）**：
   - `#loginGate` 主区域精简为「邀请码 + 怎么称呼你」2 个输入框与「立即进入」大按钮（完整保留 9 色铭牌调色盘与 3D 挂绳视觉）；将重入口令与老成员找回说明折叠进默认闭合的 `#gateMoreFold`，并在验证报错提示口令/找回时自动展开并聚焦口令框。
3. **主界面徽章与报错口语化（技术细节收进站长管理）**：
   - 新增 `friendlyQualityBadge()` 与 `friendlyPlaybackError()`：主舞台音质条、来源芯片（`网易云 / QQ / 酷狗`）、3D 铭牌卡片状态及海图签统一显示「高清 · 在线专线 / 共享曲库 / 已离线」等人话标识；播放失败统一翻译为「这首歌当前线路有点堵（点这里换线试试）」。
   - 私密站点普通成员设置页隐藏 `全链路验真` 与节点排行条（保留简明的「智能自动 / 备用专线」选择）；真实节点名称、延迟测活与云端库维护完整保留供站长使用。

---

# v176 · 修复 Cloudflare Pages Pretty URLs 下 Service Worker 触发 `ERR_FAILED` 无法访问问题

1. **定位并根治 `v175` 上线后首页触发 Chrome/Safari `ERR_FAILED` 的故障（`public/sw.js`）**：
   - **根因**：Cloudflare Pages 默认启用 Pretty URLs，对 `/index.html` 返回 `HTTP/2 308 -> /` 重定向；`v175` 的 `sw.js` 预缓存了 `/index.html` 并在 `handleNavigation()` 中读写 `/index.html`，将带 `redirected === true` 的响应直接交还给 `mode: 'navigate'`（`redirect: 'manual'`）的导航请求，触发浏览器安全限制直接中止加载并报错 `ERR_FAILED`。
   - **修复**：移除 `SHELL` 中的 `/index.html`，统一只缓存与校验规范路径 `'/'`；新增 `normalizeResponseForCache()`，若上游或缓存响应带有 `redirected === true`，自动重包装为干净的非重定向 `Response` 后再缓存与返回，彻底杜绝 `ERR_FAILED`。
   - **回归测试**：在 `test/permissions.test.mjs` 新增 `v176 regressions` 与本地预览服 `308 /index.html -> /` 仿真验证。

---

# v175 · 彻底根治 PWA 冷启动/后台重开多次闪烁、登录原地平滑切换 & 成员细节加固

1. **消除每次从后台关闭再重开 PWA 时（站长 & 成员）的多次视觉闪烁**：
   - **前置预绘（`public/index.html` & `public/src/boot-ios.js`）**：将 `<script src="/src/boot-ios.js?v=v175">` 移至 `<head>` 内 `vane.css` 之前同步执行，在首帧绘制前恢复用户保存的 9 色 `--crew-*` 主题、舞台模式（`data-stage-mode` / `data-pass-skin`）、`theme-color`、`--app-h` 及未登录门禁预态（`data-pre-gate="1"`），消除首帧“未登入先闪出播放器 1.7 秒 / 先闪白底或绯红再跳变个人配色”的闪烁。
   - **水合幕布与同步队列恢复（`public/src/main.js` & `public/styles/vane.css`）**：在 `html.is-booting` 下同时屏蔽 `transition` 与 `animation`（含 `.wash` 与 `#loginGate`），引入 `is-hydrating` 在首帧完成 `hydrateSessionSync()` 队列曲目恢复与 `mountLanyard()` 首帧就绪后整帧呈现，彻底消除 `no signal` / `Nothing on the air` 闪烁；同时对 `refreshOfflineIds`、`adoptCloudLibrary`、`flushFav` 加入集合/元数据等价守卫，避免启动后多列表无意义全量重绘。
   - **Service Worker 0ms 热启与静默升级（`public/sw.js` `vplayer-runtime-v175`）**：导航 HTML 与同版本资源改为优先命中版本化 Cache Storage 并后台静默校验更新（SWR），不再因 `no-store` 阻塞冷启 5–7 秒；移除 `controllerchange` 启动期 `location.reload()` 抢占刷新（同版本新 Worker 接管也不误报新版，跨版本提示或于下次冷启动生效）。
   - **WebGL `ResizeObserver` 防清屏闪烁（`public/src/lanyard.js`）**：在 `resize()` 中当 `placed && !dimensionsChanged` 时直接跳过 `renderer.setSize()` 与重绘，消除布局观测回调引发的画布闪黑/闪白。
2. **修复认证与细节体验 Bug**：
   - **登录/认领原地过渡**：`completeAuthSession()` 替代原有 `gateSucceed()` 中的 `location.reload()` / `location.replace()` 整页强刷，并同步重置 `gateShownForAuth` 状态与清理无效旧令牌，防止被移除后重登再次失效时无法弹出门禁；登出时暂停音频、清理云端状态与重置 `preGate`。
   - **其他细节修复**：修复未登录启动有本地缓存队列时提前请求 `/api/song` 触发 `401` 的时序；修复 `mb()` 与 `#libraryUsage` 在缺省字段下显示 `NaN MB` 的问题；为 `api.js` 全部 `401` 分支补全 `Boolean(memberToken())`；修复历史单次码成员重登时自动补全 `REC-` 找回码（`functions/api/_members.js`）；同步清理测活按钮中过时的「14 节点」文案；同步更新 `README.md` 与 `scripts/check-dom-contract.mjs`。

---

# v166 · 阻断桌面端登入自动下载歌曲、登入站点（#loginGate）铭牌化重塑 & 九色铭牌光谱图标设计

1. **深度排查并修复桌面端成员登入后自动下载歌曲的三大根因（`public/src/store.js`、`public/src/main.js`、`public/src/engine.js`、`functions/api/_library.js`、`functions/api/[[path]].js`）**：
   - **根因 1（桌面端 `navigator.connection` + 收藏同步早于云端曲库加载触发 `sweepAutoOffline`）**：iOS Safari 不支持 `navigator.connection`（`onWifi()` 恒为 `null`），而桌面端 Chrome/Edge 的 `onWifi()` 返回 `true`；且成员登入后 `flushFav()` / `memberFavorites()` 在 `refreshCloudLibrary()` 完成前先写入 `store.set({ favorites })`（此时 `libraryIds` 仍为空），导致云端曲库歌曲被误判为未离线而触发每轮 12 首的批量后台下载。现已加入 `auto_offline_v3` 迁移将历史自动下载开关重置为 `off`，强制在同步收藏前先 `await refreshCloudLibrary()`，并在 `sweepAutoOffline()` 中增加登入态与云端曲库就绪门控。
   - **根因 2（登入后静默恢复 `autoplay: false` 触发 `<audio preload="auto">` 与 `warmNeighbours({ bytes: true })` 后台拉取整首音频）**：`restoreSession()` 在静默恢复时调用 `el.pause()` 触发 `<audio>` 的 `pause` 事件，进而启动 `scheduleWarm(200, { bytes: true })` 后台解析 10 首歌曲并通过 `warmBlob()` 下载整首无损/母带音频字节。现改为静默恢复时使用 `preload="metadata"`、不冗余触发 `el.pause()`，且在用户未开始播放前禁止 `store.on` 与 `playIndex(autoplay: false)` 触发后台预热与 `warmBlob` 下载。
   - **根因 3（音频流返回 `application/octet-stream` 触发桌面浏览器/IDM 下载弹窗拦截）**：`serveTrack` 与 `relayAudio` 现根据音频后缀自动补齐标准 `audio/flac`、`audio/mpeg`、`audio/mp4` 等 MIME 类型并显式设置 `Content-Disposition: inline`，杜绝桌面下载器拦截弹窗。
2. **未登入时弹出的登入站点（`#loginGate`）全面重塑为 3D 挂绳铭牌 UI（`public/index.html` & `public/styles/vane.css`）**：
   - 去除原有暗黑背景遮罩，改为与主舞台一致的米白方格纸铭牌背景 + 顶部九色铭牌主题切换胶囊栏（未登入亦可实时切换 9 种铭牌配色）。
   - 采用仿真编织挂绳（`VANE AUDIO`）、立体金属银色夹扣、吊环孔位、防伪星芒铭牌环、票根输入框及底部条形码（`VANE AUDIO PASS · NO. VP-GATE`）完整呈现铭牌核验质感。
3. **基于 9 款铭牌配色灵感大胆重设计全套应用图标（`public/img/vane.svg`、`public/img/vane-maskable.svg`、`180/192/512 PNG` & `#i-pass-logo`）**：
   - 以「九色铭牌光谱扇面 + 编织挂绳金属夹 + 黑胶防伪光谱环 + 风向标指针 + 铭牌条形码」为核心视觉语言，同步更新 SVG 矢量图标、iOS/PWA 多尺寸超采样 PNG 图标与顶栏品牌徽标。

---

# v165 · 修复多次甩牌切歌封面图卡在上一首 & 修复首次打开 PWA 误报「音源打不开」

1. **修复多次连续甩牌切歌时铭牌内封面图不更新或停留在上一首的问题（`public/src/lanyard.js`）**：
   - **根因定位**：甩牌切歌会开启 260ms 的动画加速窗口（`flingBoostUntil`），将 `update()` 的重绘延后到定时器中执行；但第一次 `update()` 已立刻通过 `Object.assign(settings, nextProps)` 把 `settings.frontImage` 改成了新歌封面，当 260ms 窗口内触发第二次 `update()`（如歌词、音质标签、播放状态回写或再次甩牌）时，局部变量 `prevCover = settings.frontImage` 读到的已是新歌封面 URL，从而在定时器触发时误判为「封面未变化（`settings.frontImage === prevCover`）」，直接跳过了 `apply()` 与 `loadImage()`，导致 `images.front` 永久停留在上一首歌的图片。
   - **修复方案**：改为以实际完成加载并绑定到卡面的 `loadedFrontUrl` / `loadedBackUrl` 作为唯一比对基准，并在 `update()` 检测到 URL 变化的第一时间立即清空旧歌封面引用、同步读取已缓存图片（`resolvedImages`）或立即发起新封面网络预加载（无需等待 260ms 动画结束）；同时在 `loadImage()` 中加入免 CORS 自动降级重试与失败缓存剔除（`cache.delete(url)`），彻底杜绝连续甩牌时封面残留或加载失败缓存锁死。
2. **修复首次打开 PWA 时误报「这首歌的音源打不开，换个音质或音源再试」（实际按播放可正常播放）的问题（`public/src/engine.js` & `public/src/main.js`）**：
   - **根因定位**：首次打开 PWA 时，若在未满足 iOS WebKit 同步手势激活或异步 `resolveTrack()` 跨网络耗时后调用 `audio.play()`，WebKit 会因自动播放策略抛出 `NotAllowedError`（此时 `audio.src` 已成功绑定有效音源地址且 `audio.error` 为 `null`）；此前 `playIndex()` 与 `recoverBadSource()` 的 `catch` 分支未区分浏览器策略拒绝（`NotAllowedError` / `AbortError`）与真实媒体源损坏（`NotSupportedError` / `audio.error`），将策略拦截误判为音源损坏并写入 `这首歌的音源打不开，换个音质或音源再试`，而用户随后点击播放按钮时因处于同步手势且 `audio.src` 已就绪故能立即正常播放。
   - **修复方案**：
     - 在 `playIndex()` 与 `recoverBadSource()` 中识别 `NotAllowedError` / `AbortError`（且 `!audio.error`），绝不触发错误源恢复或显示「这首歌的音源打不开」，而是保持已解析好的 `audio.src` 待命并静默归位待播态（`playbackError: ''`）。
     - 在首次前台手势触发未预热曲目播放（`!audioUnlocked`）时，于 `await resolveTrack()` 之前同步绑定内存静音帧激活 iOS `<audio>` 元素，避免异步解析返回后手势令牌过期。
     - 在 `boot()` 启动流程中将本地 IndexedDB 离线曲目清点（`refreshOfflineIds()`）与版本号渲染前置到 `restoreSession()` 之前，确保已离线缓存的歌曲在首屏恢复时直接命中本地存储。

---

# v164 · 全站浏览器级 E2E 审计、弹窗控件浅色统一 & DOM/CSP 安全加固

1. **修复弹窗内切换栏与次级按钮残留的深色样式**：
   - 挂牌/撕票弹窗顶部的模式切换栏（`#postcardModePick`：`3D 全息铭牌 | 撕歌词票 | 2D 海图签`）、入库音质选择栏（`#ingestQualityPick`）及版本切换栏（`#verSrc`）原先继承了 `.sg.srcpick` 的 `rgba(0, 0, 0, 0.35)` 黑灰底色，现已全部统一为浅色磨砂槽 + 主题色选中胶囊。
   - 统一弹窗标题（`.sheet__head h2`）、关闭按钮、次级操作按钮（如 `系统分享`）及 iOS 添加主屏幕提示条（`#iosInstallHint`）的浅色对比度，并重映射 `--brass-hi` / `--brass-lo` 避免点击主按钮时闪现旧版暗金配色。
2. **修复撕歌词票模式下点击「保存海报图片」的导出逻辑**：
   - 在「撕歌词票」视图下点击保存或分享时，自动实时重绘锯齿票根画布并以 `vane-ticket-<歌名>.png` 导出，提示「已保存撕下的歌词票」。
3. **DOM 构造与防御性代码加固（零异常启动）**：
   - `list.js` 的 `#createRow()` 由 `innerHTML` 拼接改为原生 `document.createElement` / `createElementNS` 直接构造，消除虚拟列表创建行时的 HTML 解析开销并完全兼容严格 CSP Trusted-Types。
   - `glass-icons.js` 增加对 Safari 锁定模式 / 防指纹扩展下 `ctx.createImageData()` 返回空值的保护；`dial.js` 补齐 `els.svg.closest?.()` 可选链；`main.js` 补齐 `window.scrollTo?.()` 与 `.focus?.()` 保护。

---

# v164 · 全站 Chromium 浏览器真机视口验证与 5 项 UI/交互细节修复

通过无头 Chromium（393×852 iPhone 视口）逐屏截图与计算样式审查，发现并修复以下 5 处细节问题：

1. **修复打开队列/搜索/收藏/榜单弹层时底部五合一导航栏被模糊遮挡**：
   - 此前 `.panel-scrim` 设为全屏高度（`var(--app-h)`）并开启 `backdrop-filter: blur(8px)`，导致其盖在底部 `#rail` 导航栏上方使五个图标变模糊且阻挡点击。
   - 现将 `.panel-scrim` 恢复为透明点击层（`height: calc(var(--app-h) - 62px); background: transparent; backdrop-filter: none`），背景柔化完全由 `body.on-card` 元素级滤镜承担，既无黑灰断层线，又保证底部导航栏始终 100% 清晰可点。
2. **修复队列/收藏列表中无封面曲目的深黑底色块（`.row__thumb.th`）**：
   - 在铭牌浅色皮肤下，将曲目行默认占位缩略图由深黑蓝渐变改为跟随角色主题色的暖白浅色渐变卡片，消除列表左侧的黑块突兀感。
3. **修复挂牌/撕票弹窗（`#postcardScrim`）内部多处排版与深色残留**：
   - 修复弹窗顶部三段切换槽（`#postcardModePick`）此前残留的深灰底色（`rgba(0,0,0,0.35)`）与青色选中态，统一为浅色磨砂槽 + 主题红选中胶囊。
   - 隐藏 `#postcardLanyardWrap` 顶部与挂绳重叠的英文副标题行（`.vp-crew-title-row`），并将弹窗标题精简为单行不换行（`航海铭牌 · 3D 铭牌与歌词票`）。
   - 修复「撕歌词票」视图中无封面歌曲显示裂图图标的问题（自动回退至 `/img/vane-192.png`）。
4. **修复设置页「离线下载音质」标题被挤压折行**：
   - 为 `#settingsScrim .sn .si__title` 增加 `white-space: nowrap; flex: none`，并为设置页顶栏增加细微底部分隔线。
5. **优化首次进入主舞台的铭牌入场摆幅与初始歌词加载**：
   - 收敛 `placeHanging(..., intro=true)` 的初始横向偏移与角速度，避免入场前 1.5 秒铭牌摆出屏幕左边缘；冷启动加载默认精选歌单时自动静默预解析首曲歌词与封面。

---

# v163 · 移除陀螺仪全息光 & 合并两段式下拉手势（短拉暂停/播放 · 深拉撕歌词票）

1. **移除陀螺仪全息光**：
   - 彻底移除 `lanyard.js` 中的 `deviceorientation` / `devicemotion` 监听与权限请求，默认铭牌恢复纯净柔光白卡质感（`foil: 0.0`），零传感器开销。
2. **合并两段式下拉铭牌手势（短下拉暂停/播放 · 继续深拉撕歌词票）**：
   - **第一段（下拉 `56px ~ 118px`）**：显示提示 `⇣ 松手暂停/播放 · 继续下拉撕歌词票`，在此区间松手即触发 **暂停 / 播放**。
   - **第二段（继续下拉超过 `118px`）**：跨过阈值时触发一次轻震反馈，提示切换为 `⇣ 松手撕下当前歌词票`，松手后自动伴随仿真撕纸音效撕下当前歌词票并打开带 Lucide 剪刀图标的票根预览与保存弹窗。

---

# v162 · 修复 iOS PWA 陀螺仪全息光渲染与授权、Lucide 剪刀图标替换与下拉暂停/长按撕票解耦

1. **修复 iOS PWA 中陀螺仪全息光不生效的 3 个根因**：
   - **手势授权时机**：iOS WebKit 的 `DeviceOrientationEvent.requestPermission()` 与 `DeviceMotionEvent.requestPermission()` 仅在 `click` / `pointerup` / `touchend` 中允许弹窗授权（在 `pointerdown` 中调用会被系统静默拒绝）。现已改为在 `pointerup` / `click` / `touchend` 中请求权限，并同时监听 `deviceorientation` 与 `devicemotion`（重力加速度兜底）。
   - **白底 PVC 卡面合成模式修复**：Canvas 2D 中 `globalCompositeOperation = 'overlay'` 在纯白像素（`#ffffff`）上数学计算恒等于纯白（`1.0`），导致彩虹全息光在白色铭牌正面完全隐形。现已改为半透明彩虹棱镜渐变 + 随陀螺仪倾角实时横移的对角激光束（`beamGrad`），倾斜手机即可看到明显的彩虹全息流光。
2. **「撕歌词票」全面换用 Lucide 矢量图标（`#i-scissors` / `#i-ticket`）**：
   - 移除原有的 `✂` 字符，在 SVG Sprite、撕票模式按钮（`#postcardModeTicket`）、齿孔裁切滑块（`#ticketTearHandle`）以及 2D Canvas 票面绘制中全部采用标准 Lucide Scissors 矢量图标。
3. **彻底解耦「下拉暂停/播放」与「撕歌词票」**：
   - **向下拉动 3D 铭牌**：100% 专用于 **暂停 / 播放（`⇣ 松手暂停 / 播放`）**，绝不再与撕歌词票冲突。
   - **长按铭牌歌词票框（0.42s）或点卡片按钮切至「撕歌词票」**：触发撕下当前歌词票弹窗，沿齿孔虚线向右滑动剪刀滑块即可撕下保存。

---

# v161 · 撕歌词票（Tearable Lyric Ticket）、陀螺仪全息光、透明歌词预览栏与冷启动/版本号修复

1. **修复 PWA 设置页版本号不自动刷新**：
   - 移除 `main.js` 中阻止启动前 15 秒内 `controllerchange` 热刷新的限制，当新版 Service Worker 接管且当前未在播放时立即无感刷新。
   - 在 `visibilitychange`（从后台唤醒 PWA）及点击设置页右上角版本号（`VANE · V161`）时主动触发 `reg.update()`，无需杀后台即可感知并升至最新版本。
2. **修复首次进入 PWA 误报「这首歌的音源打不开」+ 歌词预览框改为全透明背景**：
   - 冷启动静默恢复（`autoplay: false`）及云端 D1 残留孤儿记录回退时自动携带 `fresh=1` 重新解析鲜活音源，并在 `_library.js` 中自动清理缺失 R2 对象的孤儿记录，彻底杜绝进入 PWA 时误报红色错误。
   - 将主界面歌手下方的双行歌词预览框（`#lyricTicker` / `.ticker.ly`）背景设为全透明，去除白色底框、边框与阴影，直接融入铭牌网格背景。
3. **新增「撕歌词票」（Tearable Lyric Ticket）与「陀螺仪全息光」（Gyroscope Holographic Foil）**：
   - **陀螺仪全息光**：在 `lanyard.js` 中接入 `DeviceOrientationEvent`（iOS 首次触碰铭牌自动在手势内请求陀螺仪权限），倾斜手机时实时驱动卡面彩虹全息衍射角、高光掠影与轻微物理摆动。
   - **撕歌词票**：3D 铭牌正面歌词框升级为带齿孔与裁切虚线的「歌词票根」，在铭牌下半部歌词票区向下拉动（或点击卡片按钮切换至「✂ 撕歌词票」模式）即可沿齿孔虚线横滑/下拉撕开歌词票，伴随仿真撕纸音效、分段震动反馈与带齿孔边缘的高清歌词票 PNG 导出。

---

# v160 · 全屏歌词跳播对比度修复、设置身份铭牌与主舞台解耦 & 甩牌渲染微调

1. **评估并加固 v159 甩牌切歌 6 项性能优化**：
   - `paintFaces()` 返回布尔值，当卡面签名（`facesSig`）未变时，休眠状态下 `setProgress()` 与 `update()` 直接跳过 `render()`，避免冗余全屏绘制。
   - `getStaticLayer()` 在拖拽（`sim.grab`）或甩牌冲刺窗口（`flingBoostUntil`）期间复用已有静态离屏层，不在高速甩牌帧中重建离屏 Canvas。
   - `apply()` 触发切歌/换封面时自动调用 `touch()` 唤醒 5 秒微风，保证新歌切入时挂绳自然摆动。
2. **修复 PWA 全屏歌词滑动跳播时字体发白看不清**：
   - 原先 `#lyricOverlay .lyrics.is-scrolling p.lyric:not(.on):not(.is-active)`（米白 `rgba(241, 237, 226, 0.85)`）与 `p.lyric.is-seek-target`（浅黄 `#f3d378`）选择器权重高于铭牌浅色皮肤，导致手指滑动歌词跳播时整屏文字变成浅米白/浅黄色，在浅色网格背景上几乎隐形。
   - 现已在 `html[data-pass-skin="true"]` 下以更高优先级覆盖：滑动中未高亮行采用 `84%` 深色墨字（`opacity: 0.92`），瞄准跳播行（`.is-seek-target`）采用高饱和主题色 `var(--crew-brand)` 加白光描边衬底，清晰醒目。
3. **设置页身份铭牌（`#postcardScrim`）与主舞台 3D 铭牌彻底解耦**：
   - 独立维护 `postcardCrewChar`（持久化于 `vplayer:identityTheme`），在设置页打开「站长/船员身份铭牌」或点击弹窗内的 9 色按钮时，仅更新弹窗内部的独立身份铭牌与配色，绝不改动主舞台铭牌配色（`activeCrewChar`）与全站皮肤。
   - 移除 `#postcardScrim` 内 `mountLanyard` 的 `onFlingNext` / `onFlingPrev` / `onPullToggle` 绑定，并在 `lanyard.js` 中仅当传入对应回调时才显示「松手切下一首」提示胶囊，使设置页铭牌可自由拖拽把玩与翻转，绝不会误触切歌或暂停播放。

---

# v159 · 甩牌切歌卡顿优化

针对「3D 铭牌甩牌切下一首时掉帧、卡顿」。改动集中在 `lanyard.js`、`dial.js`、`main.js` 三处，不改变任何视觉设计与手势行为，唯一可见差异是：停止操作约 5 秒后，挂绳的轻微摇摆会渐渐静止（见第 1 条）。

## 改了什么

| # | 文件 | 问题 | 改动 |
|---|---|---|---|
| 1 | `lanyard.js` | `breeze` 默认 0.45，`resting` 要求 `breeze === 0`，动画循环永远不休眠，页面可见时每帧全量物理 + 重绘 | 无操作 5 秒后微风在 1.5 秒内淡出，卡片静止后循环停止；拖动、点按、切歌、翻面都会重新唤醒。另设兜底，超时无论能量如何都停 |
| 2 | `lanyard.js` | 每帧重画技术网格（30+ 条路径）、水印、竖排状态文字 | 画到离屏层，仅在尺寸 / 主题色 / 文案变化时重画，每帧一次 `drawImage` |
| 3 | `lanyard.js` | 每帧对整张卡片做 `shadowBlur = 34` | 阴影预渲染成精灵图复用（卡片远近变化 ±15% 内直接缩放）；无法创建离屏画布时回退到原写法 |
| 4 | `lanyard.js` | 每次 `update()`（歌词行、播放状态、音质变化）都重画正反两张 420×590 卡面 | 只立刻重画当前朝向的一面，另一面翻过来时再画；内容签名不变则完全跳过（进度环按 2.5% 量化，与 `setProgress` 一致） |
| 5 | `lanyard.js` | 掉帧时 `dt` 变大 → 物理子步增加 → 下一帧更慢 | 子步数上限 20（60Hz 正常情况下为 16，不受影响） |
| 6 | `lanyard.js` | 每帧重复解析颜色字符串 | `rgbaFromHex` / `darkenHex` 做小容量记忆化 |
| 7 | `dial.js` | 铭牌模式下表盘是 `display:none`，但播放时仍每帧改写 48 个 SVG 属性 | 检测到舞台为 lanyard 模式即停止；切回表盘时 `dial.wake()` |
| 8 | `main.js` | `engine.next()` 在 pointerup 里同步触发所有订阅者重绘（标题 DOM 重建 + 强制布局、队列/搜索/收藏/榜单列表、上下文） | 上述订阅改为 `deferred()`，合并到两帧之后；**`engine.next()` 与音频启动保持同步**（iOS 手势要求不受影响）。`paintReadout` 仅在标题文字变化时重建标题节点；去掉切歌 toast（卡片飞出本身就是反馈） |
| 9 | `vane.css` | 铭牌画布每帧重绘可能牵连外部布局 / 绘制 | `.stage-lanyard__host { contain: layout paint; }` |

版本号 `v158 → v159`（`index.html`、`sw.js`、`main.js`，`check-dom-contract` 已通过）。

## 验证

用一个记录调用的假 2D 画布，在 Node + jsdom 里把原版和新版 `lanyard.js` 各跑 60 帧：

| 每帧 | v158 | v159 |
|---|---|---|
| `stroke` | 32 | 6 |
| `beginPath` | 35 | 9 |
| `fillText` | 3 | 1 |
| `shadowBlur` 设置 | 1 | 0 |

静置 20 秒：v158 仍在每帧调度（1200 帧全部执行）；v159 约 10 秒后循环停止（610 帧）。
相同内容的重复 `update()`：卡面重绘 0 次；新歌词：由 2 张卡面降为 1 张。

测试：`engine.lockscreen` 64/64、`engine.real-audio` 4/4、`permissions` 34/34、`charts` 17/17、`eviction` 9/9、`lyric-cache` 12/12、`boot` 8/9（失败的那一项在 v158 原版同样失败，原因是 jsdom 对 `HTMLMediaElement.paused` 的限制，与本次改动无关）。

## 未验证的部分

以上是调用次数与逻辑层面的验证，**没有在真机上量过帧率**。阴影精灵与真实 `shadowBlur` 的观感可能有细微差别（精灵随卡片透视缩放，原来的模糊半径固定为设备像素）。建议在 iPhone 上对比一次；如果觉得阴影不够柔，调整 `lanyard.js` 中的 `SHADOW_BLUR`。

---

# 榜单加载修复

针对「榜单有时刷得出来有时候不行，弱网/无网时一直显示这个榜单是空的」。

两个 commit：`9b8d327`（服务端契约）、`30892a5`（客户端重试与恢复）。

## 为什么会这样

三件事叠在一起，第三件把前两件的影响从「一次请求失败」放大成「半小时不可用」。

**一、服务端把失败伪装成了成功。** `functions/api/[[path]].js` 的榜单分支只把非 2xx 当作失败。响应体解析不出来、网易云在 200 里塞 `code: -460`（Workers 出口 IP 每天都会撞上）、补详情的第二次请求失败——三种情况全部落到 `tracks = []`，然后照样返回 `ok: true`。

**二、客户端把「空」当成了事实。** 拿到 `tracks: []` 就显示「这个榜单是空的」。这是一句关于榜单的断言，而真实情况是关于请求的：我们不知道。

**三、这个错误结论被缓存了三层。** 空响应带着 `max-age=1800` 返回，进了 Cloudflare 边缘缓存和浏览器 HTTP 缓存；`chartCache` 这个 `Map` 又在会话内永久记住它。接下来的三十分钟里，重试、刷新、切 tab 全都拿回同一个缓存的假答案——请求根本没离开浏览器。这就是「时好时坏」的来源。

补详情那条路值得单独说：大榜单（热歌榜、飙升榜、新歌榜）只返回 `trackIds`，必须靠第二次 `song/detail` 请求补齐。原来那里是 `if (detail.ok)` 且没有 `else`。所以**最常点的几个榜恰好是最容易变空的**。

## 改了什么

### `functions/api/[[path]].js`

| 位置 | 改动 |
|---|---|
| 新增 `upstreamOk()` | 检查网易云放在 200 里的 `code`。缺失算通过（部分接口成功时不带该字段），只拦明确说「不」的。 |
| 榜单列表分支 | 解析失败 / `code != 200` / 列表为空 → 502 带原因，不再返回 `charts: []` |
| 榜单详情分支 | 解析失败 / `code != 200` / 缺 `playlist` → 502 |
| 补详情分支 | `if (detail.ok)` 补上失败路径：非 2xx、解析失败、`code != 200`、补完仍为空 → 全部 502 |
| 响应头 | `tracks.length ? 'public, max-age=1800' : 'no-store'` |

最后一条是把「坏三十分钟」变回「坏一次请求」的关键。

### `public/src/api.js`

新增 `callWithRetry()`：3 次尝试，600ms → 1.2s 退避，每次尝试独立 8s 超时与独立 `AbortController`。

超时这一项在地铁里比重试更重要：连接将死时 fetch 不会 reject，它会挂住，几十秒到几分钟。一个永不结束的转圈比一条错误更糟，因为错误是可以动作的。超时算作可重试失败；调用方自己的 `signal` 优先级最高。

`apiError()` 让抛出的错误带上 `status`。「502 值得再问一次，400 永远不会」这个区分，字符串消息保不住。

`charts()` / `chart(id)` 现在接受 `{ signal, onRetry }`。

### `public/src/main.js`

- **只缓存非空结果。** 原来先写 `chartCache` 再判空；而缓存命中会跳过 fetch，所以一次抖动就把这个榜单钉死一整个会话。
- **`chartSeq` 防陈旧响应。** 慢网下连点两个榜，先点的后到，会把 A 的曲目渲染到 B 的名字下面。
- **`chartAbort` 取消上一个请求**，而不是让它和新请求赛跑。
- **`setChartNote()` 用 `textContent` 写状态行**，重试按钮因此能活过状态切换，不会被下一次 `innerHTML` 赋值删掉。
- **`chartFailureNote()` 不再对不空的东西说空。** 离线就说离线——这告诉读者应用没坏、隧道坏了，而且这是唯一一种「等一下」真的正确的情况。
- **`bindChartRecovery()` 监听 `online`。** 之前全仓库没有任何 `online` 监听（`grep` 可验），所以信号盲区里的一次失败会一直留在屏幕上；离开面板再回来也没用，`chartsLoaded` 和缓存都声称活已经干完了。`showView('charts')` 现在也会重试未完成的失败。

### `public/index.html` / `public/styles/vane.css`

`#chartEmpty` 拆成 `#chartEmptyTitle`、`#chartEmptyNote` 和一个真实的 `#chartRetryBtn`。做成静态节点是因为运行时用模板字符串拼出来的按钮对 `scripts/check-dom-contract.mjs` 和 `test/boot.test.mjs` 都是隐形的——而这两个正是它哪天消失时唯一会出声的东西。

`.empty .btn { justify-self: center }`：空状态是单列居中网格，`justify-items` 默认 `stretch`，不加这条按钮会撑满整个面板，看起来不像按钮。

## 验证

```
$ npx eslint . --max-warnings=0        # 无输出，无警告
$ node scripts/check-dom-contract.mjs  # DOM contract holds (225 ids, 20 sprite glyphs, 4 sources)
$ node scripts/check-schema.mjs        # idempotent, and correct on legacy data
$ node scripts/check-sync-start.mjs    # synchronous-start invariant holds
$ npm test                             # 16/16 + 5/5 + 10/10 passed
```

`test/charts.test.mjs` 新增，断言的不是happy path 而是「失败长得像失败」。对着修复前的服务端代码跑，10 个用例里 7 个失败：

```
3/10 passed
  ✗ a truncated chart list is an error, not zero charts
  ✗ a NetEase refusal on the chart list is an error
  ✗ a failed detail call is an error, not an empty chart
  ✗ a truncated detail body is an error, not an empty chart
  ✗ a refusal on the detail call is an error
  ✗ a body with no playlist at all is an error        200 !== 502
  ✗ a genuinely empty chart is reported as empty, and never cached
        + 'public, max-age=1800'
        - 'no-store'
```

已加入 `npm test`，否则它永远不会跑。

## 部署后要做的一件事

边缘缓存里可能还存着修复前那些「`ok: true` + 空数组 + `max-age=1800`」的响应。部署完清一次 Cloudflare 缓存，或者等三十分钟，否则会以为没修好。

## 一个没动的已知问题

`npm install` 在这个仓库跑不通：`package.json` 里 `lucide-static@^0.5.0` 这个版本在 npm 上不存在（该包 0.1.x 之后直接跳到 0.4xx.x）。这让 `npm run check` 里的 `scripts/build-icons.mjs` 在任何干净环境下都装不上依赖。跑上面那些检查时我是把 eslint / globals / jsdom 装在旁边目录再 symlink 进来的，没有改 `package.json` —— 这是另一个问题，改法（降到 `^0.1.0` 还是升到 `^0.400.0`）取决于 `build-icons.mjs` 用了哪些图标名，留给你定。
