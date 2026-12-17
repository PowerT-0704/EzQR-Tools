<div align="center">

<img src="docs/images/ezqr-brand.png" width="108" alt="易码 EzQR-Tools 品牌图标" />

# 易码 EzQR-Tools

**二维码解析与生成，简单一点。**

一款面向 Windows 的本地优先二维码工作台。拖入图片即可解析并重构，输入文字即可生成二维码。支持白底 PNG、透明 PNG 和 SVG，生成、解析、图层转换和保存均可离线完成，无需注册或配置 API Key。

![平台](https://img.shields.io/badge/platform-Windows%2010%2F11-5b7cff?style=flat-square)
![Electron](https://img.shields.io/badge/Electron-44-2f6f8f?style=flat-square)
![Plasma UI](https://img.shields.io/badge/UI-Plasma%20Liquid%20Glass-7c66d9?style=flat-square)
![License](https://img.shields.io/badge/license-MIT-2b9b73?style=flat-square)
[![Release](https://img.shields.io/github/v/release/PowerT-0704/EzQR-Tools?style=flat-square)](https://github.com/PowerT-0704/EzQR-Tools/releases/latest)
[![发布附件累计下载次数](https://img.shields.io/github/downloads/PowerT-0704/EzQR-Tools/total?style=flat-square&color=526edb)](https://github.com/PowerT-0704/EzQR-Tools/releases)
[![GitHub](https://img.shields.io/badge/GitHub-PowerT--0704-24292f?style=flat-square&logo=github)](https://github.com/PowerT-0704/EzQR-Tools)

<sub>CDUT 学生项目 · 非官方工具 · Windows x64 · <a href="https://w3f7.cn/ezqr/">项目官网</a></sub>

</div>

> **[下载 v7.5.0 正式版](https://github.com/PowerT-0704/EzQR-Tools/releases/tag/v7.5.0)** · Windows 10/11 x64 · [发布说明](docs/releases/v7.5.0.md) · [全部版本](https://github.com/PowerT-0704/EzQR-Tools/releases)

<p align="center">
  <img src="docs/images/v7.5-local-square.png" width="960" alt="易码 v7.5.0 在本机读取示例网址，预览标准方形码并提示实扫确认" />
</p>

<p align="center"><sub>v7.5.0 的方形码预览。图中使用示例网址，微信同页跳转需另行实扫确认。</sub></p>

## 项目介绍

易码 EzQR-Tools 希望把常见的二维码处理放在一个清晰的桌面工作台里：读取已有二维码中的内容、将识别结果重新生成为高清图片，或把文字、链接和文档中的文本做成二维码。它适合日常资料整理、二维码内容核对，以及需要在断网环境中完成的本地处理。

项目使用 Electron、React 和 TypeScript 构建。普通二维码默认在本机编码与解码，草料在线接口需要手动选择。欢迎通过 Issues 反馈可复现的问题。

## v7.5.0 新功能

### 微信小程序码能处理到哪一步？

1. 在「二维码解析」导入完整的放射状小程序码。易码在本机识别图案、解码和纠错。校验通过后可以复制完整原文，查看掩码、码字和纠错数量。原文可能是一串微信内部标识，无法据此确认小程序名称、页面路径或业务参数。
2. 在「图片重构」用本地引擎选择白底 PNG、透明 PNG 或 SVG，再导入原图。易码按检测到的形状重绘码点、线段和定位环，保留中心插图和右下角小程序标识。SVG 的码点和线条为矢量，插图和标识以内嵌 PNG 保存。透明输出保留插图内部的白色细节。
3. 一张图里有普通二维码和小程序码时，默认重构首个可用目标，之后可在结果中选择其他目标分别重构。定位不完整或图案校验失败时，请换用清晰原图，或增大输出尺寸后重试。普通二维码的纠错与边框参数不改变小程序码图案。
4. 选择「生成方形码」后，易码优先使用本机已确认的关联。没有关联时，易码按已校验的原文生成标准二维码，并回读核对。**如果原文只是内部标识，方码仅包含文本，微信扫码无法直接打开小程序。** 此时可选择「导入已有方码」，读取获授权的同页官方方码中的 HTTP(S) 地址，或手动提供微信 URL Link、已配置小程序跳转的网页链接。易码不会访问这些链接。
5. 用手机微信分别扫原图和新方码。仅在小程序、页面和业务参数一致时勾选确认并记住。下次识别到同一原文即可自动生成。链接可能过期，可随时忘记或重新关联。若无可靠跳转地址，优先选择「重构圆形码」。一份 2048 px 圆形白底样本已实扫确认同页，原文直转的方码未通过。详见[解码与实扫记录](docs/releases/mini-payload.md)。

详见 [v7.5.0 发布说明](docs/releases/v7.5.0.md) 和 [验收记录](docs/releases/v7.5.0-validation.md)。

### 两套外观与保存行为

- 在「软件设置 → 外观与背景」选择「经典液态玻璃」或参考微连设计的「玻璃拟态」。经典风格仍为默认，保留三种色调和原有材质调节。玻璃拟态可选浅色、深色或跟随系统。切换外观保留当前输入与预览。
- 重构的三种格式遇到同名文件都默认编号。需要覆盖时可在本次任务中勾选替换，遇到同名文件还会弹窗确认，默认选项仍是「另存并编号」。
- 文档导入按原顺序提取段落、换行和制表符。历史写入失败会单独提示，已保存的文件可继续使用。损坏的历史文件会先隔离备份，并尽量恢复仍可读取的记录。

## ✨ 为什么是 EzQR

| | 能做什么 |
| --- | --- |
| 🔍 二维码解析 | 始终本地读取图片，普通二维码按位置展示原文并逐条复制，小程序码可查看已校验的原文、掩码及纠错信息。独立解析不重构、不保存图片、不写历史 |
| 🖼️ 图片重构 | 在本机读取图片并按所选格式重新生成，原图与结果可随时切换预览 |
| ⌨️ 本地生成 | 从文字、链接或多行内容生成白底 PNG、透明 PNG 或 SVG，支持尺寸、纠错与边框设置 |
| ◩ 透明与矢量 | PNG 去白底、透明 PNG 转 SVG，或白底一步转 SVG。保留原图黑块的位置、轮廓和留白 |
| 🗂️ 本地文档 | 支持 TXT、Markdown、JSON、Word、ODT、RTF 等常见文本格式 |
| 🕘 操作记录 | 生成与重构记录统一保存在历史弹窗，支持回填和打开文件 |
| 🪟 轻盈外观 | 经典液态玻璃提供晨雾蓝、樱花粉、薄荷青三种氛围。玻璃拟态支持浅色、深色和跟随系统 |
| 🎛️ 材质调节 | 模糊、折射、色散、高光、磨砂和动效参数实时生效 |
| 🔄 更新提示 | 启动时静默检查 GitHub Release，在软件设置中提示可用新版本 |
| 🔒 本地优先 | 默认本地解析与生成，无需 API Key；在线功能由主进程处理 |

## 🖥️ 界面一览

以下截图来自此前发布的版本，用于展示工作区布局和操作流程。v7.5.0 的外观选项和小程序码操作见[本版说明](docs/releases/v7.5.0.md)。

<p align="center">
  <img src="docs/images/ezqr-workflow.png" width="720" alt="二维码重构完成后的预览工作台" />
</p>

<p align="center"><sub>图片重构工作区：解析、保存位置和二维码预览保持在同一视觉层级。</sub></p>

| 设置 | 历史记录 |
| --- | --- |
| ![设置界面](docs/images/ezqr-settings.png) | ![历史记录](docs/images/ezqr-history.png) |

<p align="center">
  <img src="docs/images/ezqr-local-settings.png" width="720" alt="本地处理引擎、二维码尺寸、纠错级别和边框设置" />
</p>

<p align="center"><sub>处理引擎控制文本生成和图片重构。独立解析和图层转换始终在本机运行。</sub></p>

<p align="center">
  <img src="docs/images/ezqr-update.png" width="720" alt="软件设置中的 GitHub 更新检查" />
</p>

<p align="center"><sub>软件设置会自动检查 GitHub Releases，并显示当前版本与可用更新。</sub></p>

## 🚀 下载与安装

**[最新正式版](https://github.com/PowerT-0704/EzQR-Tools/releases/latest)** · Windows 10/11 x64

| 文件 | 下载 |
| --- | --- |
| Windows x64 安装器 | [EzQR-Tools-7.5.0-x64-Setup.exe](https://github.com/PowerT-0704/EzQR-Tools/releases/download/v7.5.0/EzQR-Tools-7.5.0-x64-Setup.exe) |
| SHA-256 校验文件 | [SHA256SUMS-7.5.0.txt](https://github.com/PowerT-0704/EzQR-Tools/releases/download/v7.5.0/SHA256SUMS-7.5.0.txt) |

测试范围与已知限制见 [v7.5.0 验收记录](docs/releases/v7.5.0-validation.md)。安装器未进行代码签名，Windows 可能显示 SmartScreen 提示。

### 安装与第一次使用

1. 下载上面的安装器和校验文件，按下方步骤核对 SHA-256。
2. 运行安装器，选择安装目录和需要的快捷方式。
3. 打开“软件设置 → 接口与保存”，确认“处理引擎”为“本地处理（离线）”。新安装默认选择本地，无需填写接口密钥。
4. 在“二维码解析”可查看全部结果并逐条复制。在“图片重构”或“文本生成”开始前选择所需输出格式。重构会自动保存，文本生成后可点击下载。
5. 已有 PNG 时，可在“透明与矢量”导入并选择去白底、转 SVG 或一步转换。确认预览后点击“另存转换结果”。
6. “历史记录”可查看生码与重构的处理内容和保存路径。断网时以上流程仍可使用。

### 校验下载文件

将两个文件放在同一文件夹，在该文件夹打开 PowerShell 并运行以下命令。

```powershell
$expectedHash = ((Get-Content -LiteralPath './SHA256SUMS-7.5.0.txt' -Raw -ErrorAction Stop).Trim() -split '\s+')[0]
$actualHash = (Get-FileHash -LiteralPath './EzQR-Tools-7.5.0-x64-Setup.exe' -Algorithm SHA256 -ErrorAction Stop).Hash
$actualHash -eq $expectedHash  # 应输出 True
```

若不匹配，请重新下载并核对。SHA-256 用于验证文件与发布附件一致，不代替代码签名。

### 从旧版本升级

- 先在“软件设置 → 数据与关于”打开当前数据目录，退出程序后备份其中的 `config` 文件夹；使用自定义目录的用户应备份实际位置。
- 运行新安装器并选择原安装目录。升级后请核对已有配置、历史和保存设置。
- 旧配置中的有效引擎选择会保留：此前选了“草料在线”的用户，升级后需要手动切回“本地处理（离线）”才能完整离线使用。
- 卸载或迁移前同样应备份实际数据目录。安装、升级及卸载的验证范围见[验收记录](docs/releases/v7.5.0-validation.md)。

## 从源码运行

请准备 Node.js 24 或更高版本。关闭已运行的易码，在项目根目录打开新的 PowerShell 窗口。下方脚本为应用数据和 Electron 用户数据创建独立的临时目录，避免测试影响日常设置和历史。环境变量仅在当前会话及其子进程中生效，无需修改 `.env` 或用户配置。

```powershell
$devRoot = Join-Path ([System.IO.Path]::GetTempPath()) ('EzQR-Dev-' + [guid]::NewGuid().ToString('N'))
$env:QRTOOL_DATA_ROOT = Join-Path $devRoot 'data'
$env:QRTOOL_USER_DATA_DIR = Join-Path $devRoot 'electron'
New-Item -ItemType Directory -Path $env:QRTOOL_DATA_ROOT, $env:QRTOOL_USER_DATA_DIR -Force | Out-Null
Write-Output $devRoot
if (-not (Test-Path -LiteralPath '.\node_modules\.bin\electron-vite.cmd')) {
    npm ci
    if ($LASTEXITCODE -ne 0) { throw '依赖安装失败，请检查 npm 输出后重试。' }
}
npm run dev
```

**重构文件仍默认写在原图旁边**，建议使用测试图片的副本。测试期间请勿将数据目录迁移到日常使用的路径。测试结束后退出应用并关闭该 PowerShell 窗口。

如果当前 npm 策略阻止 Electron 安装脚本，可在项目目录补跑：

```powershell
npx install-electron --no
```

## 🧭 当前能力边界（v7.5.0）

- 文本生成默认使用本地编码器，无需联网或接口密钥；重构后的重新编码也默认在本机完成。
- 图片默认用随应用打包的 `zxing-wasm@3.1.6/reader` 本地解析，WASM 不从 CDN 下载。PNG、JPG/JPEG、BMP、GIF、WebP 由 Chromium 转换为白底 PNG，动画取首帧。
- 独立“二维码解析”固定本地，即使设置选择草料也不上传；仅显示结果，不受纠错、尺寸、边框、保存目录等生成参数影响。
- 「软件设置 → 接口与保存 → 处理引擎」控制文本生成和普通二维码重构。默认本地，保留有效旧选择。本地失败不会自动改用草料。在线文本生成会提交输入内容。
- 在线重构先在本机筛查白底 PNG 快照。**一旦识别到小程序码或疑似小程序码，整张图都留在本机处理，包括同图的普通码。** 未发现小程序码且无法确认普通码时，会先询问是否上传，默认取消。在线重构时草料收到的是经过筛查的同一张完整白底 PNG 快照，随后收到用于生成的普通码原文。快照也包含图片中其他可见信息。检测可能漏判，涉及私密内容请始终选择本地引擎。
- 在线快照最多 32 MiB。草料解析响应最多 4 MiB，生成的 PNG 最多 32 MiB，接收响应正文也计入超时。程序在保存前检查 PNG 完整性并尝试读取像素。更新检查超时与断网分别提示。
- 二维码源图最多 32 MiB、单边 8192 像素、总像素 16777216，规范化 PNG 最多 64 MiB；超限请裁剪或缩小，不静默缩放。这些限制不影响背景图片选择。
- 本地多码按位置排列。独立解析保留重复项，普通码可完整显示和复制原文。图片重构可改选其他目标，失败后可重试同一图片。指定目标后，若原图或目标内容变化，易码会停止重构并要求重新选图。
- 默认输出 1024×1024 白底 PNG、M 纠错、2 模块边框。支持 128–4096 像素、L/M/Q/H 和 0–16 模块边框。SVG 的尺寸设置决定其默认显示尺寸。边框为 0 时扫描器可能需要图片外的白色留白。
- 已移除旧的 900 字警告与 2000 字导入限制；950 个常见汉字使用 L 纠错可生成。容量取决于内容编码与纠错级别，不能无限增加；不足时会提示手动调整。
- 生成保留首尾空白和换行。文本导入仍限制 5 MiB 文件、5 万字符，防止意外导入过大文档。
- 启动不再自动检测草料生成接口；手动接口检测和 GitHub 静默更新检查仍会联网。
- 应用内更新检查只提示新版本并打开 GitHub Release，不自动下载或安装。
- [项目官网](https://w3f7.cn/ezqr/) 提供产品介绍、使用说明与下载入口；源码、问题反馈及安装器附件由 GitHub 托管。

## 使用说明与常见问题

### 图片与保存

支持 PNG、JPG/JPEG、BMP、GIF、WebP。动画图片只读取首帧，透明区域转为白底供解析，原图预览保持原样。「二维码解析」结果在退出应用后清除。「图片重构」默认保存首个可用目标，可在「重构目标」中另选同图目标继续重构。

重构默认保存在原图目录，也可在「软件设置 → 接口与保存 → 二维码保存模式」指定目录。白底 PNG、透明 PNG 和 SVG 分别使用 `原文件名_rebuild.png`、`原文件名_rebuild_transparent.png` 和 `原文件名_rebuild.svg`。遇到同名文件时默认添加 `_1`、`_2` 等编号。文本生成和独立转换通过保存对话框另存。文本更改或生成失败后，上次结果仍可单独确认下载。

### 如何得到透明 PNG 或 SVG？

- **从文字或二维码重构**：先在设置中选择“本地处理（离线）”，再选择透明 PNG 或 SVG 输出。透明 PNG 保留实心黑块，其余像素全透明。SVG 以二维码模块生成可缩放的路径。
- **处理已有图片**：在“透明与矢量”导入纯黑白 PNG 或纯黑块透明 PNG。白底图可先去白再转 SVG，也可直接转 SVG。透明图可直接描摹。独立转换保留原图的画布、黑块和留白，结果另存后生效。
- **输入限制**：灰边、彩色和半透明像素不适合直接描摹，可先用图片重构生成清晰二维码。扫描透明二维码时使用浅色底面并保留留白。

### 纠错、尺寸和文本容量有什么关系？

- 纠错从 L、M、Q 到 H 逐渐增强，但可容纳的文本会减少。要放入更多内容，应在可接受的识别容错范围内手动降低纠错，而不是提高纠错。
- 增大输出像素可以让密集二维码更清晰，不能提高单个标准二维码的文本容量；增加边框也不会扩容。
- 已验证 950 个常见汉字使用 L 纠错可以生成；这不代表所有 950 字混合内容或默认 M 纠错都能成功。中文、emoji、ASCII 和数字占用的编码容量不同。
- 约 2000 个常见汉字无法直接装入本版本的单个标准二维码。若内容过长，需要缩短或拆分；也可自行准备网页链接，再让本工具生成链接二维码。本工具不提供网页托管或短链接服务。

### 导入文档需要安装 Word 吗？

TXT、Markdown、JSON 等文本及 DOCX/DOCM、ODT、RTF 在本机提取文字；旧 `.doc` 格式通过本机 Word 读取，需要安装 Word，失败时建议另存为 DOCX 或 TXT。导入只提取文本，不保留文档排版，换行统一为 LF；文件最多 5 MiB，导入后的界面内容最多 5 万字符，实际二维码仍受编码容量限制。

v7.5.0 仅读取 DOCX、DOCM 和 ODT 包内的正文 XML，跳过图片等附件。单个文档包最多 10,000 个条目，正文 XML 解压后最多 16 MiB。重复正文、声明自定义实体或超限时会终止导入。可将需要的段落另存为 TXT 再导入。

### 解析或保存失败怎么办？

- 未识别到二维码：尝试保留完整定位图案和四周留白，裁剪无关区域，使用更清晰的图片。
- 图片损坏或超限：先确认能正常打开；超出尺寸/文件限制时自行裁剪或缩小，应用不会静默降低分辨率。
- 本地解析组件加载失败：点击“重试此图片”；持续失败可重新安装。本地模式不会从 CDN 下载组件，也不会自动上传图片。
- 编码容量不足：缩短内容，或手动选择较低纠错；不能靠增大像素解决容量超限。
- 保存失败：检查目录权限，在设置中选择可写的自定义目录后重试。若图片已经保存而历史记录写入失败，文件会保留，任务不会新增成功历史。

## 🛠️ 技术架构

```text
React + TypeScript Renderer
        │
        │ typed IPC
        ▼
Electron Preload
        │
        ▼
Electron Main
├── 本地图像工作线程 / 图片规范化后的码型检测、小程序码几何重构、编码与转换
├── QrCodeEngine / 本地 qrcode 编码器
├── LocalDecodeEngine / 本地 ZXing WASM 解析器
├── 草料适配器（显式选择的在线解析与生成）
├── 文件 / 图片 / 文本导入
├── 配置与历史存储
├── 输出路径策略
└── 窗口与系统能力
```

- **桌面框架**：Electron 44
- **界面**：React 19、TypeScript、Plasma UI 0.8
- **构建**：electron-vite、electron-builder
- **测试**：Vitest、Playwright Electron
- **渲染**：WebGL2 液态玻璃，WebGL2 不可用时自动回退 CSS 磨砂

## 🧑‍💻 本地开发

如需在开发时隔离应用数据，请参照[从源码运行](#从源码运行)设置临时目录。

常用命令：

```powershell
npm run typecheck   # 主进程与渲染进程类型检查
npm run lint        # ESLint
npm test            # 单元测试
npm run test:e2e    # Electron 端到端测试
npm run build       # 生产构建
npm run dist:win    # Windows x64 NSIS 安装器
```

常规本地构建可使用 `npm run dist:win`，在 `release` 目录生成安装器。

复现 v7.5.0 正式包时，在 Windows 上依次运行以下命令。第二步移除工作线程构建注释中的本机路径，最后一步检查打包后的版本、解码组件、许可证文件和主进程语法。此流程不会自动发布到 GitHub。

```powershell
npm run build
node scripts/prepare-package.mjs
npx --no-install electron-builder --win nsis --x64 --publish never
node scripts/verify-packaged.mjs
```

如需测试草料在线接口，可运行以下命令。它会上传仓库中的合成测试码并调用在线生成接口。

```powershell
npm run test:api -- "tests/fixtures/qr-sample.png"
```

品牌图标可从 `resources/logo-source.png` 重新生成：

```powershell
python scripts/generate_brand_assets.py
```

该脚本仅用于生成 PNG/ICO 资源，需要开发机安装 Pillow，不是应用运行依赖。

## 🔐 数据与安全

- 默认数据目录：程序目录下的 `config`；程序目录不可写时，会回退到 Electron 用户数据目录。请从“软件设置 → 数据与关于”查看并打开实际数据目录。
- 配置、历史和同页关联分别位于 `config/config.json`、`config/history.json`、`config/mini-links.json`。仅在明确确认后记住关联，以完整原文的 SHA-256 为键，保留最近 256 条。关联文件中的外部链接和确认日期可在本机读取，忘记关联不会删除历史或导出文件。
- 独立解析不写历史。小程序码重构或用原文生成方码时，历史只记录任务说明等信息，不写入解码原文。另行填写或导入的外部链接会写入本地生成历史，链接参数可能包含敏感信息。
- 历史文件损坏时，原文件会按 `history.corrupt-<随机标识>.json` 留在同一目录。迁移目录时，目标中原有的不同文件会备份至 `config/migration-backup-*`。备份仍可能含原有敏感内容，请勿公开上传。
- 接口密钥只由主进程读取，不会通过 IPC 返回给渲染界面。
- 渲染进程启用 sandbox 与 context isolation，禁用 Node integration。
- 不采集桌面，不截图，也不包含窗口后方桌面的实时折射。
- 可通过“软件设置 → 数据与关于”修改数据目录，应用会复制配置、历史和同页关联，重启后生效。目录引导由程序目录下的 `data_dir.txt` 保存，无需手动编辑。

## 🗺️ 未来规划

**Local-first** 的核心流程已随 v7.2 完成：二维码生成、解析和图片重构可以离线使用。后续继续完善体验与扩展能力。

| 版本 | 目标 |
| --- | --- |
| `v7.1`（已完成） | 本地二维码编码器、离线文本生成、重构后本地编码与可选在线生成 |
| `v7.2`（已完成） | 引入本地 ZXing/WASM 解码，图片解析与重构不再依赖草料接口 |
| `v7.3`（已完成） | 独立纯本地解析、多码全文展示与逐条复制、原图预览、加载动画及安全修补 |
| `v7.4`（已完成） | 生码与重构的透明 PNG 和 SVG 导出，独立 PNG 去白底与 SVG 转换 |
| [`v7.5.0`](docs/releases/v7.5.0.md)（已发布） | 微信小程序码原文解码、圆形重构、方形码自动生成与同页关联、混排目标选择、双外观、重名保护与历史恢复 |
| `v7.5.x` | 扩充样本，完成实机扫码比对和性能回归 |
| `v7.6` | 普通二维码样式与 Logo 嵌入 |
| `v7.7` | 批量图片与 CSV、JSON 任务队列，支持失败重试 |
| `v7.8` | PDF 导出、印刷 DPI 和拼版 |
| `v7.9` | 剪贴板、截图裁剪、搜索、标签与收藏 |
| `v8.0` | 可扩展引擎、更多码制、更新机制、签名与跨平台构建 |
| 远期研究 | 可选云同步和团队共享。继续验证微信内部标识与官方同页方码之间的映射条件 |

详细拆分、技术选型和验收标准见 **[docs/ROADMAP.md](docs/ROADMAP.md)**。

## 项目背景与 CDUT 说明

**CDUT 指成都理工大学（Chengdu University of Technology）。** 易码是由 CDUT 学生开发维护的开源实践项目，围绕桌面应用、交互设计与本地二维码处理开展学习和工程实践，希望把日常遇到的小需求做成可持续改进的工具。

这里的 CDUT 用于说明学生项目背景。易码属于个人开发项目，不是学校官方产品，也与学校及草料官方无隶属关系；项目的维护、版本发布和问题反馈以本 GitHub 仓库为准。

欢迎提交复现步骤、截图或改进建议。反馈时请先移除接口密钥及不希望公开的二维码内容；错误报告可通过 [GitHub Issues](https://github.com/PowerT-0704/EzQR-Tools/issues) 提交。

## ❤️ 致谢

- [Plasma UI](https://github.com/CruxGarden/plasma-ui)：WebGL 液态玻璃组件与渲染引擎。
- [Electron](https://www.electronjs.org/)、[React](https://react.dev/) 与 TypeScript 社区。
- [qrcode](https://github.com/soldair/node-qrcode) 提供纯 JavaScript 本地二维码编码。
- [zxing-wasm](https://github.com/Sec-ant/zxing-wasm) / ZXing-C++ 提供本地二维码解析。
- 草料开放接口提供可选在线解析与生成能力，许可见 [第三方说明](THIRD_PARTY_NOTICES.md)。
- 感谢所有参与测试、反馈问题和改进体验的同学。

## 📄 授权

本项目以 [MIT License](LICENSE) 发布。

问题反馈与功能建议请使用 [GitHub Issues](https://github.com/PowerT-0704/EzQR-Tools/issues)。

<div align="center">

<sub>易码 EzQR-Tools 是 CDUT 学生项目，与学校及草料官方无隶属关系。</sub>

</div>

