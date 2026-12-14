# dsh-ai-quota

A [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) plugin that shows your AI subscription quotas & balances — **Codex**, **Kimi**, **GLM Coding Plan**, **DeepSeek**, **302.AI**, **MiniMax**, **OpenCode Go** — in one place.

[![DSH plugin](https://img.shields.io/badge/DSH%20plugin-topic%3Adsh--plugin-2ea44f?style=flat-square)](https://github.com/topics/dsh-plugin) [![GitHub stars](https://img.shields.io/github/stars/Carrick-K7/dsh-ai-quota?style=flat-square)](https://github.com/Carrick-K7/dsh-ai-quota) [![License: MIT](https://img.shields.io/badge/License-MIT-blue?style=flat-square)](./LICENSE)

English · [中文](README.zh-CN.md)

## Preview

![AI Quota settings page](docs/settings.png)

*Settings page: per-window usage bars (Codex / Kimi / GLM Coding Plan / OpenCode Go) and plain balances (DeepSeek, 302.AI, MiniMax), with manual refresh and a freshness line in relative time; the gear button opens the embedded visibility settings, one switch per provider.*

## Features

- **Model tool `query_ai_quota`** — ask any agent session to check your quota; returns a human-readable summary.
- **Settings page** — an "AI Quota" section with per-window usage bars and balances, plus manual refresh.
- **Per-provider visibility** — the gear button in the section header opens a second level inside the same settings page: one switch per provider. A provider with no key or login state keeps its row, its switch stays inert, and the row names what is missing (which key, login, or CLI); a switch you can flip is the detection signal, so there is no separate "detected" badge. Everything detected is on by default, so a key added later appears on its own. The choice applies to the list *and* to the composer chip, and is stored in the browser (`localStorage`), so flipping one is instant — no host round-trip, no plugin reload. The `query_ai_quota` tool always returns every provider.
- **Composer chip** — a one-line quota indicator that follows the selected **provider route** (never the model id: the same model can be served by several routes with independent quotas), on both the new-chat page and in sessions.
- **Global one-minute refresh** — opening DSH immediately queries all seven providers, then repeats every **60 seconds on every screen**, even without a conversation or quota panel mounted. It calls `refresh(null)`, not a stale cache read, independently of the host's `refreshIntervalMs`. Settings and composer chips share one live snapshot and one in-flight request. Hidden tabs are not deliberately skipped; if the browser suspends timers, returning online/visible catches up when overdue. Background updates keep existing balances visible.
- **Unified format** — providers are normalized to `subscription` windows or `balance` entries; one provider failing never affects the others.
- **Skin-aware palette** — every readout color is a CSS variable: with the [dsh-miku-skin](https://github.com/topics/dsh-plugin) Hatsune skin loaded the chip and usage bars turn soft Miku teal, and without it they keep the shipped emerald/amber/red severity colors. A bar that reaches amber or red also tints its own hairline to match, so the whole meter reads as one state; a healthy bar keeps the quiet neutral outline.
- **No secrets in output** — API keys and tokens never appear in tool output or logs.

## Install

```sh
dsh plugin --profile web add github:Carrick-K7/dsh-ai-quota
```

The bundled `cordis.patch.yml` declaration makes `dsh plugin` append the plugin row to `dsh.profile.bundles` automatically. Restart `dsh web` afterwards (`pnpm` must be on PATH).

## Configuration

All keys optional, defaults shown.

| Key | Default | Meaning |
| --- | --- | --- |
| `timeoutMs` | `15000` | Per-provider query timeout (ms) |
| `enabled` | `false` | Master switch; quota queries stay off until this is `true` |
| `autoPolling` | `false` | Let the host refresh on its own timer (the browser's fixed 60-second refresh does not need it) |
| `autoPollingProviders` | `[]` | Providers the host timer may refresh |
| `refreshIntervalMs` | `0` | Host timer interval (ms); only used when `enabled` and `autoPolling` are `true` |
| `allowKimiOAuthRefresh` | `false` | Let the plugin refresh Kimi's short-lived access token (it writes the CLI credential file) |
| `codexCli` | `codex` | Prefer the active DSH Codex subscription by default. Set a different command or an absolute path to use that CLI exclusively. |
| `deepseekApiKeyEnv` | `DEEPSEEK_API_KEY` | DSH credential ref (fallback: same-named env var) |
| `minimaxApiKeyEnv` | `MINIMAX_API_KEY` | MiniMax DSH credential ref; also tries `MINIMAX_API_API_KEY` |
| `minimaxBaseUrl` | `https://api.minimax.cn` | MiniMax API or console origin; `/v1` and `/anthropic` suffixes are removed. International accounts: `https://api.minimax.io` |
| `opencodeGoApiKeyEnv` | `OPENCODE_GO_API_KEY` | DSH credential ref (fallback: same-named env var) |
| `ai302ApiKeyEnv` | `AI_302_API_KEY` | DSH credential ref (fallback: same-named env var) |
| `glmApiKeyEnv` | `ZAI_CODING_CN_API_KEY` | DSH credential ref for the GLM Coding Plan key (falls back to `ZAI_CODING_API_KEY`, then `GLM_CODING_API_KEY`) |
| `deepseekBaseUrl` | `https://api.deepseek.com` | DeepSeek API base URL |
| `opencodeBaseUrl` | `https://opencode.ai/zen/go/v1/usage` | OpenCode Go usage endpoint |
| `ai302BaseUrl` | `https://api.302.ai` | 302.AI API base URL |
| `glmBaseUrl` | `https://open.bigmodel.cn` | GLM Coding Plan API host; only the origin is used, so a coding base like `…/api/coding/paas/v4` works. International accounts: `https://api.z.ai` |
| `kimiBaseUrl` | `https://api.kimi.com/coding/v1` | Kimi usage endpoint base (appends `/usages`) |
| `kimiOauthHost` | `https://auth.kimi.com` | Kimi OAuth refresh endpoint (appends `/api/oauth/token`) |
| `kimiClientId` | Kimi Code CLI's public client id | OAuth `client_id` (usually unchanged) |

## Composer chip routing

The chip reads the **provider route** of the current model selection (e.g. `opencode-go-carrick`, `kimi-coding`, `deepseek-official`, `openai-codex`) and never the model id — `kimi-k3` on an OpenCode Go route is an OpenCode Go quota, not a Kimi one. A route is recognized when its id (or, for an opaque alias, its provider display name) contains one of `302`, `opencode`, `codex`, `kimi`/`moonshot`, `deepseek`, `minimax`, `zai`/`zhipu`/`bigmodel`/`glm`. Any other route shows no chip rather than another account's balance.

The chip subscribes to the plugin-wide snapshot, so entering/switching conversations shows the latest result immediately. The global timer refreshes all providers every 60 seconds even when no chip is rendered or a provider is hidden. Clicking a chip or the settings refresh button refreshes that same shared snapshot; concurrent requests are coalesced.

## Credentials

- **DeepSeek / 302.AI / OpenCode Go**: key resolved through the DSH credentials seam first — `apiKeyEnv` is a credential ref (defaults `DEEPSEEK_API_KEY` / `AI_302_API_KEY` / `OPENCODE_GO_API_KEY`), so a key stored in DSH (e.g. `$DSH_HOME/.credentials.yaml`) wins; a same-named process env var is the fallback for standalone deployments. OpenCode Go also falls back to the `opencode-go` entry in `~/.local/share/opencode/auth.json`.
- **MiniMax**: a MiniMax API key is resolved through the DSH credentials seam. The default ref is `MINIMAX_API_KEY`; the existing `MINIMAX_API_API_KEY` name is also accepted. The key decides what is queried: an M Plan key (`sk-cp-…`) reports the plan's 5-hour and weekly quota windows, any other key reports the wallet's available amount (cash + voucher + credit − owed), with the cash / voucher split only when it adds up. When the endpoint for that key type says the key is the other kind, the other endpoint is tried. The wallet response carries no currency, so it is inferred from the host (`.io` → USD, otherwise CNY).
- **GLM Coding Plan**: key resolved through the same credentials seam; the default ref is `ZAI_CODING_CN_API_KEY`, with `ZAI_CODING_API_KEY` and `GLM_CODING_API_KEY` tried next, so either region's key name works. Point `glmBaseUrl` at `https://api.z.ai` for an international coding plan.
- **Codex**: by default, read the account selected in **Settings → Codex Subscription** through `dsh-codex-subscription`'s in-process usage route. The quota plugin never reads or copies its OAuth credentials. If the route is absent or no account is signed in, use the local CLI. A subscription error does not silently switch accounts. Renew an expired subscription login in DSH; for a CLI login error, run `codex login` on the DSH host.
- **Kimi**: reuse Kimi Code CLI's OAuth session; run `kimi login` again if it is gone.

## Data sources

| Provider | Source |
| --- | --- |
| Codex | DSH `codex-subscription/usage` or local `codex app-server --stdio` (`account/rateLimits/read`) — 5h / 7d and separate limits when available |
| Kimi | `GET {kimiBaseUrl}/usages` (Kimi Code CLI's OAuth login state) |
| GLM Coding Plan | `GET {glmBaseUrl}/api/monitor/usage/quota/limit` (bearer key) — 5h credit cycle / weekly quota / monthly MCP budget |
| DeepSeek | `GET {deepseekBaseUrl}/user/balance` (bearer key) |
| MiniMax | `GET {origin}/account/query_balance` (pay-as-you-go key) or `GET {www origin}/v1/token_plan/remains` (M Plan key) — bearer key |
| 302.AI | `GET {ai302BaseUrl}/dashboard/balance` (bearer key) |
| OpenCode Go | `GET {opencodeBaseUrl}` (bearer key) |

## License

[MIT](./LICENSE)
