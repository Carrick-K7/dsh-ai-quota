# dsh-ai-quota

DeepSeek Harness 插件：查询你的 AI 订阅额度 / 余额 —— **Codex**、**Kimi**、**GLM Coding Plan**、**DeepSeek**、**302.AI**、**MiniMax**、**OpenCode Go** 七个 provider 一处可见。

[![DSH plugin](https://img.shields.io/badge/DSH%20plugin-topic%3Adsh--plugin-2ea44f?style=flat-square)](https://github.com/topics/dsh-plugin) [![GitHub stars](https://img.shields.io/github/stars/Carrick-K7/dsh-ai-quota?style=flat-square)](https://github.com/Carrick-K7/dsh-ai-quota) [![License: MIT](https://img.shields.io/badge/License-MIT-blue?style=flat-square)](./LICENSE)

[English](README.md) · 中文

## 预览

![AI Quota 设置页](docs/settings.png)

*设置页：Codex / Kimi / GLM Coding Plan / OpenCode Go 的用量进度条、DeepSeek / 302.AI / MiniMax 的简洁余额，手动刷新 + 相对时间的更新时间；标题栏的齿轮按钮进入内嵌的可见性设置，每个 provider 一个开关。*

## 功能

- **模型工具 `query_ai_quota`**：任何 agent 会话里直接问「查一下我的 AI 额度」，返回人类可读摘要。
- **设置页**：设置侧边栏新增「AI 额度」页，每个 provider 的用量进度条 / 余额 + 手动刷新。
- **每个 provider 可单独显示 / 隐藏**：设置区标题栏的齿轮按钮点进去，就是嵌在同一个设置页里的第二层 —— 每个 provider 一个开关。没检测到 Key / 登录态的 provider 仍列出但开关不可用，并直接写上缺什么（哪个 Key / 哪次登录 / 哪个 CLI）；能拨动的就是检测到了，不再另标「已检测到」。检测到的一律默认开启，以后新配的 Key 会自动出现。开关对设置页列表**和**输入框额度行同时生效；偏好存在浏览器 `localStorage`，点一下即时生效，不走 host、不需要重启。`query_ai_quota` 工具不受影响，始终返回全部 provider。
- **输入框额度行**：跟随当前 **provider 路由**（绝不看模型 ID —— 同一个模型可能由多个路由提供、额度彼此独立）的一行极简额度提示，新建页面与会话中都显示。
- **全局每分钟刷新**：打开 DSH **立即**查询全部七个 provider，此后无论首页、对话、设置还是其他界面，都固定每 **60 秒**调用 `refresh(null)` 实际刷新，不再只重读缓存，也不依赖 host 的 `refreshIntervalMs`。设置页和输入框额度行共用一个实时快照与在途请求；切换页面不重建定时器。隐藏标签页不主动跳过，若浏览器暂停计时器，重新可见 / 联网时发现逾期会立即补刷。后台更新保留原余额，不闪加载态。
- **统一格式**：订阅制窗口 / 余额两种形态归一化，单个 provider 失败不影响其他。
- **跟随皮肤配色**:所有读数颜色都是 CSS 变量 —— 加载初音皮肤(dsk-miku-skin)时,输入框额度行与用量条变为柔和的初音青绿;没有皮肤时仍是原有的翠绿/琥珀/红三档。进度条到琥珀/红档时,它自己的描边也跟着同色,整条进度条是一个状态;正常档位仍是安静的中性描边。
- **不泄露密钥**：API key / token 永不进入工具输出、Remote 结果与日志。

## 安装

```sh
dsh plugin --profile web add github:Carrick-K7/dsh-ai-quota
# 或本地目录：dsh plugin --profile web add file:/path/to/dsh-ai-quota
```

包内 `cordis.patch.yml`（通过 package.json 的 `dsh.bundle.patch` 声明）会让 `dsh plugin` 自动把插件行追加到 `dsh.profile.bundles`。改完重启 `dsh web` 生效（需要 pnpm 在 PATH 上）。

## 配置（插件行 config，均可选）

| Key | 默认值 | 含义 |
| --- | --- | --- |
| `timeoutMs` | `15000` | 单 provider 查询超时（毫秒） |
| `enabled` | `false` | 总开关；设为 `true` 后才允许查询额度 |
| `autoPolling` | `false` | 允许 host 自行定时刷新（浏览器固定每 60 秒刷新不依赖它） |
| `autoPollingProviders` | `[]` | 允许 host 定时刷新的 provider |
| `refreshIntervalMs` | `0` | host 定时器间隔（毫秒）；仅在 `enabled` 与 `autoPolling` 都为 `true` 时生效 |
| `allowKimiOAuthRefresh` | `false` | 允许插件刷新 Kimi 的短效访问令牌（会写回 CLI 凭据文件） |
| `codexCli` | `codex` | 默认优先使用 DSH 的当前 Codex 订阅。改为其他命令名或绝对路径后，仅使用指定的 CLI。 |
| `deepseekApiKeyEnv` | `DEEPSEEK_API_KEY` | DSH 凭据引用名（回退同名环境变量） |
| `minimaxApiKeyEnv` | `MINIMAX_API_KEY` | MiniMax 的 DSH 凭据引用名；也会尝试 `MINIMAX_API_API_KEY` |
| `minimaxBaseUrl` | `https://api.minimax.cn` | MiniMax API 或控制台源站；自动去掉 `/v1`、`/anthropic` 后缀。国际站填 `https://api.minimax.io` |
| `opencodeGoApiKeyEnv` | `OPENCODE_GO_API_KEY` | DSH 凭据引用名（回退同名环境变量） |
| `ai302ApiKeyEnv` | `AI_302_API_KEY` | DSH 凭据引用名（回退同名环境变量） |
| `glmApiKeyEnv` | `ZAI_CODING_CN_API_KEY` | GLM Coding Plan 的 DSH 凭据引用名（依次回退 `ZAI_CODING_API_KEY`、`GLM_CODING_API_KEY`） |
| `deepseekBaseUrl` | `https://api.deepseek.com` | DeepSeek API 基地址 |
| `opencodeBaseUrl` | `https://opencode.ai/zen/go/v1/usage` | OpenCode Go 用量端点 |
| `ai302BaseUrl` | `https://api.302.ai` | 302.AI API 基地址 |
| `glmBaseUrl` | `https://open.bigmodel.cn` | GLM Coding Plan 接口域名；只取 origin，所以填 `…/api/coding/paas/v4` 也可用。国际版填 `https://api.z.ai` |
| `kimiBaseUrl` | `https://api.kimi.com/coding/v1` | Kimi Code 用量端点基地址（追加 `/usages`） |
| `kimiOauthHost` | `https://auth.kimi.com` | Kimi OAuth 刷新端点（追加 `/api/oauth/token`） |
| `kimiClientId` | Kimi Code CLI 的公开 client id | OAuth client_id（一般无需改） |

## 输入框额度行的路由匹配

额度行读取当前所选模型的 **provider 路由**（如 `opencode-go-carrick`、`kimi-coding`、`deepseek-official`、`openai-codex`），绝不按模型 ID 匹配 —— OpenCode Go 路由下的 `kimi-k3` 属于 OpenCode Go 额度，而不是 Kimi 订阅。路由 id（或路由别名对应的 provider 显示名）包含 `302`、`opencode`、`codex`、`kimi`/`moonshot`、`deepseek`、`minimax`、`zai`/`zhipu`/`bigmodel`/`glm` 之一即被识别；其余路由不显示额度行，而不是显示另一个账号的余额。

额度行订阅插件级共享快照，进入或切换对话时直接显示最新结果。即使没有额度行或 provider 被隐藏，全局定时器仍每 60 秒刷新全部 provider。点击额度行或设置页刷新按钮也会更新同一份快照；并发请求合并，页面切换不影响刷新。

## 密钥来源

- **DeepSeek / 302.AI / OpenCode Go**：优先走 DSH 凭据 seam 解析——`apiKeyEnv` 是凭据引用名（默认 `DEEPSEEK_API_KEY` / `AI_302_API_KEY` / `OPENCODE_GO_API_KEY`），因此配置在 DSH 的 key（如 `$DSH_HOME/.credentials.yaml`）优先；同名进程环境变量仅作兜底（非 DSH 独立部署）。OpenCode Go 额外回退 `~/.local/share/opencode/auth.json` 的 `opencode-go` 条目。
- **MiniMax**：通过 DSH 凭据 seam 解析 API Key，默认引用 `MINIMAX_API_KEY`，同时兼容已有的 `MINIMAX_API_API_KEY`。查什么由 key 决定：M Plan 订阅 key（`sk-cp-…`）返回套餐的 5 小时与每周额度窗口，其他 key 返回钱包可用额度（现金 + 代金券 + 授信 − 欠费），只有现金与代金券相加等于可用额度时才附带这两项明细。对应接口表明这把 key 属于另一种时，自动改查另一个接口。钱包响应不带币种，按主机推断（`.io` → USD，其余 → CNY）。
- **GLM Coding Plan**：同样走 DSH 凭据 seam，默认引用名 `ZAI_CODING_CN_API_KEY`，找不到时依次尝试 `ZAI_CODING_API_KEY`、`GLM_CODING_API_KEY`，所以国内版 / 国际版的 key 名都能直接用；国际版账号把 `glmBaseUrl` 改成 `https://api.z.ai`。
- **Codex**：默认通过 `dsh-codex-subscription` 的进程内额度接口查询「设置 → Codex 订阅」当前选中的账号，不读取或复制它的 OAuth 凭据。仅在接口不存在或尚未登录时回退到本地 CLI。订阅查询出错时不会悄悄改查其他账号。订阅登录失效请在 DSH 重新登录；CLI 登录失效请在运行 DSH 的机器上执行 `codex login`。
- **Kimi**：复用 Kimi Code CLI 的 OAuth 会话，彻底失效时请重新 `kimi login`。

## 各 provider 数据来源

| Provider | 来源 |
| --- | --- |
| Codex | DSH `codex-subscription/usage` 或本地 `codex app-server --stdio`（`account/rateLimits/read`）— 5 小时、7 天和账号提供的其他独立额度 |
| Kimi | `GET {kimiBaseUrl}/usages`（Kimi Code CLI 的 OAuth 登录态） |
| GLM Coding Plan | `GET {glmBaseUrl}/api/monitor/usage/quota/limit`（Bearer key）— 5 小时额度周期 / 每周额度 / 每月 MCP 工具额度 |
| DeepSeek | `GET {deepseekBaseUrl}/user/balance`（Bearer key） |
| MiniMax | `GET {源站}/account/query_balance`（按量 key）或 `GET {www 源站}/v1/token_plan/remains`（M Plan key）— Bearer key |
| 302.AI | `GET {ai302BaseUrl}/dashboard/balance`（Bearer key） |
| OpenCode Go | `GET {opencodeBaseUrl}`（Bearer key） |

## License

[MIT](./LICENSE)
