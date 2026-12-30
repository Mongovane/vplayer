# VPlayer (`v194`)

一个基于 Cloudflare Pages + Workers + D1 + R2 的沉浸式风向标（Vane）& 3D 物理挂绳铭牌 PWA 音乐播放器，从 [CPlayer](https://github.com/ChKSz/CPlayer) 重构演进而来。

**线上地址**: [vane4.cc.cd](https://vane4.cc.cd) / [vplayer4.pages.dev](https://vplayer4.pages.dev)

## 功能概览

### 播放与高可用多源容灾
- **三源搜索与 6 节点 `LX_POOL` 智能容灾**：支持网易云音乐、QQ 音乐、酷狗音乐三源搜索、封面补全与跨源同名歌曲智能匹配（强制歌名一致性校对防止错配）；后端内置 6 个实测可用解析节点（`meting-qijieya`、`meting-injahow`、`gd-api`、`meting-pentsuo`、`qq-vkey`、`kugou-direct`），免 `MUSIC_API_KEY` 亦可开箱即用，且外链播放免预挂 `crossOrigin` 告别浏览器 CORS 报错。
- **EWMA 健康评分、软失败滞回与自定义音源管理**：L1 内存 + L2 D1（`source_health` / `custom_sources`）持久化记录节点延迟、成功率与指数熔断冷却；区分 VIP 软空返（连续 3 次才熔断）与 WAF/5xx 硬故障（即时熔断）；支持主源熔断 0ms 绕行、站长一键全域验真与全链路三平台测活（`/api/lxtest?deep=1`）、动态优选最快节点（`/api/sources/probe`）及自定义节点热启停。
- **音质分层与白话界面**：提供 `智能自动 / 流畅 128K / 高清 320K / 无损 FLAC / 高解析 24bit / 至臻母带` 六档音质（保留 `轻风 ~ 飓风` 航海风级副标题），支持高音质不可用时平滑降级、服务端与播放器双重 30 秒试听片段拦截（自动跨源切换完整版而不误跳下一首）。
- **风眼全屏沉浸歌词与悬浮播控（VANE Eye）**：
  - **右下探入式风眼背景表盘**：放大至视口 1.7 倍的风向标表盘从右下角探入背景，刻度、流金进度弧与指针随音乐实时旋转。
  - **小字居中 + 当前行平滑放大 + 行内逐字流金上浮**：未唱到行柔和半透明居中排布（零重排闪烁）；当前行（`.lyric.is-active`）放大并叠加字符级（`.ch`）流金染色、微幅上浮与暖金光晕，长间奏自动显示三点呼吸指示。
  - **歌词悬浮播控与任意状态跳播**：底部自带迷你悬浮播控胶囊（`上一首 / 播放暂停 / 下一首 / 收藏 / 分享`）；手动滑动歌词浮现 `▶ 跳播 1:23` 胶囊，点击任意歌词行均在手势内同步定位并立即发声（`engine.seekAndPlay()`）。
- **多平台官方热榜（支持平台筛选）与搜索分页加载**：
  - 支持 `全部 / 网易云 / QQ 音乐 / 酷狗` 平台快捷切换，以及搜索结果底部「加载更多结果」分批加载；列表每行配备紧凑 `···` 快捷菜单（`设为下一首播 / 加入队列末尾 / 复制分享链接 / 下载到本机 / 存到共享曲库`）。
  - **网易云音乐**：`飙升榜` (`19723756`)、`热歌榜` (`3778678`)、`新歌榜` (`3779629`)、`原创榜` (`2884035`)。
  - **QQ 音乐**：`QQ 热歌榜` (`qq:26`)、`QQ 飙升榜` (`qq:62`)、`QQ 新歌榜` (`qq:27`)、`QQ 流行指数` (`qq:4`)。
  - **酷狗音乐**：`酷狗 TOP500` (`kg:8888`)、`酷狗 飙升榜` (`kg:6666`)、`酷狗 热歌榜` (`kg:52144`)（英文榜曲自动补全翻译歌词）。

### 3D 物理挂绳铭牌与双态舞台 (`lanyard.js`)
- **双舞台切换（3D 铭牌 / 经典表盘）**：主舞台可在实时物理垂摆的 3D Crew Pass 铭牌与经典天文风向标表盘之间一键切换，持久化保存模式与配色。
- **9 款主题配色与 4 种卡面材质**：支持 `crimson / cobalt / lavender / terracotta / amethyst / indigo / moonstone / slate / amber` 9 款主题色，及 `高定原卡` / `全息闪卡` / `流光银卡` / `暗夜黑金` 4 种材质光影与 WebGL 光学反射着色器。
- **挂绳交互手势**：左右甩动切歌、短下拉暂停/播放、继续深拉触发撕票动效生成歌词纪念票根（支持 `3D 全息铭牌 / 撕歌词票 / 2D 海图签` 导出分享）、轻点翻面查看实时词谱、双击收藏。

### `v194` 主页还原光滑银色金属扣 & 原神厚切水晶砖导光边
- **主页金属扣恢复光滑银色并联动挂绳细边（`main.js`、`lanyard.js`）**：主页切回 `metal: 'silver'`，挂绳两侧细织边改为随 `settings.metal` 自动切换（银扣配铂银细边、站长金扣配香槟金细边、石墨扣配钛灰细边），保持光滑镜面质感且无正面发黑。
- **借鉴米哈游亚克力砖/流麻工艺升级透明外框（`lanyard.js`）**：将外层亚克力砖略微加厚（`SLEEVE_MARGIN = 0.072`、`SLEEVE_THICKNESS = THICKNESS + 0.044`、`SLEEVE_BEVEL = 0.017`），新增随 9 款主题色联动的切面内导光辉光（模拟 `IOR ≈ 1.49` 全反射棱线）、双层凹槽台阶与仅限外边框夹层内的微星屑点缀；卡面内芯继续 100% 镂空零遮挡，确保文字与封面清晰锐利。

### `v193` 铭牌高清字体、丝光金边挂绳与光滑香槟金扣件
- **外层透明亚克力保护壳中心完全镂空（`lanyard.js`、`main.js`）**：用 `destination-out` 清除玻璃罩在卡片文字/封面区域内的所有叠加像素，仅保留外围透明倒角边框、内凹台阶阴影、冲孔折光边与柔和底部悬空投影；并将 `FACE_WIDTH` 从 `560` 提升至 `720`，恢复 `frontGlossMat` 亮度与主页 `size: 0.76`，彻底解决外层亚克力导致卡面字体模糊/泛雾的问题。
- **纯素面丝光罗纹挂绳 + 香槟金细边线（`lanyard.js`）**：移除在小宽度下易糊成噪点的斜向人字纹与微缩字标，改为平滑罗纹法线 + 圆柱丝光渐变 + 呼应金属扣件的香槟金织边细线，任何分辨率下均干净利落。
- **还原设置铭牌同款光滑香槟金金属扣（`lanyard.js`）**：移除 `v192` 添加的拉丝法线与夹体横筋，恢复与设置页站长铭牌一致的光滑镜面香槟金（`#d8a24a`、`metalness: 1.0`、`roughness: 0.16`），保留平滑暖白柔光环境光消除正面发黑。

### `v192` 3D 挂绳织带质感、香槟拉丝金金属扣与透明亚克力保护壳
- **提花人字纹立体挂绳（`lanyard.js`）**：织带贴图升级为 `256×1024`（人字斜纹提花底纹 + 双排包边缝线与针孔暗影 + 追踪字距提花 `VANE AUDIO` 品牌字标 + 菱形分隔符），几何由 2 列平面改为 5 列微拱立体截面（`STRAP_COLS = 5`），搭配 `256×256` 人字纹法线与主题色染色丝光（`sheen`），既饱满有厚度又杜绝泛粉雾。
- **主页金属扣改用香槟拉丝金并修复正面反黑（`lanyard.js`、`main.js`）**：主页默认切换为 `metal: 'gold'`（与站长铭牌金色一致），重做摄影棚环境光（补充正面软箱与地平线反差带），新增横向拉丝金属法线贴图与贴合夹体的压纹金边槽带，彻底消除旧版金属夹正面反射暗背景变黑的问题。
- **卡片外层透明亚克力保护壳与静置悬空投影（`lanyard.js`）**：为 3D 铭牌新增略大一圈的镂空倒角透明亚克力外框（`sleeveRimMesh`）、高透零雾化前/后玻璃罩（`MeshBasicMaterial` + 内嵌凹边阴影 + 冲孔折光边 + 锐利斜向高光带，避免雾化卡面与黑金背面）以及随姿态跟随的柔和底部悬空投影（`shadowMesh`），卡片完全静止时也呈现清晰的 3D 封装层次；2D 回退渲染同步补齐外框描边。

### `v191` 桌面 `VA / NE` 正向居中与轻量纯交互流墨
- **修正 `VA / NE` 上下倒序与坐标居中（`fluid-ink.js`、`main.js`）**：修正 WebGL UV 坐标系下 `stackedGlyphLayout()` 的垂直中心反转与行序（确保 **`VA` 在上、`NE` 在下、正向居中在 3D 铭牌/表盘正后方**），并补偿 `letterSpacing` 尾距偏移；`computeInkGlyphBox()` 直接锚定卡片真实矩形并在任意宽屏分辨率下左右对称避让右侧面板。
- **取消持续音律流墨（`engine.js`、`fluid-ink.js`、`main.js`）**：移除 `captureStream` FFT 持续驱动与音频上下文占用，恢复纯净低功耗的指针交互流墨，静止 5.4s 后彻底停帧归零。

### `v190` 桌面杂志排版 `VA / NE` 与真 FFT 音律流墨
- **桌面杂志双行 `VA / NE` 排版（`fluid-ink.js`、`main.js`，`v191` 精准居中）**：新增 `stackedGlyphLayout()` 与对称式 `computeInkGlyphBox()`，直接锚定 3D 挂牌/表盘真实几何中心（补偿 `letterSpacing` 尾距偏移），并在任意宽屏分辨率下保持左右对称且绝不碰触右侧面板；窄屏 PWA 保持居中单行 `VANE`。
- **零劫持真 FFT 音律流墨（`engine.js`、`fluid-ink.js`）**：新增基于 `captureStream()` 的只读 `audioEnergy()` 频谱采集（**不调用** `createMediaElementSource` 或 `crossOrigin='anonymous'`，绝不影响外链 CORS 或 iOS 锁屏音频）；桌面端播放同源曲目（云端 R2 / 本机离线）时实时提取低/中/高频与频谱质心驱动墨浪脉冲、字形呼吸与主题色温微移，外链/Safari 无感回退至歌词呼吸律动。暂停、切后台或打开弹层时立即停帧并挂起分析上下文。

### `v189` 批量导入与全局排查修复
- **批量导入智能解析 + 实时进度条 + 严格歌手匹配（`main.js`、`index.html`、`vane.css`）**：自动剥离 `3:56` / `12:58` / `1:02:30` 时间戳并识别 `歌手 歌名` 与 `歌名 - 歌手`；弹窗内接入 `.ingest-progress__bar` 实时百分比进度条与结果明细（区分「已入队列」「重复跳过」「未找到或歌手不符」，有跳过/未匹配时留在弹窗显示）；去重改用归一化 `歌名::歌手`；有歌手时严格校验歌手重叠并默认开启「换源补搜」，绝不静默塞入陌生歌手翻唱；修复导入中清空点「停止导入」无法停止的问题。
- **全局排查修复（`api.js`、`main.js`）**：`api.search()` 改为单次超时请求（`qq` `22s` / 其余 `12s`），消除 `8s×3` 重复重试卡顿；`el.fileInput` 导入 `.json` 后重置 `value` 并关闭导入弹层；`Escape` 键按层级关闭 `#verScrim` / `#ingestScrim` / `#batchImportScrim`；清空队列改为 `engine.stop()` 防止异步起播落入空队列；歌单 `onFresh` 校验 `playlistId` 防覆盖当前新队列；`loadPlaylistBtn` 请求期间禁用防双击。

### `v188` 交互升级
- **独立歌单导入弹层（`#batchImportScrim`）**：设置页只保留清爽入口，点开进入独立弹窗，支持「批量粘贴 / 逐首添加」双模式、一键「粘贴剪贴板」（零键盘读取，权限拒绝时自动聚焦兜底）、自动清洗编号/分享文案、实时识别预览列表（支持单首剔除与一键清空）、`TXT / JSON / 酷狗脚本` 及固定在键盘上方的导入底栏。
- **平滑设置页滚动**：移除无条件 `300ms` 居中抢滚 `scrollIntoView({ block: 'center' })`，仅在输入框确实被键盘遮挡时做 `block: 'nearest'` 最小位移；`syncViewport()` 改走 `rAF` 节流，补齐 `-webkit-overflow-scrolling: touch`、`overscroll-behavior: contain` 与 `22px` 顶部渐隐，避免键盘弹起/收起时整页抖动。
- **PWA 搜索框与历史记录打磨**：粘贴与搜索自动清理网易云/QQ 等分享文案与链接；搜索历史忽略大小写去重、跳过纯歌曲 ID、支持单条 `×` 删除；退格删空搜索词时自动清空旧结果并立即恢复历史记录；触摸端 `#searchInput` 固定 `16px` 避免 iOS 聚焦放大。

### `v187` 修复与优化
- **iOS 音频与锁屏稳定性（`engine.js`、`main.js`）**：后台收到 OS 级暂停（微信语音 / 来电 / Siri / 摘耳机）时不再强行循环无声 WAV 抢占耳机 `AVAudioSession`，`keepAlive` 期间收到二次 OS 暂停立即退出并切换 `navigator.audioSession.type = 'auto'`，氛围声 `ambCtx` 暂停后自动 `suspend()`；锁屏自动切歌引入 `autoAdvancedForToken` 去重与 `advancing` 保护窗口，防止 `timeupdate` 与迟到 `ended` 竞态跳歌。
- **iOS PWA 交互修复（`main.js`、`index.html`、`vane.css`）**：`isTextInput()` 补齐 `TEXTAREA` / `isContentEditable`，`html.kb-open #settingsScrim.ov` 改用 `--vv-h` 且触摸端输入框升至 `16px` + 聚焦自动居中滚动，避免 iOS 键盘遮挡；歌单粘贴导入新增「清空」按钮并统一按钮文案；切换搜索/榜单平台时通过 `resetSearchScroll()` 打断 iOS 惯性滚动并稳定回到第 1 行。
- **背景流墨与 UI 打磨（`fluid-ink.js`、`main.js`、`vane.css`、`index.html`）**：完整清理 `destroy()` 事件监听、定时器、GPU 纹理/帧缓冲/程序并调用 `WEBGL_lose_context`；`loop()` 将暂停判断前移到 `requestAnimationFrame` 之前并补齐 `isNarrow()` 判断；暗色表盘模式抬高墨色亮度，关闭流墨自动回退轻量光标柔光；桌面端隐藏 `.gr` 抓手、屏蔽 `<input type="search">` 原生清除 `×`、歌票配色条增加右缘渐变提示、全屏歌词互换关闭（左上）与歌票（右上）按钮并使用 `#i-ticket` 图标、抬高 HUD 底部安全区间距、挂牌手势提示移出裁切容器避免遮挡、外观流墨项收进折叠列表。
- **搜索与无 Key 容错（`functions/api/[[path]].js`、`main.js`）**：排除 `小夜曲`/`serenade` 错配与 `混搭版`/`温柔女声`/`合作版`/`慢速版`/`粤语版`/`提米FM` 类非原唱，QQ 镜像回退交叉补搜并按 `bare(id)` 去重；无 `MUSIC_API_KEY` 时双路失败不再透传原始 `401` 报错误导为通行证过期；退出登录新增 `engine.stop()` 与 `authEpoch` 校验消除退出后 `401` 竞态。

### 背景流体字 (`fluid-ink.js`, `v186`)
- **静止格子、移动起墨、凝字散字**：自写 WebGL2 稳定流体层位于格纹 wash 与界面之间，透明 alpha 输出保 26px 格线；指针移动时墨被吸入 `VANE` 字形遮罩凝成流体字，扫过字面可抹散重聚，停下约 5.4 秒消散清场并停循环，完整回到格子背景。墨色随 9 款主题派生，桌面字心对齐舞台区，触摸仅拖卡注墨，设置可关，`prefers-reduced-motion` 与不支持浮点纹理的设备自动纯格子降级。

### 成员系统、收藏同步与 R2 云端曲库
- **安全邀请码与防撞名恢复（`_members.js`）**：支持生成 `1 次 / 5 次 / 不限次` 邀请码、可选重入暗号（SHA-256 `pin_hash`）与个人找回码（`REC-XXXX-XXXX`，含历史单次码成员重登自动补全找回码）、防撞名隔离与 Owner 后台站长认领。
- **增量收藏同步与云端曲库**：收藏变更作为幂等增量（`add` / `remove` / `removeNames`）自动同步至 D1；R2 共享曲库支持 Range 断点续传、入库去重、成员待审配额队列及一键从云端恢复到收藏。
- **精简折叠设置面板与权限收敛**：成员身份卡、找回码/暗号设置、音源矩阵默认折叠收纳，非站长成员自动隐藏「站长管理控制台」折叠项，零信息过载。

### 离线存储与 iOS PWA 零闪烁冷启体验 (`v175`)
- **首帧前同步预绘（`public/src/boot-ios.js` 前置 `<head>`）**：在样式表与 `<body>` 绘制前同步注入用户保存的主题色（`--crew-*`）、舞台模式（`data-stage-mode` / `data-pass-skin`）、`theme-color`、`--app-h` 与未登录门禁预态（`data-pre-gate="1"`），彻底避免先闪白/暗黑底、先闪默认绯红色、先闪播放器再跳出登录页的视觉跳变。
- **原子水合显示（`is-hydrating` + `is-booting`）**：在 `main.js` 内将 `hydrateSessionSync()` 前置到 `setMainStageMode()` 之前，先恢复上次曲目与队列并等待首帧 3D 铭牌就绪，再整帧显影并解锁过渡，消除冷重开时的 `no signal` / `Nothing on the air` / 图标闪烁；同时修复 `ResizeObserver` 在尺寸与 DPR 未变时重复 `renderer.setSize()` 造成的 WebGL 闪屏，并将登录/认领改为原地会话切换（`completeAuthSession()`）不刷新整页。
- **极简亲友入场与桌面免重登体验（`v177`）**：
  - **两框入场门禁**：`#loginGate` 默认仅呈现「邀请码」与「怎么称呼你」两项常用输入 +「立即进入」大按钮；重入口令与 `REC-` 找回说明折叠进 `#gateMoreFold`（校验需口令时自动展开），微信/QQ 内置浏览器自动给出精简外跳提示。
  - **动态 PWA 凭证接力（`/api/manifest` + `boot-ios.js`）**：登录后 `<link rel="manifest" id="appManifest">` 切换至 `/api/manifest?token=...`（`Cache-Control: private, no-store`），并在 iOS「添加到主屏幕」引导开启期间同步接力参数，桌面图标冷启首帧前写入 `vane.memberToken` 并立即清洗 URL。
  - **主舞台徽章与报错白话化**：主界面芯片与 3D 铭牌状态统一将内部源标识转译为「高清 · 在线专线 / 共享曲库 / 已离线」等直观文案，网络波动报错精简为「这首歌当前线路有点堵（点这里换线试试）」；节点池明细、延迟与 `全链路验真` 仅对站长及单人模式开放。
- **Service Worker 零阻塞热更新（`public/sw.js` `vplayer-runtime-v194`）与透明状态栏透底**：对已缓存导航 HTML（规范化为 `'/'` 且清除 `.redirected` 标志，适配 Cloudflare Pages Pretty URLs 对 `/index.html` 的 308 跳转，防止浏览器拦截 `ERR_FAILED`）与当前构建版本静态模块（CSS/JS）采用缓存优先 + 后台校验（SWR），大幅缩短从后台关闭再重开的加载时间；移除 `controllerchange` 启动期自动整页 `location.reload()` 劫持，改为设置页版本徽章就绪提示或下次冷启动自动生效；iOS Standalone PWA 统一采用 `black-translucent` 状态栏配合安全区轻量可读渐变，让格纹与光晕背景直透顶部时间、信号与电量区域（`v185`）。封面缓存（`vplayer-covers-v4`）仅在响应为有效位图时落盘，列表（`list.js`）采用 `opacity` 渐显加载并在云端同步时自动回填缺失封面。
- **三端统一原唱优先、反假原版/纯音乐误判与稳定歌曲宝兜底（`v184` / `v183`）**：`supplementOriginalSearch()` 覆盖网易云、QQ、酷狗三大搜索页，对单曲名与歌手检索自动比对跨平台共识原唱并重罚 `DJxxx` / `正式版` / `（原版）` / `+` 串烧；`assertFullPrimaryTrack()` 与跨源匹配硬拦截 `编曲：xx / 纯音乐，请欣赏` 伪歌词及 `<65%` 预期时长的残缺流，并阻止无时长 `gdSearch` 复活被拒克隆；`resolveViaLx()` 设置 `8.5s` 节点波次耗时上限与 `rotate >= 1` 直连 **歌曲宝（`gequbao.com`）** 兜底，搭配 `api.js` `30s` 备用超时及 `gqb:` 歌词解析与 `V183` 逐字 YRC 歌词同步，保障无论榜单或搜索皆可稳定直达原唱人声。
- **高帧率 3D 铭牌甩牌与质感入场页（`v182`）**：采用静态卡面缓存（`getPassBaseCanvas()`）、`O(1)` 挂绳曲线采样、620ms 甩牌保护窗与防抖 `scheduleSaveSession()` 保证移动端 PWA 甩牌 60/120fps 跟手顺滑；进站页采用磨砂声场玻璃与风向标唱片同心徽章（无塑料挂牌部件），设置折叠行与全屏歌词白边同步打磨优化。
- **IndexedDB 离线存储**：支持 `512M / 2G / 8G / 不限` 配额、LRU 淘汰与完整性校验，默认关闭自动全量缓存（`auto_offline_v3`）。

## 零回归研发与迭代规范（Non-Regression Engineering Specification）

为确保后续任何修改**不破坏已有核心功能**，每次迭代完成后必须运行自动化门禁检查（全部 0 错误通过）：

### 1. 六道自动化门禁 (`npm run check`)

```bash
npm run check
```

无外部依赖的离线/CI 环境下也可直接执行核心 Node 检查与全套契约/单测：

```bash
for f in public/src/*.js public/sw.js functions/api/*.js scripts/*.mjs test/*.mjs; do node --check "$f" || exit 1; done
node scripts/check-store-contract.mjs
node scripts/check-schema.mjs
node scripts/check-sync-start.mjs
node test/permissions.test.mjs
node test/charts.test.mjs
node test/eviction.test.mjs
node test/lyric-cache.test.mjs
```

| 序号 | 检查脚本 | 防御的回归问题 |
| :--- | :--- | :--- |
| **1** | `eslint . --max-warnings=0` | 拦截 `no-undef` 跨作用域引用错误、未定义变量与死代码 |
| **2** | `node scripts/build-icons.mjs` | 校验并同步 `public/index.html` 内置的 29 个 SVG 精灵图标字形（`#i-*`） |
| **3** | `node scripts/check-dom-contract.mjs` | 校验前端源码引用的全部 373 个 DOM ID 与选择器在 `index.html` 中 100% 存在且唯一、所有 `<details>` 默认闭合，且 **`index.html`、`boot-ios.js`、`sw.js`、`main.js` 四端版本号严格对齐且不含 `.unregister()`** |
| **4** | `node scripts/check-store-contract.mjs` | 校验 `store.js` 的 35 个状态键与客户端读写订阅完全闭合 |
| **5** | `node scripts/check-schema.mjs` | 在真实 `node:sqlite` 引擎上双遍执行 `schema.sql`，验证建表/迁移语句 100% 幂等 |
| **6** | `node scripts/check-sync-start.mjs` + `npm test` | 静态校验 `engine.js` 的 iOS 锁屏同步起播不变量，并运行 7 大测试套件共 **158 项单元测试**（无 `jsdom` 环境可运行其中的 81 项纯 Node/API 测试） |

### 2. 核心模块修改红线（严禁回退的既有契约）

1. **音频引擎与 iOS 锁屏红线 (`public/src/engine.js`)**
   - **同步起播窗口不可破**：`playIndex()` 在命中预热缓存（`warmGet`）或云端直连时，必须在第一个 `await` 之前同步执行 `audio.src = ...` 与 `audio.play()`；MediaSession 的 `play`、`pause`、`previoustrack`、`nexttrack` 处理器严禁声明为 `async`。
   - **锁屏与中途断流严禁误切歌**：播放超过 2 秒（`isMidSong`）或处于后台锁屏时遇到流截断优先原地重连定位，**严禁调用 `skipBroken()` 跳到下一首**。
   - **峰值时长与防重入锁**：维护 `peakDuration` 与 `expectedTrackDuration()`，并通过 `fromAutoAdvance` 和 `lastAutoAdvanceAt` 防止 `timeupdate` 与 `ended` 双重切歌。
2. **PWA 零闪烁冷启红线 (`public/index.html`、`public/src/boot-ios.js`、`public/sw.js`、`public/src/main.js`、`public/src/lanyard.js`)**
   - `<script src="/src/boot-ios.js?v=v...">` 必须保留在 `<head>` 中并先于 `/styles/vane.css` 加载（受 CSP `script-src 'self'` 约束，勿改回内联脚本）。
   - `main.js` 的 `boot()` 必须先调用 `hydrateSessionSync()` 再调用 `setMainStageMode()`，确保 3D 铭牌或表盘首帧即渲染恢复曲目。
   - `sw.js` 升级版本时必须同步对齐 `index.html`（`data-app-version` 与资源 `?v=`）、`boot-ios.js`（`VER`）、`sw.js`（`CACHE` / `BUILD_TAG`）与 `main.js`（`APP_BUILD_VER` / `/sw.js?v=`），且禁止在 `controllerchange` 中无条件触发启动期 `location.reload()`。
3. **安全与鉴权红线 (`functions/api/[[path]].js`、`functions/api/_members.js`、`public/src/api.js`)**
   - `/api/stream` 与 `/api/image` 必须通过 `isPrivateHost`（含 CGNAT、十/十六进制 IP、`::ffff:` IPv6 与重定向目标检查）及 MIME 白名单校验。
   - `OWNER_SECRET` 使用恒定时间比较；邀请码兑换使用原子 `UPDATE ... AND (max_uses = 0 OR used < max_uses)`；`api.js` 所有 `401` 分支均需传回 `Boolean(memberToken())` 以准确区分掉线与未登录状态。
4. **测试先行与回归单测只增不减**
   - 每次修复问题或新增特性，必须在 `test/` 中补充对应回归用例。

## 架构

```
public/
├── index.html            # Shell + 29 个 SVG 图标精灵 + 铭牌门禁 + 风眼全屏歌词与五栏导航
├── _headers              # CSP（script-src 'self'）与安全响应头
├── styles/vane.css       # Vane 设计系统 + 9 色 Pass Skin + 防闪烁启动状态规则
├── sw.js                 # Service Worker（SWR 导航与版本化资源 0ms 复用 + 封面缓存 LRU）
├── manifest.webmanifest  # PWA 配置（viewport-fit=cover）
├── src/
│   ├── boot-ios.js       # <head> 前置首帧预绘（视口 / 主题色 / 舞台模式 / preGate / 水合保护）
│   ├── store.js          # 状态管理（35 个状态键 + 按 key 订阅 + 持久化偏好 + 历史栈）
│   ├── api.js            # API 客户端 + 多平台榜单 + IndexedDB 歌词缓存 + LRC 解析 + 401 统一拦截
│   ├── engine.js         # 音频引擎（iOS 锁屏保活 / 同步起播 / 断流续播 / 防误切歌）
│   ├── dial.js           # 表盘（拖拽 seek / 行波风羽 / 封面色调提取）
│   ├── lanyard.js        # 3D 物理挂绳铭牌（WebGL 材质着色器 / 手势甩切撕票 / 零闪烁 resize 守卫）
│   ├── glass-icons.js    # 底部液态玻璃导航底座增强组件
│   ├── dock.js           # 桌面辅助底座与菜单控制器
│   ├── list.js           # 虚拟滚动列表（队列 / 搜索 / 收藏 / 云端 / 榜单共用）
│   ├── lyrics.js         # 风眼全屏歌词（1.7x 背景表盘 / 居中放大 / 逐字流金上浮 / 跳播起播）
│   ├── main.js           # 主装配（同步会话水合 / 原地鉴权切换 / 播放模型 / 手势 / 设置控制台）
│   └── offline.js        # IndexedDB 离线（增量落盘 / 续传 / LRU / 标签读取 / 导入）
functions/api/
├── [[path]].js           # Pages Function：API 代理 + 多平台热榜 + 6 节点高可用池 + 试听防错配 + SSRF 防护
├── _library.js           # R2 + D1 服务端音乐库（同源相对音频路由 / Range 播放 / 审核队列 / LRU 淘汰）
├── _members.js           # 成员与邀请码鉴权（恒定时间校验 / 并发安全兑换 / REC- 找回与暗号保护）
└── _lyrics.js            # D1 服务端歌词持久缓存
scripts/
├── build-icons.mjs       # Lucide SVG 图标精灵构建与引用检查
├── check-dom-contract.mjs# DOM ID / 选择器 / <details> / 四端版本号一致性检查
├── check-store-contract.mjs # Store 状态键读写契约检查
├── check-schema.mjs      # schema.sql 幂等性与脏数据迁移双遍检查
└── check-sync-start.mjs  # iOS 锁屏同步手势起播静态不变量检查
test/
├── engine.lockscreen.test.mjs # 64 项音频引擎与 iOS 锁屏回归测试（需 jsdom）
├── permissions.test.mjs  # 43 项权限、6 节点池、HA 选路、安全与 v171–v179 回归测试
├── charts.test.mjs       # 17 项网易云/QQ/酷狗多平台榜单与跨源解析测试
├── lyric-cache.test.mjs  # 12 项服务端歌词缓存测试
├── eviction.test.mjs     # 9 项离线缓存淘汰与歌名归一化测试
├── boot.test.mjs         # 9 项 DOM 缺失容错与组件渲染测试（需 jsdom）
└── engine.real-audio.test.mjs # 4 项真实音频解码行为测试（需 jsdom）
```

### 播放模型

- **你自己的列表（收藏、本机音乐、载入的歌单）**：点一首就是「播这个列表」，走 `playFrom()`，整体成为播放上下文，按「下一首」顺着它走。
- **浏览用的列表（搜索结果、榜单）**：点一首只是「听听这首」，走 `playFromBrowse()`：队列为空时整体成为上下文，队列非空时插播到当前曲目之后并保留原队列；点击顶部 `播放全部 / 加入队列` 可整批替换或追加。

### iOS 锁屏与防误切歌机制

1. **同步手势起播窗口**：`playIndex()` 在命中预热缓存时必须在第一个 `await` 前完成 `audio.src` 绑定与 `audio.play()`。
2. **双向邻居 `blob:` 预热与动态让路**：最多驻留 3 个邻居 `blob:`，流缓冲余量低于 5 秒时立即中断后台预热保障主播放不断流。
3. **锁屏暂停静音保活（`iosKeepAlive`）**：锁屏暂停时切换为等长超低采样率静音 WAV 循环并钉住锁屏进度（最长保活 5 分钟），恢复前景后无缝退出。
4. **五重锁屏防误切歌保护**：`fromAutoAdvance` 防双重切歌锁、峰值时长 `peakDuration` 锁定、截断流断点续播、`error` 同步重连禁跳保护、`blob:` 免 TTL 误销毁。

## 数据库 (`schema.sql`)

只有一份幂等 SQL 文件 `schema.sql`，既能建新库也能升级旧库，可任意次数重复执行：

```bash
npm run db          # 远端 D1
npm run db:local    # 本地 miniflare
```

## 部署

```bash
# 1. 安装依赖并执行全量门禁检查
npm install
npm run check

# 2. 初始化或更新 D1 数据库（可选）
npm run db

# 3. 部署至 Cloudflare Pages
npx wrangler pages deploy public --project-name=vplayer
```

## 许可

代码: MIT  
图标: Lucide (ISC)
