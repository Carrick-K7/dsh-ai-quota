// Host half of the dsh-ai-quota plugin.
//
// Two faces of one capability:
//   1. A model tool `query_ai_quota` (registered via the host `tools`
//      registry) so any agent session can ask for balances directly.
//   2. A Typert Remote service `aiQuota` whose `query()` method is
//      callable from the browser Settings page over the /api RPC carrier.
//      Strict-mode dispatch is driven by typert.host.js (exports["./typert"]),
//      so no @Remote decorator is required here.
//
// Providers:
//   - Codex      : active DSH Codex subscription (in-process usage RPC),
//                  or the local CLI's account/rateLimits/read (5h / 7d).
//   - Kimi       : GET {kimiBaseUrl}/usages with the Kimi Code CLI's OAuth
//                  login state (~/.kimi-code/credentials), refreshing the
//                  access token via {kimiOauthHost}/api/oauth/token when
//                  expired; 5h / weekly quota windows.
//   - DeepSeek   : GET {deepseekBaseUrl}/user/balance with a Bearer key.
//   - MiniMax    : GET {minimaxBaseUrl}/account/query_balance with a Bearer key.
//   - GLM Coding Plan (Z.AI / 智谱):
//                  GET {glmBaseUrl}/api/monitor/usage/quota/limit with a Bearer
//                  key; CREDIT_LIMIT / TOKENS_LIMIT rows carry the rolling 5h
//                  and weekly windows, TIME_LIMIT the monthly MCP tool budget.
//   - OpenCode Go: GET {opencodeBaseUrl} (https://opencode.ai/zen/go/v1/usage)
//                  with a Bearer key; rolling / weekly / monthly windows.
//
// API keys are read from environment variables whose NAMES are configurable
// through the plugin row config (deepseekApiKeyEnv / opencodeGoApiKeyEnv),
// with a fallback to the DSH credentials seam for the same names. Keys are
// never included in tool output, Remote results, or logs.

import z from "@deepseek-ai/schemastery";
import { TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol";
import { credentialRef } from "@deepseek-ai/dsh-credentials";
import { defineTool } from "@deepseek-ai/dsh-tools";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, statSync, readdirSync } from "node:fs";
import { readFile, writeFile, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

const DEFAULT_TIMEOUT_MS = 15000;
const DEFAULT_DEEPSEEK_BASE_URL = "https://api.deepseek.com";
const DEFAULT_MINIMAX_BASE_URL = "https://api.minimax.cn";
const DEFAULT_OPENCODE_BASE_URL = "https://opencode.ai/zen/go/v1/usage";
const DEFAULT_AI302_BASE_URL = "https://api.302.ai";
// GLM Coding Plan: the CN subscription lives on bigmodel.cn, the international
// one on api.z.ai. Only the ORIGIN matters — see glmQuotaUrl().
const DEFAULT_GLM_BASE_URL = "https://open.bigmodel.cn";
const DEFAULT_CODEX_CLI = "codex";
const DEFAULT_KIMI_BASE_URL = "https://api.kimi.com/coding/v1";
const DEFAULT_KIMI_OAUTH_HOST = "https://auth.kimi.com";
// The Kimi Code CLI's public OAuth client id (device-code flow); the plugin
// only ever REFRESHES existing login state, it never starts a login.
const DEFAULT_KIMI_CLIENT_ID = "17e5f671-d194-4dfb-9706-5516cb48c098";

const PROVIDER_NAMES = ["codex", "kimi", "glm", "deepseek", "ai302", "minimax", "opencodeGo"];

export const Config = z.object({
  // Fail closed, including deployments which do not apply schema defaults.
  enabled: z.boolean().default(false),
  autoPolling: z.boolean().default(false),
  autoPollingProviders: z.array(z.union(PROVIDER_NAMES)).default([]),
  timeoutMs: z.number().default(DEFAULT_TIMEOUT_MS),
  // Explicit opt-in only; no startup warmup, even when polling is enabled.
  refreshIntervalMs: z.number().default(0),
  // Refreshing Kimi rotates and writes CLI credentials. Separate opt-in.
  allowKimiOAuthRefresh: z.boolean().default(false),
  deepseekBaseUrl: z.string().default(DEFAULT_DEEPSEEK_BASE_URL),
  minimaxBaseUrl: z.string().default(DEFAULT_MINIMAX_BASE_URL),
  opencodeBaseUrl: z.string().default(DEFAULT_OPENCODE_BASE_URL),
  codexCli: z.string().default(DEFAULT_CODEX_CLI),
  deepseekApiKeyEnv: z.string().default("DEEPSEEK_API_KEY"),
  minimaxApiKeyEnv: z.string().default("MINIMAX_API_KEY"),
  opencodeGoApiKeyEnv: z.string().default("OPENCODE_GO_API_KEY"),
  ai302BaseUrl: z.string().default(DEFAULT_AI302_BASE_URL),
  ai302ApiKeyEnv: z.string().default("AI_302_API_KEY"),
  glmBaseUrl: z.string().default(DEFAULT_GLM_BASE_URL),
  // The credential ref this deployment already uses for the CN coding plan;
  // queryGlm falls back to the international / generic names when it is absent.
  glmApiKeyEnv: z.string().default("ZAI_CODING_CN_API_KEY"),
  kimiBaseUrl: z.string().default(DEFAULT_KIMI_BASE_URL),
  kimiOauthHost: z.string().default(DEFAULT_KIMI_OAUTH_HOST),
  kimiClientId: z.string().default(DEFAULT_KIMI_CLIENT_ID),
});

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/**
 * Resolve a command: explicit path, PATH walk, then common install
 * locations (codex's own ~/.codex/bin, nvm version dirs) so a CLI
 * installed outside the service PATH is still found.
 */
export function findOnPath(command) {
  if (command.includes("/") || command.includes("\\")) {
    try {
      if (existsSync(command) && statSync(command).isFile()) return command;
    } catch {
      /* ignore */
    }
    return undefined;
  }
  const names =
    process.platform === "win32" ? [command, `${command}.exe`, `${command}.cmd`] : [command];
  const dirs = [];
  for (const dir of (process.env.PATH || "").split(path.delimiter)) {
    if (dir) dirs.push(dir);
  }
  try {
    const home = homedir();
    dirs.push(path.join(home, ".codex", "bin"));
    const nvmVersions = path.join(home, ".nvm", "versions", "node");
    for (const entry of readdirSync(nvmVersions, { withFileTypes: true })) {
      if (entry.isDirectory()) dirs.push(path.join(nvmVersions, entry.name, "bin"));
    }
  } catch {
    /* ignore */
  }
  for (const dir of dirs) {
    for (const name of names) {
      const full = path.join(dir, name);
      try {
        if (existsSync(full) && statSync(full).isFile()) return full;
      } catch {
        /* ignore */
      }
    }
  }
  return undefined;
}

/**
 * Resolve an API key. The DSH credentials seam is the primary source (its
 * own resolution covers env-inherited values, the managed credential store
 * and dotenv fallbacks — the user-facing "configured in DSH" path); a bare
 * `process.env` read is the last-resort fallback for standalone/non-DSH
 * deployments. Returns undefined when no source has it.
 */
async function resolveKey(ctx, envName) {
  const credentials = ctx.get("credentials");
  if (credentials) {
    try {
      const cred = await credentials.resolve(credentialRef(envName));
      if (cred && typeof cred.value === "string" && cred.value.length > 0) return cred.value;
    } catch {
      /* ignore */
    }
  }
  const fromEnv = process.env[envName];
  if (typeof fromEnv === "string" && fromEnv.length > 0) return fromEnv;
  return undefined;
}

/**
 * Resolve the first key that any of `names` provides, in order. Used where one
 * subscription is reachable under several credential names (GLM Coding Plan is
 * configured as ZAI_CODING_CN_API_KEY here, but other deployments store the
 * international or generic name).
 */
async function resolveKeyAny(ctx, names) {
  for (const envName of names) {
    if (typeof envName !== "string" || envName.length === 0) continue;
    const key = await resolveKey(ctx, envName);
    if (key) return key;
  }
  return undefined;
}

/**
 * OpenCode Go key fallback: the OpenCode CLI's own auth.json
 * (opencode-go entry, fallback opencode, type "api").
 */
async function resolveOpencodeAuthKey() {
  try {
    const authPath = path.join(homedir(), ".local", "share", "opencode", "auth.json");
    const raw = JSON.parse(await readFile(authPath, "utf8"));
    const entry = raw["opencode-go"] ?? raw["opencode"];
    if (entry && entry.type === "api" && typeof entry.key === "string" && entry.key.length > 0) {
      return entry.key;
    }
  } catch {
    /* ignore */
  }
  return undefined;
}

const MAX_BODY_BYTES = 4 * 1024 * 1024;

/**
 * fetch + JSON body under ONE timeout that stays armed until the body is
 * fully read (a slow-drip body must not outlive timeoutMs). Bodies with a
 * Content-Length beyond MAX_BODY_BYTES are refused up front.
 * Resolves { status, ok, body|null } (status 0 = refused body); rejects on
 * timeout / network errors — callers map that to "network".
 */
async function fetchJson(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    const len = Number(res.headers.get("content-length") || NaN);
    if (Number.isFinite(len) && len > MAX_BODY_BYTES) {
      controller.abort();
      return { status: 0, ok: false, body: null };
    }
    let body = null;
    try {
      body = await res.json();
    } catch {
      /* body stays null */
    }
    return { status: res.status, ok: res.ok, body };
  } finally {
    clearTimeout(timer);
  }
}

/** Provider-controlled strings reach tool output; strip control chars and cap length. */
function safeLabel(value, max = 48) {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[\x00-\x1f\x7f]/g, "").trim().slice(0, max);
  return cleaned.length > 0 ? cleaned : null;
}

/** Balance fields arrive as strings (DeepSeek API); accept numbers too. */
function balanceLabel(value, max = 32) {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return safeLabel(value, max);
}

// ---------------------------------------------------------------------------
// Codex provider: DSH subscription, with standalone Codex CLI support
// ---------------------------------------------------------------------------

function classifyCodexWindow(mins) {
  if (mins === 300) return "5h";
  if (mins === 10080) return "7d";
  if (typeof mins === "number") return `${mins}m`;
  return "unknown";
}

/** 归一化 resetsAt：app-server 返回 Unix 秒级时间戳，统一转 ISO 字符串。 */
function toIso(resetsAt) {
  if (typeof resetsAt === "number" && Number.isFinite(resetsAt)) {
    const d = new Date(resetsAt * 1000);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof resetsAt === "string" && resetsAt.length > 0) return resetsAt;
  return null;
}

/** 提取一个 snapshot 里的单个窗口（primary/secondary）。 */
function snapshotWindow(w) {
  if (!w || typeof w !== "object") return null;
  const mins = w.windowDurationMins;
  return {
    name: classifyCodexWindow(mins),
    usedPercent: typeof w.usedPercent === "number" ? w.usedPercent : null,
    resetsAt: toIso(w.resetsAt),
    limitWindowSeconds: typeof mins === "number" ? mins * 60 : null,
  };
}

/**
 * 适配 account/rateLimits/read 响应（与 CLI 内 /status 同源）：
 * - 主限额 aggregate.rateLimits 的 primary/secondary 窗口（resetsAt 为秒级
 *   时间戳，转 ISO）；
 * - planType 取自 aggregate（响应顶层同名字段可能缺失）；
 * - rateLimitsByLimitId 中额外的限额（如 GPT-5.3-Codex-Spark）作为附加窗口，
 *   去重（排除与 aggregate 相同的 limitId）。
 */
function adaptCodexRateLimits(result) {
  const windows = [];
  let plan = null;
  const aggregate = result.rateLimits;
  if (aggregate && typeof aggregate === "object") {
    plan = safeLabel(aggregate.planType);
    for (const slot of ["primary", "secondary"]) {
      const w = snapshotWindow(aggregate[slot]);
      if (w) windows.push(w);
    }
  }
  if (!plan) plan = safeLabel(result.planType);
  const byLimitId = result.rateLimitsByLimitId;
  if (byLimitId && typeof byLimitId === "object" && aggregate) {
    const aggregateId = aggregate.limitId || "codex";
    for (const [limitId, snapshot] of Object.entries(byLimitId)) {
      if (!snapshot || typeof snapshot !== "object") continue;
      if (limitId === aggregateId || limitId === "codex" || snapshot === aggregate) continue;
      const label = safeLabel(snapshot.limitName) || safeLabel(limitId) || "unknown";
      for (const slot of ["primary", "secondary"]) {
        const w = snapshotWindow(snapshot[slot]);
        if (w) windows.push({ ...w, name: `${label} ${w.name}` });
      }
    }
  }
  return { plan, windows };
}

// The subscription's public projection uses seconds and a list of named groups.
// Only the aggregate gets bare 5h/7d labels: the composer selects exactly "7d".
function adaptCodexSubscription(usage) {
  const windows = [];
  for (const group of Array.isArray(usage?.rateLimits) ? usage.rateLimits : []) {
    if (!Array.isArray(group?.windows)) continue;
    const label = group.id === "codex" ? "" : `${safeLabel(group.name) || safeLabel(group.id) || "unknown"} `;
    for (const w of group.windows) {
      if (!Number.isSafeInteger(w?.windowSeconds) || w.windowSeconds <= 0 ||
          !Number.isFinite(w.usedPercent) || w.usedPercent < 0 || w.usedPercent > 100) continue;
      windows.push({
        name: label + classifyCodexWindow(w.windowSeconds / 60),
        usedPercent: w.usedPercent,
        resetsAt: Number.isSafeInteger(w.resetsAt) ? toIso(w.resetsAt) : null,
        limitWindowSeconds: w.windowSeconds,
      });
    }
  }
  if (!windows.length) return { kind: "error", error: "rate-limits-unavailable" };
  return { kind: "ok", plan: safeLabel(usage.planType), windows };
}

// Dispatch only the fixed read-only route inside the Host. No network loopback,
// browser cookies, or access to the subscription's rotating OAuth credentials.
async function readCodexSubscription(connection, peer, signal) {
  const method = "codex-subscription/usage";
  const rpcId = randomUUID();
  const request = new Request(`http://dsh.invalid/api/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ type: "client-request", rpcId, method, payload: { force: true } }),
    signal,
  });
  const response = await connection.createSharedFetchHandler("/api").fetch(request, peer);
  if (response.status === 404) return null;
  const envelope = response.ok ? await response.json() : null;
  if (envelope?.type !== "server-response" || envelope.rpcId !== rpcId) {
    return { kind: "error", error: "rate-limits-unavailable" };
  }
  const result = envelope.result;
  if (result?.ok === true) return adaptCodexSubscription(result.value);
  // An installed but unused plugin should not block a CLI login. Do not
  // silently report a different account on renewal or transient failures.
  if (result?.error?.message === "ChatGPT subscription is not signed in") return null;
  const renew = result?.error?.message === "ChatGPT sign-in needs to be renewed";
  return { kind: "error", error: renew ? "codex-subscription-login-required" : "rate-limits-unavailable" };
}

async function queryCodex(ctx, config, timeoutMs) {
  const cli = config.codexCli || DEFAULT_CODEX_CLI;
  // A custom CLI can explicitly select a different account or CODEX_HOME.
  const connection = cli === DEFAULT_CODEX_CLI ? ctx.get("connection") : null;
  if (!connection?.createSharedFetchHandler) return codexRateLimits(cli, timeoutMs);
  const peer = ctx.invocation?.peer ?? connection.browserPeer;
  const deadline = Date.now() + timeoutMs;
  const controller = new AbortController();
  let timer;
  try {
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => {
        resolve({ kind: "error", error: "timeout" });
        controller.abort();
      }, timeoutMs);
    });
    const result = await Promise.race([readCodexSubscription(connection, peer, controller.signal), timeout]);
    if (result) return result;
  } catch {
    return { kind: "error", error: "rate-limits-unavailable" };
  } finally {
    clearTimeout(timer);
  }
  const remaining = deadline - Date.now();
  return remaining > 0 ? codexRateLimits(cli, remaining) : { kind: "error", error: "timeout" };
}

/**
 * Query Codex rate-limit windows through the CLI's app-server.
 * Resolves { kind: "not-installed" } | { kind: "error", error } |
 * { kind: "ok", plan, windows }.
 */
export function codexRateLimits(codexCli, timeoutMs) {
  return new Promise((resolve) => {
    const codexPath = findOnPath(codexCli);
    if (!codexPath) {
      resolve({ kind: "not-installed" });
      return;
    }
    let child;
    try {
      child = spawn(codexPath, ["app-server", "--stdio"], {
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch {
      resolve({ kind: "not-installed" });
      return;
    }

    let buffer = "";
    const pending = new Map();
    let finished = false;
    const timer = setTimeout(() => finish({ kind: "error", error: "timeout" }), timeoutMs);

    function finish(value) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      try {
        child.kill("SIGKILL");
      } catch {
        /* ignore */
      }
      resolve(value);
    }

    child.on("error", () => finish({ kind: "error", error: "spawn-failed" }));
    child.on("exit", (code) => {
      if (!finished) finish({ kind: "error", error: code === null ? "killed" : `exit-${code}` });
    });

    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      if (buffer.length > MAX_BODY_BYTES) {
        finish({ kind: "error", error: "overflow" });
        return;
      }
      let nl;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line) continue;
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg && typeof msg.id !== "undefined" && pending.has(msg.id)) {
          const entry = pending.get(msg.id);
          pending.delete(msg.id);
          clearTimeout(entry.timer);
          entry.resolve(msg);
        }
      }
    });
    child.stderr.on("data", () => {});

    function send(obj) {
      try {
        child.stdin.write(JSON.stringify(obj) + "\n");
      } catch {
        finish({ kind: "error", error: "io" });
      }
    }
    function call(method, id, params) {
      return new Promise((resolveCall) => {
        const t = setTimeout(() => {
          pending.delete(id);
          finish({ kind: "error", error: "timeout" });
        }, timeoutMs);
        pending.set(id, { resolve: resolveCall, timer: t });
        send({ method, id, ...(params === undefined ? {} : { params }) });
      });
    }

    (async () => {
      try {
        const init = await call("initialize", 1, {
          clientInfo: { name: "dsh-ai-quota", title: "dsh-ai-quota", version: "0.1.0" },
          capabilities: { experimentalApi: true },
        });
        if (!init || init.error || !init.result) {
          finish({ kind: "error", error: "initialize-failed" });
          return;
        }
        send({ method: "initialized" });
        const limits = await call("account/rateLimits/read", 2);
        if (
          !limits ||
          limits.error ||
          !limits.result ||
          typeof limits.result !== "object"
        ) {
          // The CLI can still report "logged in" after a failed refresh.
          // Never forward its error text: it may include an HTTP body.
          const message = limits?.error?.message;
          const login = typeof message === "string" &&
            /\b401\b|refresh[_ ]token (?:was )?(?:already used|expired|revoked)|not logged in|sign in again/i.test(message);
          finish({ kind: "error", error: login ? "codex-cli-login-required" : "rate-limits-unavailable" });
          return;
        }
        finish({ kind: "ok", ...adaptCodexRateLimits(limits.result) });
      } catch {
        finish({ kind: "error", error: "rpc-failed" });
      }
    })();
  });
}

// ---------------------------------------------------------------------------
// DeepSeek provider: GET {base}/user/balance
// ---------------------------------------------------------------------------

async function queryDeepSeek(ctx, config, timeoutMs) {
  const key = await resolveKey(ctx, config.deepseekApiKeyEnv);
  if (!key) {
    return {
      status: "not-configured",
      keyConfigured: false,
      error: "no-api-key",
      available: null,
      balances: [],
    };
  }
  try {
    const r = await fetchJson(
      `${String(config.deepseekBaseUrl).replace(/\/+$/, "")}/user/balance`,
      { headers: { Authorization: `Bearer ${key}`, Accept: "application/json" } },
      timeoutMs,
    );
    if (r.status === 401) {
      return { status: "error", keyConfigured: true, error: "unauthorized", available: null, balances: [] };
    }
    if (!r.ok) {
      return { status: "error", keyConfigured: true, error: r.status ? `http-${r.status}` : "too-large", available: null, balances: [] };
    }
    const body = r.body || {};
    const infos = Array.isArray(body.balance_infos) ? body.balance_infos : [];
    return {
      status: "ok",
      keyConfigured: true,
      error: null,
      available: typeof body.is_available === "boolean" ? body.is_available : null,
      balances: infos.map((b) => ({
        currency: safeLabel(b.currency, 8) || "?",
        totalBalance: balanceLabel(b.total_balance),
        grantedBalance: balanceLabel(b.granted_balance),
        toppedUpBalance: balanceLabel(b.topped_up_balance),
      })),
    };
  } catch {
    return { status: "error", keyConfigured: true, error: "network", available: null, balances: [] };
  }
}

// ---------------------------------------------------------------------------
// MiniMax provider
//   - pay-as-you-go key : GET {origin}/account/query_balance    -> wallet balance
//   - M Plan key        : GET {www origin}/v1/token_plan/remains -> quota windows
// The key prefix picks the first endpoint; an answer that says "this key is the
// other kind" retries the other endpoint.
// ---------------------------------------------------------------------------

/** The wallet endpoint lives on the API origin, not under /v1 or /anthropic. */
export function minimaxBalanceUrl(baseUrl) {
  const raw = String(baseUrl || DEFAULT_MINIMAX_BASE_URL).trim();
  try {
    const url = new URL(raw.includes("://") ? raw : `https://${raw}`);
    return `${url.origin}/account/query_balance`;
  } catch {
    return `${DEFAULT_MINIMAX_BASE_URL}/account/query_balance`;
  }
}

/**
 * The documented quota endpoint lives on the www host (`www.minimax.io`,
 * `www.minimax.cn`); a custom or proxy host is left alone.
 */
export function minimaxPlanUrl(baseUrl) {
  const raw = String(baseUrl || DEFAULT_MINIMAX_BASE_URL).trim();
  try {
    const url = new URL(raw.includes("://") ? raw : `https://${raw}`);
    if (/^api\.minimax/i.test(url.hostname)) url.hostname = `www.${url.hostname.slice(4)}`;
    return `${url.origin}/v1/token_plan/remains`;
  } catch {
    return `${DEFAULT_MINIMAX_BASE_URL}/v1/token_plan/remains`;
  }
}

/** M Plan (subscription) keys carry this prefix; anything else is pay-as-you-go. */
export function minimaxKeyType(key) {
  return typeof key === "string" && key.trim().toLowerCase().startsWith("sk-cp-")
    ? "subscription"
    : "standard";
}

/** MiniMax's international console bills in USD; China and legacy CN hosts use CNY. */
function minimaxCurrency(baseUrl) {
  try {
    return new URL(baseUrl).hostname.endsWith(".io") ? "USD" : "CNY";
  } catch {
    return "CNY";
  }
}

/** A wallet amount as a finite number, or null when the field is absent or unparsable. */
function amountOf(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string" || value.trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Pay-as-you-go wallet: the available amount, plus a cash / voucher split when it reconciles. */
async function minimaxWallet(url, key, timeoutMs) {
  let body;
  try {
    const r = await fetchJson(
      url,
      { headers: { Authorization: `Bearer ${key}`, Accept: "application/json" } },
      timeoutMs,
    );
    if (r.status === 401 || r.status === 403) return { kind: "balance", status: "error", error: "unauthorized" };
    if (!r.ok) return { kind: "balance", status: "error", error: r.status ? `http-${r.status}` : "too-large" };
    body = r.body || {};
  } catch {
    return { kind: "balance", status: "error", error: "network" };
  }
  const code = Number(body.base_resp?.status_code || 0);
  if (code === 1004) return { kind: "balance", status: "error", error: "unauthorized" };
  if (code !== 0) return { kind: "balance", status: "error", error: `api-${code}` };
  const available = balanceLabel(body.available_amount);
  // 可用额度 = 现金 + 代金券 + 授信 − 欠费。只有授信与欠费都为 0、且现金与代金券
  // 相加等于可用额度时，才报「充值 / 赠金」明细；否则只报可用额度，避免明细
  // 加不出总数。
  const cash = amountOf(body.cash_balance);
  const voucher = amountOf(body.voucher_balance);
  const credit = amountOf(body.credit_balance);
  const owed = amountOf(body.owed_amount);
  const exact = cash !== null && voucher !== null
    && (credit === null || credit === 0) && (owed === null || owed === 0)
    && Math.abs(cash + voucher - Number(available)) <= 0.01;
  return {
    kind: "balance",
    status: "ok",
    error: null,
    balances: available === null ? [] : [{
      currency: minimaxCurrency(url),
      totalBalance: available,
      grantedBalance: exact ? balanceLabel(body.voucher_balance) : null,
      toppedUpBalance: exact ? balanceLabel(body.cash_balance) : null,
    }],
  };
}

/**
 * Adapt `model_remains[]`: one row per model, each carrying its 5-hour and
 * weekly windows. Only the percent fields are read — the count fields are zero
 * in this shape and mean "used" on one endpoint and "remaining" on another.
 * With several models the tightest row wins and keeps its own reset time; a
 * window the console marks as unlimited (status 3) is left out.
 */
export function adaptMiniMaxPlan(body) {
  const rows = Array.isArray(body?.model_remains) ? body.model_remains : [];
  const windows = [];
  for (const [name, percentKey, statusKey, resetKey, seconds] of [
    ["5h", "current_interval_remaining_percent", "current_interval_status", "end_time", 5 * 3600],
    ["weekly", "current_weekly_remaining_percent", "current_weekly_status", "weekly_end_time", 7 * 86400],
  ]) {
    let tightest = null;
    for (const row of rows) {
      if (!row || typeof row !== "object" || Number(row[statusKey]) === 3) continue;
      const remaining = amountOf(row[percentKey]);
      if (remaining === null) continue;
      if (tightest === null || remaining < tightest.remaining) {
        tightest = { remaining, resetAt: row[resetKey] };
      }
    }
    if (tightest === null) continue;
    const remaining = Math.max(0, Math.min(100, tightest.remaining));
    windows.push({
      name,
      usedPercent: Math.round(100 - remaining),
      resetsAt: toIsoFromMs(tightest.resetAt),
      limitWindowSeconds: seconds,
    });
  }
  return windows;
}

/** M Plan quota: rolling 5-hour and weekly windows. */
async function minimaxPlan(url, key, timeoutMs) {
  let body;
  try {
    const r = await fetchJson(
      url,
      { headers: { Authorization: `Bearer ${key}`, Accept: "application/json" } },
      timeoutMs,
    );
    if (r.status === 401 || r.status === 403) return { kind: "subscription", status: "error", error: "unauthorized" };
    if (!r.ok) return { kind: "subscription", status: "error", error: r.status ? `http-${r.status}` : "too-large" };
    body = r.body || {};
  } catch {
    return { kind: "subscription", status: "error", error: "network" };
  }
  const code = Number(body.base_resp?.status_code || 0);
  const message = String(body.base_resp?.status_msg || "").toLowerCase();
  if (code === 1004) return { kind: "subscription", status: "error", error: "unauthorized" };
  if (code === 2062 || message.includes("no active token plan")) {
    return { kind: "subscription", status: "error", error: "no-subscription" };
  }
  if (code !== 0) return { kind: "subscription", status: "error", error: `api-${code}` };
  const windows = adaptMiniMaxPlan(body);
  return windows.length
    ? { kind: "subscription", status: "ok", error: null, plan: null, windows }
    : { kind: "subscription", status: "error", error: "no-windows" };
}

export async function queryMiniMax(ctx, config, timeoutMs) {
  const key = await resolveKeyAny(ctx, [
    config.minimaxApiKeyEnv,
    "MINIMAX_API_KEY",
    "MINIMAX_API_API_KEY",
  ]);
  if (!key) {
    return {
      kind: "balance",
      status: "not-configured",
      keyConfigured: false,
      error: "no-api-key",
      available: null,
      balances: [],
    };
  }
  const base = config.minimaxBaseUrl;
  const subscription = minimaxKeyType(key) === "subscription";
  const first = subscription
    ? await minimaxPlan(minimaxPlanUrl(base), key, timeoutMs)
    : await minimaxWallet(minimaxBalanceUrl(base), key, timeoutMs);
  // 只在答案表明「这把 key 其实是另一种」时再试另一个接口：订阅 key 没有生效中的
  // 套餐，或钱包接口拒绝了按量 key（可能是前缀变了的订阅 key）。
  const retry = subscription
    ? first.error === "no-subscription" || first.error === "no-windows"
    : first.error === "unauthorized";
  const second = retry
    ? await (subscription
        ? minimaxWallet(minimaxBalanceUrl(base), key, timeoutMs)
        : minimaxPlan(minimaxPlanUrl(base), key, timeoutMs))
    : first;
  const result = second.status === "ok" ? second : first;
  if (result.kind === "subscription") {
    return {
      kind: "subscription",
      status: result.status,
      keyConfigured: true,
      error: result.error,
      plan: result.plan ?? null,
      windows: result.windows || [],
    };
  }
  return {
    kind: "balance",
    status: result.status,
    keyConfigured: true,
    error: result.error,
    available: null,
    balances: result.balances || [],
  };
}

// ---------------------------------------------------------------------------
// 302.AI provider: GET {base}/dashboard/balance
// ---------------------------------------------------------------------------

/**
 * 302.AI — a plain balance provider like DeepSeek, but simpler: the endpoint
 * answers { data: { balance: "50.00" } } with no currency field. 302.AI
 * accounts bill in USD, so the entry carries currency: "USD" and the client
 * renders it with a "$" prefix.
 */
async function query302AI(ctx, config, timeoutMs) {
  const key = await resolveKey(ctx, config.ai302ApiKeyEnv);
  if (!key) {
    return {
      status: "not-configured",
      keyConfigured: false,
      error: "no-api-key",
      available: null,
      balances: [],
    };
  }
  try {
    const r = await fetchJson(
      `${String(config.ai302BaseUrl || DEFAULT_AI302_BASE_URL).replace(/\/+$/, "")}/dashboard/balance`,
      { headers: { Authorization: `Bearer ${key}`, Accept: "application/json" } },
      timeoutMs,
    );
    if (r.status === 401) {
      return { status: "error", keyConfigured: true, error: "unauthorized", available: null, balances: [] };
    }
    if (!r.ok) {
      return { status: "error", keyConfigured: true, error: r.status ? `http-${r.status}` : "too-large", available: null, balances: [] };
    }
    const body = r.body || {};
    const data = body && typeof body === "object" && body.data ? body.data : body;
    const balance = balanceLabel(data && data.balance);
    return {
      status: "ok",
      keyConfigured: true,
      error: null,
      available: typeof data.is_available === "boolean" ? data.is_available : null,
      balances: balance === null
        ? []
        : [{
            currency: "USD", // 302.AI bills in USD; client shows a $ prefix
            totalBalance: balance,
            grantedBalance: null,
            toppedUpBalance: null,
          }],
    };
  } catch {
    return { status: "error", keyConfigured: true, error: "network", available: null, balances: [] };
  }
}

// ---------------------------------------------------------------------------
// GLM Coding Plan (Z.AI / 智谱): GET {origin}/api/monitor/usage/quota/limit
// ---------------------------------------------------------------------------

/**
 * The quota probe lives on the API origin, but a deployment configures the
 * coding endpoint (`https://open.bigmodel.cn/api/coding/paas/v4`,
 * `https://api.z.ai/api/coding/paas/v4`, …). Collapse any of those to the
 * origin so either form works.
 */
export function glmQuotaUrl(baseUrl) {
  const raw = String(baseUrl || DEFAULT_GLM_BASE_URL).trim();
  try {
    const url = new URL(raw.includes("://") ? raw : `https://${raw}`);
    return `${url.origin}/api/monitor/usage/quota/limit`;
  } catch {
    return `${DEFAULT_GLM_BASE_URL}/api/monitor/usage/quota/limit`;
  }
}

/** nextResetTime is unix MILLISECONDS (unlike Codex's seconds). */
function toIsoFromMs(value) {
  const ms = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** Row-level consumed share: `percentage`, else currentValue/usage. */
function glmUsedPercent(row) {
  const pct = typeof row.percentage === "number" ? row.percentage : Number(row.percentage);
  if (Number.isFinite(pct)) return Math.max(0, Math.min(100, pct));
  const used = Number(row.currentValue);
  const total = Number(row.usage);
  if (Number.isFinite(used) && Number.isFinite(total) && total > 0) {
    return Math.max(0, Math.min(100, (used / total) * 100));
  }
  return null;
}

/**
 * Adapt `data.limits[]`. Token rows carry their window length as unit/number:
 * unit 3 is hours (5 → the rolling five-hour window), unit 6 is weeks (1 → the
 * weekly window). TIME_LIMIT rows are the monthly MCP tool budget (Web Search /
 * Web Reader / Zread) and only exist on the v2 coding-plan protocol.
 */
export function adaptGlmQuota(body) {
  const data =
    body && typeof body === "object" && body.data && typeof body.data === "object" ? body.data : body;
  const limits = Array.isArray(data && data.limits) ? data.limits : [];
  const windows = [];
  for (const row of limits) {
    if (!row || typeof row !== "object") continue;
    const used = glmUsedPercent(row);
    if (used === null) continue;
    const unit = Number(row.unit);
    const number = Number(row.number);
    let name = null;
    if (row.type === "TOKENS_LIMIT" || row.type === "CREDIT_LIMIT") {
      if (unit === 3 && Number.isFinite(number)) name = number === 5 ? "5h" : `${number}h`;
      else if (unit === 6 && Number.isFinite(number)) name = number === 1 ? "weekly" : `${number}w`;
    } else if (row.type === "TIME_LIMIT") {
      name = "monthly";
    }
    if (!name) continue;
    windows.push({
      name,
      usedPercent: Math.round(used),
      resetsAt: toIsoFromMs(row.nextResetTime),
      limitWindowSeconds: unit === 3 && Number.isFinite(number) ? number * 3600 : null,
    });
  }
  return { plan: safeLabel(glmPlanName(data && data.level)), windows };
}

/** `data.level` is the plan tier: lite / pro / max (…-plan suffixes vary). */
function glmPlanName(level) {
  if (typeof level !== "string" || level.length === 0) return null;
  const cleaned = level.trim();
  if (cleaned.length === 0) return null;
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

async function queryGlm(ctx, config, timeoutMs) {
  const key = await resolveKeyAny(ctx, [
    config.glmApiKeyEnv,
    "ZAI_CODING_CN_API_KEY",
    "ZAI_CODING_API_KEY",
    "GLM_CODING_API_KEY",
  ]);
  if (!key) {
    return { status: "not-configured", keyConfigured: false, error: "no-api-key", plan: null, windows: [] };
  }
  try {
    const r = await fetchJson(
      glmQuotaUrl(config.glmBaseUrl),
      { headers: { Authorization: `Bearer ${key}`, Accept: "application/json" } },
      timeoutMs,
    );
    if (r.status === 401 || r.status === 403) {
      return { status: "error", keyConfigured: true, error: "unauthorized", plan: null, windows: [] };
    }
    if (!r.ok) {
      return { status: "error", keyConfigured: true, error: r.status ? `http-${r.status}` : "too-large", plan: null, windows: [] };
    }
    const body = r.body || {};
    // The endpoint answers HTTP 200 with { code, msg, success }; a rejected key
    // or a non-coding-plan account reports it in the envelope, not the status.
    if (body.success === false || (typeof body.code === "number" && body.code !== 200)) {
      const code = typeof body.code === "number" ? body.code : "?";
      return { status: "error", keyConfigured: true, error: `api-${code}`, plan: null, windows: [] };
    }
    return { status: "ok", keyConfigured: true, error: null, ...adaptGlmQuota(body) };
  } catch {
    return { status: "error", keyConfigured: true, error: "network", plan: null, windows: [] };
  }
}

// ---------------------------------------------------------------------------
// OpenCode Go provider: GET {base} with rolling / weekly / monthly windows
// ---------------------------------------------------------------------------

function pickWindow(w) {
  if (!w || typeof w !== "object") return null;
  const usedPercent = typeof w.percent === "number" ? w.percent : Number(w.percent);
  return {
    name: null, // set by the caller
    usedPercent: Number.isFinite(usedPercent) ? usedPercent : null,
    resetsAt: typeof w.resetsAt === "string" ? w.resetsAt : null,
    limitWindowSeconds: null,
  };
}

async function queryOpencodeGo(ctx, config, timeoutMs) {
  let key = await resolveKey(ctx, config.opencodeGoApiKeyEnv);
  if (!key) key = await resolveOpencodeAuthKey();
  if (!key) {
    return { status: "not-configured", keyConfigured: false, error: "no-api-key", windows: [] };
  }
  try {
    const r = await fetchJson(
      config.opencodeBaseUrl,
      { headers: { Authorization: `Bearer ${key}`, Accept: "application/json" } },
      timeoutMs,
    );
    if (r.status === 401) {
      return { status: "error", keyConfigured: true, error: "unauthorized", windows: [] };
    }
    if (!r.ok) {
      return { status: "error", keyConfigured: true, error: r.status ? `http-${r.status}` : "too-large", windows: [] };
    }
    const body = r.body;
    const usage = body && typeof body === "object" && body.usage ? body.usage : body;
    const windows = [];
    for (const [name, w] of [
      ["rolling", usage && usage.rolling],
      ["weekly", usage && usage.weekly],
      ["monthly", usage && usage.monthly],
    ]) {
      const picked = pickWindow(w);
      if (picked) {
        picked.name = name;
        windows.push(picked);
      }
    }
    return { status: "ok", keyConfigured: true, error: null, windows };
  } catch {
    return { status: "error", keyConfigured: true, error: "network", windows: [] };
  }
}

// ---------------------------------------------------------------------------
// Kimi provider: OAuth login state from the Kimi Code CLI + GET {base}/usages
// ---------------------------------------------------------------------------

const KIMI_CREDENTIAL_PATHS = [
  path.join(homedir(), ".kimi-code", "credentials", "kimi-code.json"),
  path.join(homedir(), ".kimi", "credentials", "kimi-code.json"),
];

/** Read the CLI's credential store (access + refresh token). */
async function readKimiCredentials() {
  for (const file of KIMI_CREDENTIAL_PATHS) {
    try {
      const raw = JSON.parse(await readFile(file, "utf8"));
      if (raw && typeof raw.access_token === "string" && raw.access_token.length > 0) {
        return { file, creds: raw };
      }
    } catch {
      /* try the next location */
    }
  }
  return null;
}

/**
 * Whether the stored access token has lapsed. The token lives ~15 minutes and
 * the kimi CLI rotates it on its own, so this is a fact about the FILE, not
 * about the login: an expired token only means "cannot query right now", never
 * "the session is gone".
 */
const KIMI_EXPIRY_SKEW_MS = 30000;

function kimiTokenExpired(creds) {
  const expiresAtMs = creds && typeof creds.expires_at === "number" ? creds.expires_at * 1000 : 0;
  return Date.now() > expiresAtMs - KIMI_EXPIRY_SKEW_MS;
}

/**
 * Local-only probe: is the CLI's stored Kimi token usable right now? Reads the
 * credential file; never talks to the network and never writes anything.
 */
async function kimiTokenUsable() {
  const stored = await readKimiCredentials();
  return !!stored && !kimiTokenExpired(stored.creds);
}

/**
 * Refresh the access token through the CLI's OAuth host and persist the
 * rotated tokens back to the credential file (atomically), so the CLI keeps
 * working with the same state.
 *
 * Two race guards:
 * - A per-file in-process mutex serializes refreshes: the model tool and the
 *   browser Remote may both trigger a refresh, and replaying one refresh_token
 *   twice risks family revocation under server-side reuse detection. Inside
 *   the lock the file is re-read — a token already refreshed while we waited
 *   is used as-is.
 * - Before writing, the on-disk refresh_token is compared with the one we
 *   spent; a mismatch means the CLI refreshed concurrently and the freshest
 *   on-disk token wins.
 */
const kimiRefreshLocks = new Map();

function refreshKimiCredentials(stored, config, timeoutMs) {
  const prev = kimiRefreshLocks.get(stored.file) || Promise.resolve();
  const run = prev.then(() => doRefreshKimiCredentials(stored, config, timeoutMs));
  kimiRefreshLocks.set(
    stored.file,
    run.then(
      () => {},
      () => {},
    ),
  );
  return run;
}

async function doRefreshKimiCredentials(stored, config, timeoutMs) {
  // Re-read inside the lock: the CLI or a queued plugin refresh may have
  // rotated the tokens while we waited.
  let creds = stored.creds;
  try {
    const latest = JSON.parse(await readFile(stored.file, "utf8"));
    if (latest && typeof latest.refresh_token === "string" && latest.refresh_token.length > 0) {
      const expMs = typeof latest.expires_at === "number" ? latest.expires_at * 1000 : 0;
      if (typeof latest.access_token === "string" && latest.access_token && Date.now() < expMs - 30000) {
        return { ok: true, creds: latest };
      }
      creds = latest;
    }
  } catch {
    /* fall back to the in-memory creds */
  }
  if (typeof creds.refresh_token !== "string" || creds.refresh_token.length === 0) {
    return { ok: false, error: "no-credentials" };
  }
  let tok;
  try {
    const r = await fetchJson(
      `${String(config.kimiOauthHost || DEFAULT_KIMI_OAUTH_HOST).replace(/\/+$/, "")}/api/oauth/token`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: new URLSearchParams({
          client_id: String(config.kimiClientId || DEFAULT_KIMI_CLIENT_ID),
          grant_type: "refresh_token",
          refresh_token: creds.refresh_token,
        }).toString(),
      },
      timeoutMs,
    );
    if (r.status === 401 || r.status === 403) return { ok: false, error: "login-expired" };
    if (!r.ok) return { ok: false, error: r.status ? `http-${r.status}` : "too-large" };
    tok = r.body;
  } catch {
    return { ok: false, error: "network" };
  }
  if (!tok || typeof tok.access_token !== "string" || tok.access_token.length === 0) {
    return { ok: false, error: "login-expired" };
  }
  const merged = {
    ...creds,
    access_token: tok.access_token,
    refresh_token: typeof tok.refresh_token === "string" && tok.refresh_token ? tok.refresh_token : creds.refresh_token,
    expires_in: typeof tok.expires_in === "number" ? tok.expires_in : 900,
    expires_at: Date.now() / 1000 + (typeof tok.expires_in === "number" ? tok.expires_in : 900),
    scope: typeof tok.scope === "string" ? tok.scope : creds.scope,
    token_type: typeof tok.token_type === "string" ? tok.token_type : creds.token_type,
  };
  // Persist the rotated tokens (one retry); a write failure still returns the
  // in-memory token — this query works, only the NEXT refresh may need a
  // re-login if the rotation never reached disk.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const latest = JSON.parse(await readFile(stored.file, "utf8"));
      if (latest && latest.refresh_token === creds.refresh_token) {
        const tmp = stored.file + ".tmp";
        await rm(tmp, { force: true });
        await writeFile(tmp, JSON.stringify(merged), { mode: 0o600 });
        await rename(tmp, stored.file);
        return { ok: true, creds: merged };
      }
      // The CLI refreshed concurrently: prefer the freshest on-disk token.
      if (
        latest &&
        typeof latest.access_token === "string" &&
        typeof latest.expires_at === "number" &&
        Date.now() < latest.expires_at * 1000 - 30000
      ) {
        return { ok: true, creds: latest };
      }
      return { ok: true, creds: merged };
    } catch {
      /* retry once, then fall through with the in-memory token */
    }
  }
  return { ok: true, creds: merged };
}

/** Map an upstream quota window ({duration, timeUnit}) to a display name. */
function kimiWindowName(window) {
  if (!window || typeof window !== "object") return "unknown";
  const d = Number(window.duration);
  const unit = window.timeUnit;
  if (!Number.isFinite(d)) return "unknown";
  if (unit === "TIME_UNIT_MINUTE") {
    if (d === 300) return "5h";
    if (d === 60) return "1h";
    if (d === 1440) return "1d";
    if (d === 10080) return "weekly";
    return `${d}m`;
  }
  if (unit === "TIME_UNIT_HOUR") return d === 1 ? "1h" : `${d}h`;
  if (unit === "TIME_UNIT_DAY") {
    if (d === 1) return "1d";
    if (d === 7) return "weekly";
    return `${d}d`;
  }
  if (unit === "TIME_UNIT_WEEK") return "weekly";
  return "unknown";
}

function kimiUsageWindow(name, detail) {
  if (!detail || typeof detail !== "object") return null;
  const limit = Number(detail.limit);
  // 重置后上游会省略 used（只剩 limit + remaining），用 limit-remaining 推导。
  let used = Number(detail.used);
  if (!Number.isFinite(used)) {
    const remaining = Number(detail.remaining);
    used = Number.isFinite(remaining) && Number.isFinite(limit) ? limit - remaining : NaN;
  }
  if (!Number.isFinite(used) || !Number.isFinite(limit) || limit <= 0) return null;
  return {
    name,
    usedPercent: Math.max(0, Math.min(100, Math.round((used / limit) * 100))),
    resetsAt: typeof detail.resetTime === "string" ? detail.resetTime : null,
    limitWindowSeconds: null,
  };
}

/**
 * Adapt the /usages payload. Semantics mirror the CLI's /usage panel:
 * - `limits[]` are the short windows (e.g. 300 minutes -> "5h");
 * - top-level `usage` is the weekly quota (the CLI defaults its window to
 *   1 week when the payload omits it).
 */
function adaptKimiUsage(body) {
  const windows = [];
  const limits = body && Array.isArray(body.limits) ? body.limits : [];
  for (const item of limits) {
    const w = kimiUsageWindow(kimiWindowName(item && item.window), item && item.detail);
    if (w) windows.push(w);
  }
  if (body && body.usage) {
    const w = kimiUsageWindow("weekly", body.usage);
    if (w) windows.push(w);
  }
  return windows;
}

function kimiPlanName(body) {
  const level = body && body.user && body.user.membership && body.user.membership.level;
  if (typeof level !== "string" || level.length === 0) return null;
  const known = {
    LEVEL_FREE: "Free",
    LEVEL_BASIC: "Basic",
    LEVEL_INTERMEDIATE: "Intermediate",
    LEVEL_ADVANCED: "Advanced",
    LEVEL_ULTIMATE: "Ultimate",
  };
  if (known[level]) return known[level];
  if (level.startsWith("LEVEL_")) {
    const rest = level.slice(6).toLowerCase();
    return rest.charAt(0).toUpperCase() + rest.slice(1);
  }
  return level;
}

export async function queryKimi(ctx, config, timeoutMs) {
  const stored = await readKimiCredentials();
  if (!stored) {
    return { status: "not-configured", keyConfigured: false, error: "no-credentials", plan: null, windows: [] };
  }
  let creds = stored.creds;
  if (kimiTokenExpired(creds)) {
    if (config.allowKimiOAuthRefresh !== true) {
      return { status: "error", keyConfigured: true, error: "oauth-refresh-disabled", plan: null, windows: [] };
    }
    const refreshed = await refreshKimiCredentials(stored, config, timeoutMs);
    if (!refreshed.ok) {
      const loginExpired = refreshed.error === "login-expired";
      return {
        status: loginExpired ? "not-configured" : "error",
        keyConfigured: false,
        error: refreshed.error,
        plan: null,
        windows: [],
      };
    }
    creds = refreshed.creds;
  }
  try {
    const r = await fetchJson(
      `${String(config.kimiBaseUrl || DEFAULT_KIMI_BASE_URL).replace(/\/+$/, "")}/usages`,
      { headers: { Authorization: `Bearer ${creds.access_token}`, Accept: "application/json" } },
      timeoutMs,
    );
    if (r.status === 401) {
      return { status: "error", keyConfigured: true, error: "unauthorized", plan: null, windows: [] };
    }
    if (!r.ok) {
      return { status: "error", keyConfigured: true, error: r.status ? `http-${r.status}` : "too-large", plan: null, windows: [] };
    }
    const body = r.body;
    return {
      status: "ok",
      keyConfigured: true,
      error: null,
      plan: safeLabel(kimiPlanName(body)),
      windows: adaptKimiUsage(body),
    };
  } catch {
    return { status: "error", keyConfigured: true, error: "network", plan: null, windows: [] };
  }
}

// ---------------------------------------------------------------------------
// The plugin: a TypertRemoteService that also registers the model tool
// ---------------------------------------------------------------------------

function normalizeCodex(r) {
  if (r.kind === "not-installed") return { status: "not-installed", error: null, plan: null, windows: [] };
  if (r.kind === "error") return { status: "error", error: r.error, plan: null, windows: [] };
  return { status: "ok", error: null, plan: r.plan, windows: r.windows };
}

// ---------------------------------------------------------------------------
// 格式转换层：把各 provider 原始数据归一化为统一展示格式。
// - 订阅制 (kind: "subscription")：windows[]，每窗口含 usedPercent /
//   remainingPercent / resetsAt，前端渲染分时间进度条与剩余用量。
// - 余额制 (kind: "balance")：balances[]，每币种含 remainingAmount 数值与
//   字符串明细，前端渲染剩余金额。
// 所有字段均为 JSON 安全标量；任何 provider 失败只影响自身，不影响整体。
// ---------------------------------------------------------------------------

function toSubscriptionWindows(rawWindows) {
  return (rawWindows || []).map((w) => {
    const used = w && typeof w.usedPercent === "number" ? w.usedPercent : null;
    return {
      name: w && typeof w.name === "string" ? w.name : "unknown",
      usedPercent: used,
      remainingPercent: used === null ? null : Math.max(0, Math.min(100, 100 - used)),
      resetsAt: w ? safeLabel(w.resetsAt, 40) : null,
      limitWindowSeconds:
        w && typeof w.limitWindowSeconds === "number" ? w.limitWindowSeconds : null,
    };
  });
}

function toBalanceInfos(rawBalances) {
  return (rawBalances || []).map((b) => {
    const total = typeof b.totalBalance === "string" ? b.totalBalance : null;
    const num = total === null ? NaN : Number(total);
    return {
      // null = unknown currency (302.AI returns none); the client shows the
      // number bare instead of a "?" placeholder.
      currency: typeof b.currency === "string" ? b.currency : null,
      totalBalance: total,
      grantedBalance: typeof b.grantedBalance === "string" ? b.grantedBalance : null,
      toppedUpBalance: typeof b.toppedUpBalance === "string" ? b.toppedUpBalance : null,
      remainingAmount: Number.isFinite(num) ? num : null,
    };
  });
}

/** 面向模型/终端的人类可读摘要（工具 render 使用；不包含任何密钥）。 */
export function summarizeResult(result) {
  const lines = [];
  const p = (result && result.providers) || {};
  const sub = (label, prov) => {
    if (!prov) return;
    if (prov.status !== "ok") {
      lines.push(`${label}: ${prov.status}${prov.error ? ` (${prov.error})` : ""}`);
      return;
    }
    const parts = (prov.windows || []).map(
      (w) =>
        `${w.name} 已用 ${w.usedPercent ?? "?"}%，剩余 ${w.remainingPercent ?? "?"}%` +
        (w.resetsAt ? `，${w.resetsAt} 重置` : ""),
    );
    lines.push(`${label}${prov.plan ? ` (${prov.plan})` : ""}: ${parts.join("；") || "无窗口数据"}`);
  };
  const bal = (label, prov) => {
    if (!prov) return;
    if (prov.status !== "ok") {
      lines.push(`${label}: ${prov.status}${prov.error ? ` (${prov.error})` : ""}`);
      return;
    }
    const parts = (prov.balances || []).map(
      (b) =>
        `${b.currency ? b.currency + " " : ""}${b.totalBalance ?? "?"}` +
        (b.grantedBalance == null && b.toppedUpBalance == null
          ? ""
          : `（充值 ${b.toppedUpBalance ?? "?"} / 赠金 ${b.grantedBalance ?? "?"}）`),
    );
    lines.push(`${label}: ${parts.join("；") || "无余额数据"}`);
  };
  sub("Codex", p.codex);
  sub("Kimi", p.kimi);
  sub("GLM Coding Plan", p.glm);
  bal("DeepSeek", p.deepseek);
  bal("302.AI", p.ai302);
  // MiniMax 跟随 key 类型：按量 key 是钱包余额，订阅 key 是套餐额度窗口。
  if (p.minimax?.kind === "subscription") sub("MiniMax", p.minimax);
  else bal("MiniMax", p.minimax);
  sub("OpenCode Go", p.opencodeGo);
  return lines.join("\n");
}

// 每个 provider 的完整结果形状——查询结果、失败兜底、"skipped" 填充共用
// 这一份默认（Typert 边界校验要求所有 provider 键始终存在）。
const PROVIDER_DEFAULTS = {
  codex: { kind: "subscription", status: "skipped", error: null, plan: null, windows: [] },
  kimi: { kind: "subscription", status: "skipped", keyConfigured: false, error: null, plan: null, windows: [] },
  glm: { kind: "subscription", status: "skipped", keyConfigured: false, error: null, plan: null, windows: [] },
  deepseek: { kind: "balance", status: "skipped", keyConfigured: false, error: null, available: null, balances: [] },
  ai302: { kind: "balance", status: "skipped", keyConfigured: false, error: null, available: null, balances: [] },
  minimax: { kind: "balance", status: "skipped", keyConfigured: false, error: null, available: null, balances: [] },
  opencodeGo: { kind: "subscription", status: "skipped", keyConfigured: false, error: null, plan: null, windows: [] },
};

function selectProviders(filter, invocation) {
  filter ??= PROVIDER_NAMES;
  if (!Array.isArray(filter) || filter.some((name) => !PROVIDER_NAMES.includes(name))) {
    throw new TypeError("Invalid quota provider filter");
  }
  // The subscription route is owner-only. Enforce that before sharing either
  // an in-flight request or an already cached snapshot with a Remote caller.
  const owner = !invocation || invocation.peer?.principal?.kind === "owner";
  return PROVIDER_NAMES.filter((name) => filter.includes(name) && (name !== "codex" || owner));
}

export class AiQuotaGateway extends TypertRemoteService {
  static inject = ["tools"];
  static Config = Config;

  constructor(ctx, config) {
    super(ctx, "aiQuota");
    this.config = config ?? {};
    this._cache = new Map();    // provider -> { value, fetchedAt }
    this._inflight = new Map(); // provider-scoped deduplication, never expands a filter
    this._disposed = false;

    const intervalMs = this.config.refreshIntervalMs ?? 0;
    const pollingProviders = selectProviders(this.config.autoPollingProviders ?? []);
    ctx.effect(() => {
      let timer;
      if (this.config.enabled === true && this.config.autoPolling === true &&
          Number.isFinite(intervalMs) && intervalMs >= 1000 && intervalMs <= 2147483647 &&
          pollingProviders.length > 0) {
        timer = setInterval(() => {
          if (this.config.autoPolling !== true) return;
          return this.refresh(pollingProviders).catch(() => {});
        }, intervalMs);
        timer.unref?.();
      }
      // No credential-service injection or initial tick: loading is inert.
      return () => {
        this._disposed = true;
        if (timer) clearInterval(timer);
      };
    });

    const self = this;
    const timeoutMs = this.config.timeoutMs || DEFAULT_TIMEOUT_MS;
    ctx.tools.register(
      defineTool({
        name: "query_ai_quota",
        description:
          "Query the user's AI subscription balances and usage. Codex (quota windows for the active DSH subscription or local CLI), Kimi Code (quota windows via the CLI's OAuth login state), GLM Coding Plan from Z.AI / 智谱 (5-hour token cycle, weekly quota, monthly MCP budget), DeepSeek API balance, 302.AI balance, MiniMax (API wallet balance for a pay-as-you-go key, M Plan quota windows for a subscription key), and OpenCode Go plan usage. Returns per-provider status, usage percentages, reset times, and balances. Never returns API keys. Providers with no key or missing CLI report a clear status instead of failing the whole query.",
        parameters: {
          providers: {
            type: "array",
            items: { type: "string", enum: ["codex", "kimi", "glm", "deepseek", "ai302", "minimax", "opencodeGo"] },
            description: "Optional: only query these providers. Defaults to all seven.",
          },
        },
        output: {
          schema: { type: "object", additionalProperties: true },
          render: (_args, value) => [{ type: "text", text: summarizeResult(value) }],
        },
        timeoutMs: Math.max(timeoutMs * 2, 30000),
        async execute(args) {
          return self.refresh(args?.providers);
        },
      }),
    );
  }

  /**
   * Cache-only Remote read, plus one narrow self-heal (see
   * {@link AiQuotaGateway#_healKimiVerdict}).
   */
  async query(filter) {
    const want = selectProviders(filter, this.ctx.invocation);
    await this._healKimiVerdict(want);
    return this._view(want);
  }

  /**
   * "oauth-refresh-disabled" is a LOCAL verdict about a ~15-minute token that
   * the kimi CLI rotates by itself. Serving it for the cache's lifetime reports
   * a perfectly healthy login as dead until someone clicks refresh, so a cache
   * read re-checks the credential file first: while the token is still expired
   * the verdict stands and nothing leaves the machine, and only once that file
   * proves the token is back does the provider get queried for real.
   */
  async _healKimiVerdict(want) {
    if (this.config.enabled !== true || this._disposed) return;
    const stale = want.filter((name) => this._cache.get(name)?.value?.error === "oauth-refresh-disabled");
    if (stale.length === 0) return;
    if (!(await kimiTokenUsable())) return;
    await Promise.all(stale.map((name) => this._refreshProvider(name)));
  }

  /** Explicit manual/tool refresh (or explicitly opted-in host polling). */
  async refresh(filter) {
    const want = selectProviders(filter, this.ctx.invocation);
    if (this.config.enabled !== true || this._disposed) return this._view(want);
    await Promise.all(want.map((name) => this._refreshProvider(name)));
    return this._view(want);
  }

  _refreshProvider(name) {
    if (!this._inflight.has(name)) {
      const pending = this._queryAll([name])
        .then((result) => {
          if (!this._disposed) this._cache.set(name, {
            value: result.providers[name], fetchedAt: result.fetchedAt,
          });
        })
        .finally(() => this._inflight.delete(name));
      this._inflight.set(name, pending);
    }
    return this._inflight.get(name);
  }

  _view(want) {
    const providers = {};
    const timestamps = [];
    for (const name of PROVIDER_NAMES) {
      const selected = want.includes(name);
      const disabled = this.config.enabled !== true || this._disposed;
      const record = selected && !disabled ? this._cache.get(name) : null;
      providers[name] = record ? record.value : {
        ...PROVIDER_DEFAULTS[name],
        ...(selected && disabled ? { status: "disabled", error: "plugin-disabled" } : {}),
      };
      if (record) timestamps.push(record.fetchedAt);
    }
    // Partial refreshes must not pretend that older providers were refreshed.
    // Empty string denotes no fetched snapshot, not "just queried".
    return { fetchedAt: timestamps.sort()[0] || "", providers };
  }

  async _queryAll(filter) {
    const timeoutMs = this.config.timeoutMs || DEFAULT_TIMEOUT_MS;
    const ALL = PROVIDER_NAMES;
    const want = selectProviders(filter, this.ctx.invocation);
    if (this.config.enabled !== true || this._disposed) return this._view(want);
    const tasks = [];
    for (const name of want) {
      if (name === "codex") tasks.push(["codex", queryCodex(this.ctx, this.config, timeoutMs)]);
      else if (name === "kimi") tasks.push(["kimi", queryKimi(this.ctx, this.config, timeoutMs)]);
      else if (name === "glm") tasks.push(["glm", queryGlm(this.ctx, this.config, timeoutMs)]);
      else if (name === "deepseek") tasks.push(["deepseek", queryDeepSeek(this.ctx, this.config, timeoutMs)]);
      else if (name === "ai302") tasks.push(["ai302", query302AI(this.ctx, this.config, timeoutMs)]);
      else if (name === "minimax") tasks.push(["minimax", queryMiniMax(this.ctx, this.config, timeoutMs)]);
      else tasks.push(["opencodeGo", queryOpencodeGo(this.ctx, this.config, timeoutMs)]);
    }

    const settled = await Promise.allSettled(tasks.map(([, p]) => p));
    const providers = {};
    settled.forEach((outcome, i) => {
      const name = tasks[i][0];
      const base = PROVIDER_DEFAULTS[name];
      const ok = outcome.status === "fulfilled" && outcome.value;
      const raw = ok ? outcome.value : { status: "error", error: "internal" };
      if (name === "codex") {
        const c = ok ? normalizeCodex(raw) : raw;
        providers.codex = { ...base, status: c.status, error: c.error, plan: c.plan ?? null, windows: toSubscriptionWindows(c.windows) };
      } else if (name === "kimi") {
        providers.kimi = { ...base, status: raw.status, keyConfigured: raw.keyConfigured ?? false, error: raw.error, plan: raw.plan ?? null, windows: toSubscriptionWindows(raw.windows) };
      } else if (name === "glm") {
        providers.glm = { ...base, status: raw.status, keyConfigured: raw.keyConfigured ?? false, error: raw.error, plan: raw.plan ?? null, windows: toSubscriptionWindows(raw.windows) };
      } else if (name === "deepseek") {
        providers.deepseek = { ...base, status: raw.status, keyConfigured: raw.keyConfigured ?? false, error: raw.error, available: raw.available ?? null, balances: toBalanceInfos(raw.balances) };
      } else if (name === "ai302") {
        providers.ai302 = { ...base, status: raw.status, keyConfigured: raw.keyConfigured ?? false, error: raw.error, available: raw.available ?? null, balances: toBalanceInfos(raw.balances) };
      } else if (name === "minimax") {
        providers.minimax = raw.kind === "subscription"
          ? {
              kind: "subscription", status: raw.status, keyConfigured: raw.keyConfigured ?? false,
              error: raw.error, plan: raw.plan ?? null, windows: toSubscriptionWindows(raw.windows),
            }
          : { ...base, status: raw.status, keyConfigured: raw.keyConfigured ?? false, error: raw.error, available: raw.available ?? null, balances: toBalanceInfos(raw.balances) };
      } else {
        providers.opencodeGo = { ...base, status: raw.status, keyConfigured: raw.keyConfigured ?? false, error: raw.error, plan: raw.plan ?? null, windows: toSubscriptionWindows(raw.windows) };
      }
    });
    // 未请求的 provider 以默认形状（status: "skipped"）填充。
    for (const name of ALL) {
      if (providers[name] === undefined) providers[name] = { ...PROVIDER_DEFAULTS[name] };
    }
    return { fetchedAt: new Date().toISOString(), providers };
  }
}

// The loader applies a package's DEFAULT export as the plugin (function,
// class, or object with `apply`). The class is a Cordis Service plugin:
// cordis instantiates it with (ctx, config) after resolving `inject`.
export default AiQuotaGateway;
