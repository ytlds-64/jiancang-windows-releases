# 见藏 Windows 0.40.1 源码

此归档包含 Windows x64 WebView2 版的 Tauri 2 桌面端、共用界面和 Node.js 素材服务、Edge / Chrome 采集插件 1.4.6、构建与安装打包脚本和自动化测试。

- 桌面端和共用模块位于 `outputs/JianCangWindows/`。
- Tauri 构建说明见 [`outputs/JianCangWindows/tauri/README.md`](outputs/JianCangWindows/tauri/README.md)。版本号取自 `tauri/src-tauri/tauri.conf.json`。同级 `package.json` 记录 Electron 构建版本。
- 浏览器插件源码位于 `outputs/JianCangWindows/browser-extension/`，可在 Edge 或 Chrome 的扩展管理页加载此目录。
- 解压时保留目录结构。构建脚本从 `work/build/` 读取 FFmpeg 依赖定义和更新签名工具。归档带有通过清单核验的离线 OCR 与 PDF 预览依赖，以及随附许可证。首次构建需要获取 Node.js Windows x64 运行时、依赖和构建工具。发布签名需要由维护者另行提供项目 Ed25519 私钥。

## 0.40.1 新增

- 从左侧「回收站」下方或见藏主菜单直接打开「智能整理」。智能查找仍可按颜色、文字等条件筛选。
- 「推荐集合」优先匹配同库标签，没有命中再参考名称和备注。同分的集合跳过。「补全标签」按集合内标签的使用频率给出建议。
- 支持搜索、按集合筛选和跨页勾选。先预览再确认，单次可处理同一可写本地库或格式 6 同步库的最多 500 项。写入时校验素材和目标集合，支持整批撤销。

## 0.40.0 新增

- 格式 6 同步库在「同步状态 → 同步健康检查」中选择「检查并自动修复」。按内容校验并重连改名原件，不改写云盘。仅云端文件单独提示。单文件超过 1 GiB 会跳过，本次预算用尽时可再次检查。
- 进入「智能查找 → 智能整理」，查看匹配依据和常用标签频次。选择要加入的集合或勾选需要补全的标签，确认后生效。
- 减少快速滚动时的重复渲染，合并侧栏拖动更新，统一明暗主题与减少动态效果设置。

## 应用内更新

左上角「见藏 → 检查更新」选择「下载并安装」。完成校验后在后台安装，安装成功后自动重开见藏。手动双击安装包仍显示向导。

## 桌面界面

在「视图」菜单内切换「同帖素材成组」。单击组封面数量角标展开，再点一次收起。开关和角标都支持从封面展开、向封面合并的动画。开启系统减少动态效果时直接切换。右键可更换封面、收起或取出。多选后可手动成组，分组设置仅保存在本机。

在两台设备上分别为同一格式 6 同步库开启跨端接续。Windows 入口为「见藏 → 跨端接续」，选择设备记录继续浏览或播放。只读库可以接收，分享本机进度需开启双向同步。在同一份跨端选片清单里可恢复上次勾选。

按 Ctrl+L 进入「存储管理 → 管理离线项目」，为集合、选片清单或灵感板选择「保留离线」。出发前点「重新检查」，确认全部原件都已核对。云盘保留能力取决于服务提供方。智能整理根据已有文字、标签和本机分析缓存辅助分类，合并标签需要确认。

右侧素材详情的参数名称与集合、标签和备注共用字号。数值采用半粗体，侧栏较窄时切换为每行一项。

导入窗口增加文件名、状态、筛选项和按钮的字号，优化长文件名和队列报错信息的换行。

二级窗口共用 `ui/dialogs.css` 的主题、输入框、操作栏和短窗口规则。AI 整理提供缩略图与文件列表切换，提交前显示发送范围。智能查找按颜色和图中文字分组，分别显示已分析和已识别的图片数量。

正式版沿用原有的应用标识、用户设置和更新通道。视图菜单提供排序、筛选与布局选项，双击素材后可用 T 键开关胶片条。界面代码位于 `outputs/JianCangWindows/ui/`，其中 a2.js 和 a2.css 提供侧栏、预览和详情布局。侧栏开合动画遵循系统的减少动态效果设置。

## Windows x64 构建

安装 Rust MSVC 工具链、Visual Studio C++ Build Tools、Node.js 24、Python 3 和 Git，下载 Node.js 官方 `node-v24.22.3-win-x64.zip`。安装版还需要 NSIS。

```powershell
Set-Location .\outputs\JianCangWindows\tauri
.\Build-Windows.ps1 -Production -NodeArchive C:\Downloads\node-v24.22.3-win-x64.zip -MakeNsis 'C:\Program Files (x86)\NSIS\makensis.exe'
```

从 `outputs/JianCangWindows/` 使用 Node.js 24 运行回归测试。

```powershell
node --test tests/*.test.cjs tauri/backend/*.test.cjs
```
