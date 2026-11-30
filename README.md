# dsh-plugin-minimax-tts-playback

[DeepSeek Harness (dsh)](https://github.com/deepseek-ai/deepseek-harness) 插件：朗读已定稿的助手回复——输入框工具栏的全局静音开关 + 每条助手消息操作行的重播按钮。语音由 MiniMax T2A v2 合成，宿主完成调用、缓存与限速，浏览器只拿到可播放的直链。默认**静音**。

详细功能与配置字段见 [docs/DETAIL.md](docs/DETAIL.md)。

## 安装

在 dsh 的「添加插件」对话框中粘贴本仓库地址（推荐固定到完整 commit，可获得后续更新能力）：

```text
https://github.com/leonyu999/dsh-plugin-minimax-tts-playback#b8808a6ffce9cb7773c950435c4b94865c4e5d00
```

或使用 CLI：

```text
dsh plugin --profile <profile名> add "git+ssh://git@github.com/leonyu999/dsh-plugin-minimax-tts-playback.git#b8808a6ffce9cb7773c950435c4b94865c4e5d00"
```

安装成功后重启 / 刷新浏览器生效。依赖项（`@deepseek-ai/dsh-credentials` 等）会自动从 npm registry 解析，中国大陆网络可把「安装源」选为「中国大陆镜像源」。

## 配置 API Key（三种来源，按优先级）

Key 不进插件包、不进仓库、不下发浏览器。按以下优先级解析 `MINIMAX_API_KEY`（可用 Config `apiKeyRef` 改名）：

1. **DSH 凭据存储**——`dsh credentials` 保存的值（优先级最高）；
2. **启动环境**——启动宿主进程的 shell，例如 `~/.zshrc` 中 `export MINIMAX_API_KEY=...`；
3. **.env 文件**——工作目录的 `.env`，其次 `$DSH_HOME/.env`。

三处都没有时，重播返回 `no-api-key` 错误，宿主日志 warn 一次。

> **安全说明**：本仓库与其发布产物不包含、也永远不应包含任何 MiniMax API Key。仓库的 `.gitignore` 已屏蔽 `.env*`；请在 fork / 二次分发时保持这一约定，密钥只放在你自己机器的上述三处。

## 使用

- 点击输入框工具栏左侧喇叭图标取消静音；turn 定稿后自动朗读最终回复。
- 每条含文本的助手消息操作行上有小喇叭，点击重播（不受静音约束），播放中再点即停止。
- 语音参数（音色、语速、音量、音高、language_boost）在插件详情页的设置区块修改，保存即生效；模型、最大朗读字符数、服务地址等部署参数仍见 `docs/DETAIL.md` 在 patch 层修改后随插件重载生效。

## 本地开发

```bash
pnpm install
node --test test/   # 单元测试（无需真实 Key，全部使用 mock）
```

本地联调可直接用绝对路径安装本目录（「添加插件」对话框或 CLI 均接受绝对路径）。

> **包名即模块 id**：`client.js` 中 `__ModuleLoader__.load({ id })` 的 `id` 必须与 `package.json` 的 `name` 完全一致。宿主按 profile 里安装时的包名生成 boot 图行，脚本注册的 id 对不上就会报 `loaded without registering "<包名>" via __ModuleLoader__.load`。本地目录安装是 `link:` 软链，之后改包名 profile 里的键不会跟着变——若改了包名，请在插件管理器中移除后重新添加，再刷新浏览器。

## 回滚

在插件管理器中移除 `dsh-plugin-minimax-tts-playback`。残留只有浏览器 `localStorage['minimax-tts.muted']`，无害。

## License

MIT
