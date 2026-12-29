# CharacterWorks 网格控制 · Stream Deck 插件 / CharacterWorks Grid — Stream Deck Plugin

在 Stream Deck 按键上触发 CharacterWorks 网页网格控制器里的动作按钮。插件读取网页网格控制器背后的同一套本地接口，在属性检查器中以列表展示网格按钮，支持按网格切换、跨网格搜索、按键外观动态生成与自定义短标签。

Trigger CharacterWorks grid buttons from Stream Deck keys. The plugin reads the same local API behind the CharacterWorks web grid controller, shows grid buttons as a list in the property inspector, and supports grid switching, cross-grid search, dynamic key artwork, and custom short labels.

> 插件**不内置任何控制器地址**；不同环境的网格控制器页面地址不同，首次使用时请在属性检查器中填写当前环境的地址。
> The plugin **ships no hard-coded controller address**. Each environment uses its own grid controller URL, so enter your environment's address in the property inspector on first use.

## 界面预览 / Screenshots

![属性检查器 / Property inspector](docs/screenshots/property-inspector.png)

![按钮列表 / Button list](docs/screenshots/button-picker.png)

![跨网格搜索 / Cross-grid search](docs/screenshots/search.png)

![按键图像 / Key artwork](docs/screenshots/key-previews.png)

## 功能 / Features

- **实时读取 / Live read**：读取网格名称、尺寸、按钮文字、快捷键、颜色与位置。Reads grid names, sizes, button text, hotkeys, colors, and positions.
- **列表展示 / List view**：获取网格数据后以列表展示每个按钮（网格、行列位置、文字、颜色）。Shows every button as a list item with grid, position, text, and color.
- **搜索与切换 / Search & switch**：切换网格或搜索全部网格。Switch grids or search all grids.
- **一键绑定 / One-click bind**：点击网格按钮即绑定到当前按键。Click a cell to bind it to the current key.
- **按键外观 / Key artwork**：按颜色、文字和可选短标签生成 144 px SVG 按键图。Generates a 144 px SVG key face from color, text, and optional label.
- **字号与换行 / Font size & wrapping**：按键文字可自动适配或手动指定字号；短标签支持多行换行。Key text auto-fits or uses a manual font size; the short label supports multi-line wrapping.
- **插件内更新 / In-app update**：属性检查器提供“检查更新”，可自动下载安装包并打开完成原地更新。Check for updates in the inspector; it downloads and opens the installer automatically.
- **可靠触发 / Reliable trigger**：发送与网页控制器一致的 `activate_grid_cell` 命令。Sends the same `activate_grid_cell` command as the web controller.
- **明确反馈 / Clear feedback**：成功显示 OK，失败显示警告。Shows OK on success and an alert on failure.
- **变化追踪 / Change tracking**：刷新后更新绑定按键；失效按钮会被标记。Refresh updates bound keys and marks missing cells.

## 环境要求 / Requirements

| 项目 / Item | 要求 / Requirement |
| --- | --- |
| Stream Deck 桌面端 / Desktop app | **7.1 或更高 / 7.1+** |
| 操作系统 / OS | Windows 10/11 或 macOS 12+（本次在 Windows 验证 / verified on Windows） |
| 控制器 / Controller | CharacterWorks 网格控制器通过 HTTP 访问 / HTTP-reachable CharacterWorks grid controller |
| 网络 / Network | 运行 Stream Deck 的电脑需能访问控制器主机 / the Stream Deck PC must reach the controller host |

终端用户无需单独安装 Node.js；Stream Deck 会为其 Node 插件提供运行时（首次可能需要联网下载）。
End users do not need to install Node.js; Stream Deck provides the Node runtime (the first run may download it).

## 安装 / Installation

### 官方安装包 / Installer

1. 确保已安装并启动 Stream Deck 7.1+。Ensure Stream Deck 7.1+ is installed and running.
2. 双击 `com.sdcwplugs.cwgrid.streamDeckPlugin`。Double-click `com.sdcwplugs.cwgrid.streamDeckPlugin`.
3. 若动作未出现，完全退出并重启 Stream Deck。If the action is missing, fully quit and reopen Stream Deck.

### 手动复制 / Manual copy

关闭 Stream Deck 后，把 `com.sdcwplugs.cwgrid.sdPlugin` 复制到对应目录：
With Stream Deck closed, copy `com.sdcwplugs.cwgrid.sdPlugin` into:

- Windows：`%APPDATA%\Elgato\StreamDeck\Plugins\`
- macOS：`~/Library/Application Support/com.elgato.StreamDeck/Plugins/`

### 更新插件 / Updating the plugin

更新时**无需卸载旧版本**。插件 UUID 保持不变，只需安装更高版本号的安装包，Stream Deck 会原地覆盖并保留已有绑定与设置。

To update, you do **not** need to uninstall the old version. The plugin UUID stays the same; install the newer package and Stream Deck updates in place, keeping existing bindings and settings.

1. 完全退出 Stream Deck。Quit Stream Deck completely.
2. 双击新的 `com.sdcwplugs.cwgrid.streamDeckPlugin`（或覆盖 `com.sdcwplugs.cwgrid.sdPlugin` 文件夹）。Double-click the new `.streamDeckPlugin` (or overwrite the `.sdPlugin` folder).
3. 重新打开 Stream Deck。Reopen Stream Deck.

### 离线机器的 Node 运行时 / Offline machine Node runtime

若机器无法联网，Stream Deck 无法自动下载 Node 运行时，插件后端会无法启动（表现为“插件未响应/超时”且无日志）。请从能联网且已运行过 Node 插件的机器复制整个 `%APPDATA%\Elgato\StreamDeck\NodeJS\` 目录到本机。
If the machine cannot reach the internet, Stream Deck cannot download its Node runtime, so the backend will not start (the inspector shows “not responding / timeout” and no logs). Copy the whole `%APPDATA%\Elgato\StreamDeck\NodeJS\` directory from an online machine that has run a Node plugin.

## 使用 / Usage

1. 把分类 **CharacterWorks 网格控制** 下的 **触发网格按钮** 拖到按键上。Drag **Trigger Grid Button** (under **CharacterWorks 网格控制**) onto a key.
2. 选中按键，在“控制器地址”中输入当前环境的地址，例如 `http://<主机>:5201`，或直接粘贴完整的 `http://<主机>:5201/grid.html`，点击“保存”。Select the key, enter the current environment's address (e.g. `http://<host>:5201`, or paste the full `http://<host>:5201/grid.html`), then click **保存 / Save**.
3. 点击 **选择网格按钮 / Choose Grid Button**，切换网格、点选按钮，或用搜索框查找。Open **Choose Grid Button**, switch grids, click a cell, or search.
4. 可选填写 **按键短标签 / Key short label**（支持换行），并在 **按键字号 / Key font size** 中选择自动或手动字号。Optionally set a multi-line short label and choose an automatic or manual key font size.
5. 按下按键触发。Press the key to trigger.

### 关于多动作单元格 / About multi-action cells

一个网格单元格可能依次执行多个动作。插件绑定的是**单元格**，按下按键会触发该单元格内的全部动作。按键上的“共 N 项”只是折叠提示。
A grid cell may run multiple actions in sequence. The plugin binds the **cell**; pressing the key triggers all actions in that cell. The “N 项 / N items” badge is only a display hint.

### 按键显示 / Key display

按键显示的是按钮配置（文字与颜色），不是 CharacterWorks 的播放状态。失效按钮显示红色“按钮不存在 / 请重新选择”。
The key shows the button configuration (text and color), not the playback state. A missing button shows red “按钮不存在 / 请重新选择” (button not found / please reselect).

## CharacterWorks 接口 / API

所有请求都是向控制器根地址 `/` 发送 JSON `POST`（UTF-8）。插件不会向配置的主机之外发起 HTTP 请求，也没有遥测。
All requests are JSON `POST` to the controller root `/` (UTF-8). The plugin makes no HTTP requests outside the configured host and has no telemetry.

```json
{ "action": "list_grid_names" }
```

```json
{ "action": "list_grid_cells", "grid": "网格 1" }
```

```json
{ "action": "activate_grid_cell", "grid": "网格 1", "cell": [0, 0] }
```

- `list_grid_names` 返回网格名列表。Returns the grid name list.
- `list_grid_cells` 返回尺寸 `size: [列数, 行数]` 与 `cells`；位置 `[x, y]` 中 `x` 为列、`y` 为行。Returns `size: [columns, rows]` and `cells`; `[x, y]` = `[column, row]`.
- `activate_grid_cell` 成功时可能带 `warnings`；`cell_empty` 表示单元格不存在或为空，插件按失败处理并标记失效。`activate_grid_cell` may return `warnings`; `cell_empty` means the cell is missing/empty, which the plugin treats as a failure and marks missing.

## 开发 / Development

要求 Node.js 24+、pnpm 11+。Requires Node.js 24+ and pnpm 11+.

```powershell
pnpm install
pnpm build              # 打包后端到 .sdPlugin/bin/plugin.js / bundle backend
pnpm check              # TypeScript 类型检查 / type check
pnpm test               # 单元测试 / unit tests
pnpm test:integration   # 编译产物端到端协议测试 / compiled-plugin protocol test
pnpm test:ui            # 浏览器驱动属性检查器测试（需 Edge）/ browser-driven inspector test (needs Edge)
pnpm validate           # 官方 CLI 校验 / official CLI validation
pnpm bundle             # 生成 .streamDeckPlugin / create .streamDeckPlugin
pnpm release            # build + check + test + integration + validate + bundle
```

只读检查真实控制器连通性（需要传地址，不会触发按钮）：
Read-only connectivity check (pass the address; no buttons are triggered):

```powershell
node scripts/live-check.ts http://<host>:5201
```

### 目录结构 / Directory structure

```text
.
├─ com.sdcwplugs.cwgrid.sdPlugin/   可加载插件目录 / loadable plugin folder
│  ├─ manifest.json
│  ├─ bin/plugin.js
│  ├─ ui/trigger.html, pi.css, pi.js
│  └─ imgs/
├─ src/
│  ├─ plugin.ts
│  ├─ actions/grid-trigger.ts
│  └─ lib/{host,cw-client,grid-service,action-settings,key-image}.ts
├─ tests/
├─ scripts/{make_icons.py,live-check.ts}
└─ README.md
```

## 测试 / Testing

- `pnpm test`：单元测试（地址校验、协议解析、按键 SVG 生成、设置对账等）。Unit tests.
- `pnpm test:integration`：编译后插件连接模拟 Stream Deck 与模拟 CharacterWorks。Runs the compiled plugin against mock Stream Deck and mock CharacterWorks.
- `pnpm test:ui`：在真实 Edge 浏览器中验证属性检查器。Exercises the real inspector HTML/CSS/JS in Edge.

## 故障排查 / Troubleshooting

| 现象 / Symptom | 处理 / Fix |
| --- | --- |
| “插件未响应/超时”且无日志 / “not responding/timeout” with no logs | 插件后端未启动，先确认 Node 运行时已下载，或离线复制 `NodeJS` 目录。Backend not started; ensure the Node runtime exists or copy the `NodeJS` folder offline. |
| “无法读取网格” / “Cannot read grid” | 确认控制器地址正确、网络可达，点击“刷新”。Verify the address, network reachability, then Refresh. |
| 按键显示“未配置地址” / “Address not configured” | 在属性检查器中输入当前环境地址并保存。Enter and save the environment address. |
| 按键显示“按钮不存在 / 请重新选择” / “Button not found / reselect” | 网格已变化，刷新后重新选择。The grid changed; refresh and reselect. |
| 文字未显示在按键上 / Text missing on key | 更新到最新安装包（已改用兼容性更好的 SVG 文本渲染）。Update to the latest package (uses more compatible SVG text rendering). |

## 已知边界 / Limitations

- 仅支持 Keypad 按键动作。Keypad actions only.
- 需要 Stream Deck 7.1+。Requires Stream Deck 7.1+.
- 按键显示配置快照，不表示播放状态。Keys show configuration snapshots, not playback state.
- 不处理鉴权、HTTPS 自签证书或代理。No auth, self-signed HTTPS, or proxy handling.
- 与 CharacterWorks、Elgato 官方无隶属关系。Not affiliated with CharacterWorks or Elgato.

## 许可证 / License

[MIT](LICENSE)
