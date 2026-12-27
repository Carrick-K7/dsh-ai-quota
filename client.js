// Client half of the dsh-ai-quota plugin.
// Hand-written browser bundle in the lazy-CJS format the client module loader
// expects: it only REGISTERS the factory; the body runs at materialization.
// It mounts the aiQuota Remote, registers a settings.section sidebar entry
// ("AI Quota"), and renders the unified-format usage page:
//   - subscription providers (Codex / OpenCode Go): one compact meter row per
//     quota window — label, slim usage bar, used %, relative reset time
//   - balance provider (DeepSeek): remaining amount + granted/topped-up split
// The composer chip resolves its quota provider from the selected DSH provider
// ROUTE (never the model id); see resolveQuotaProvider below.
window.__ModuleLoader__.load({
  id: "dsh-ai-quota",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
    const React = require("react");

    const NS = "settings.aiQuota";
    const inject = ["slots", "locale", "remote"];

    const zh = {
      nav: "AI 额度",
      title: "AI 额度",
      loading: "查询中…",
      refresh: "刷新",
      updatedAt: "更新于 {time}",
      unknown: "未知",
      providerCodex: "Codex",
      providerKimi: "Kimi",
      providerGlm: "GLM Coding Plan",
      providerDeepseek: "DeepSeek",
      providerAi302: "302.AI",
      providerMinimax: "MiniMax",
      providerOpencodeGo: "OpenCode Go",
      statusNotConfigured: "未配置 API Key",
      statusNotInstalled: "请登录 DSH 的 Codex 订阅，或安装并登录 Codex CLI。",
      codexSubscriptionLogin: "请在「设置 → Codex 订阅」重新登录，然后刷新额度。",
      codexCliLogin: "Codex CLI 登录已失效。请在运行 DSH 的机器上执行 codex login，然后刷新额度。",
      statusError: "查询失败",
      pluginDisabled: "额度查询已禁用；需在插件配置中显式设置 enabled: true 后手动刷新。",
      // 登录态（refresh token）没坏，只是 15 分钟的访问令牌到期而刷新被关掉：
      // 说成「登录态过期」会让人去重新登录，方向完全错了。
      oauthRefreshDisabled: "Kimi 访问令牌已过期（约 15 分钟有效期），自动刷新默认关闭（allowKimiOAuthRefresh: false）；CLI 登录态本身仍有效 —— 运行一次 kimi，或开启该选项后点刷新即可。",
      noApiKeyDeepseek: "未找到 DeepSeek API Key（默认环境变量 DEEPSEEK_API_KEY，可在插件配置中改环境变量名）。",
      noApiKey302: "未找到 302.AI API Key（默认 DSH 凭据 AI_302_API_KEY，可在插件配置中改环境变量名）。",
      noApiKeyMinimax: "未找到 MiniMax API Key（默认 DSH 凭据 MINIMAX_API_KEY，也兼容 MINIMAX_API_API_KEY；可在插件配置中改凭据名）。",
      noApiKeyOpencode: "未找到 OpenCode Go API Key（默认环境变量 OPENCODE_GO_API_KEY，或 ~/.local/share/opencode/auth.json 的 opencode-go 条目）。",
      noApiKeyGlm: "未找到 GLM Coding Plan API Key（默认 DSH 凭据 ZAI_CODING_CN_API_KEY，可在插件配置中改凭据名）。",
      noCredentialsKimi: "未找到 Kimi 登录态（~/.kimi-code/credentials/kimi-code.json），请先运行 kimi login。",
      loginExpired: "Kimi 登录态已过期，请运行 kimi login 重新登录。",
      unauthorized: "API Key 无效或已过期。",
      network: "网络请求失败，请稍后重试。",
      httpError: "接口返回 HTTP {status}。",
      remainingShort: "剩余",
      resetInMin: "{n} 分钟后重置",
      resetInHour: "{n} 小时后重置",
      resetInDay: "{n} 天后重置",
      resetPassed: "已到重置时间",
      chipRefresh: "点击刷新",
      noWindowData: "无窗口数据",
      noBalanceData: "无余额数据",
      window5h: "5 小时",
      window7d: "7 天",
      windowRolling: "滚动",
      windowWeekly: "每周",
      windowMonthly: "每月",
      showSection: "显示的额度",
      hideHint: "关闭后隐藏「{name}」的额度",
      showHint: "打开后显示「{name}」的额度",
      showAll: "全部显示",
      back: "返回",
      justNow: "刚刚",
      agoMin: "{n} 分钟前",
      agoHour: "{n} 小时前",
      agoDay: "{n} 天前",
      settingsHint: "配置展示哪些 provider 的额度",
    };
    const en = {
      nav: "AI Quota",
      title: "AI Quota",
      loading: "Loading…",
      refresh: "Refresh",
      updatedAt: "Updated {time}",
      unknown: "unknown",
      providerCodex: "Codex",
      providerKimi: "Kimi",
      providerGlm: "GLM Coding Plan",
      providerDeepseek: "DeepSeek",
      providerAi302: "302.AI",
      providerMinimax: "MiniMax",
      providerOpencodeGo: "OpenCode Go",
      statusNotConfigured: "API key not configured",
      statusNotInstalled: "Sign in to Codex Subscription in DSH or install and sign in to the Codex CLI.",
      codexSubscriptionLogin: "Sign in again under Settings → Codex Subscription, then refresh your quota.",
      codexCliLogin: "Codex CLI login expired. Run codex login on the DSH host, then refresh your quota.",
      statusError: "Query failed",
      pluginDisabled: "Quota queries are disabled; explicitly set enabled: true in plugin config, then refresh manually.",
      // The login (refresh token) is fine — only the 15-minute access token lapsed
      // while refresh is switched off. "session expired" sends people to re-login.
      oauthRefreshDisabled: "Kimi's access token expired (≈15 min lifetime) and automatic refresh is off by default (allowKimiOAuthRefresh: false); the CLI login itself is still valid — run the kimi CLI once, or enable the option and refresh.",
      noApiKeyDeepseek: "No DeepSeek API key found (default env var DEEPSEEK_API_KEY; rename via plugin config).",
      noApiKey302: "No 302.AI API key found (DSH credential AI_302_API_KEY; rename via plugin config).",
      noApiKeyMinimax: "No MiniMax API key found (default DSH credential MINIMAX_API_KEY; MINIMAX_API_API_KEY is also supported; rename via plugin config).",
      noApiKeyOpencode: "No OpenCode Go API key found (default env var OPENCODE_GO_API_KEY, or the opencode-go entry in ~/.local/share/opencode/auth.json).",
      noApiKeyGlm: "No GLM Coding Plan API key found (DSH credential ZAI_CODING_CN_API_KEY; rename via plugin config).",
      noCredentialsKimi: "No Kimi login state found (~/.kimi-code/credentials/kimi-code.json); run kimi login first.",
      loginExpired: "Kimi login expired; run kimi login to sign in again.",
      unauthorized: "API key is invalid or expired.",
      network: "Network request failed, try again later.",
      httpError: "HTTP {status} from the endpoint.",
      remainingShort: "left",
      resetInMin: "resets in {n} min",
      resetInHour: "resets in {n} h",
      resetInDay: "resets in {n} d",
      resetPassed: "reset time passed",
      noWindowData: "no window data",
      noBalanceData: "no balance data",
      window5h: "5h",
      window7d: "7d",
      windowRolling: "rolling",
      windowWeekly: "weekly",
      windowMonthly: "monthly",
      chipRefresh: "Click to refresh",
      showSection: "Shown readouts",
      hideHint: "Turn off to hide {name}",
      showHint: "Turn on to show {name}",
      showAll: "Show all",
      back: "Back",
      justNow: "just now",
      agoMin: "{n} min ago",
      agoHour: "{n} h ago",
      agoDay: "{n} d ago",
      settingsHint: "Choose which providers' quotas are shown",
    };

    // 0.1.7 strict codecs materialize a schema via create(), not schema.
    const providersFilterSchema = {
      parse(value) {
        if (value == null) return value;
        const names = ["codex", "kimi", "glm", "deepseek", "ai302", "minimax", "opencodeGo"];
        if (!Array.isArray(value) || value.some((name) => !names.includes(name))) {
          throw new TypeError("Invalid quota provider filter");
        }
        return value;
      },
    };
    const resultSchema = {
      parse(value) {
        const fail = () => { throw new TypeError("Invalid quota result"); };
        const scalar = (v, type) => v === null || (typeof v === type && (type !== "number" || Number.isFinite(v)));
        if (!value || typeof value.fetchedAt !== "string" || !value.providers) fail();
        for (const name of ["codex", "kimi", "glm", "deepseek", "ai302", "minimax", "opencodeGo"]) {
          const p = value.providers[name];
          if (!p || typeof p.kind !== "string" || typeof p.status !== "string" || !scalar(p.error, "string")) fail();
          if (name !== "codex" && typeof p.keyConfigured !== "boolean") fail();
          // MiniMax follows its key: a pay-as-you-go key yields a wallet balance,
          // an M Plan key yields quota windows.
          const balanceShape = name === "deepseek" || name === "ai302" || (name === "minimax" && p.kind === "balance");
          if (balanceShape) {
            if (!scalar(p.available, "boolean") || !Array.isArray(p.balances)) fail();
            for (const b of p.balances) {
              if (!b || !["currency", "totalBalance", "grantedBalance", "toppedUpBalance"].every((key) => scalar(b[key], "string")) || !scalar(b.remainingAmount, "number")) fail();
            }
          } else {
            if (!scalar(p.plan, "string") || !Array.isArray(p.windows)) fail();
            for (const w of p.windows) {
              if (w === null) continue;
              if (!w || typeof w.name !== "string" || !scalar(w.resetsAt, "string") || !["usedPercent", "remainingPercent", "limitWindowSeconds"].every((key) => scalar(w[key], "number"))) fail();
            }
          }
        }
        return value;
      },
    };
    const TYPERT_REMOTE = {
      package: "dsh-ai-quota",
      descriptors: [
        {
          id: "dsh-ai-quota#aiQuota/query",
          service: "aiQuota",
          namespace: "aiQuota",
          method: "query",
          invocation: { kind: "direct" },
          parameters: [
            {
              name: "filter",
              wire: "filter",
              source: "json",
              acceptsUndefined: true,
              codec: {
                mode: "strict",
                typeSymbol: "dsh-ai-quota#ProvidersFilter",
                create: () => providersFilterSchema,
              },
            },
          ],
          result: {
            mode: "strict",
            typeSymbol: "dsh-ai-quota#AiQuotaResult",
            create: () => resultSchema,
          },
        },
        {
          id: "dsh-ai-quota#aiQuota/refresh",
          service: "aiQuota",
          namespace: "aiQuota",
          method: "refresh",
          invocation: { kind: "direct" },
          parameters: [
            {
              name: "filter",
              wire: "filter",
              source: "json",
              acceptsUndefined: true,
              codec: {
                mode: "strict",
                typeSymbol: "dsh-ai-quota#ProvidersFilter",
                create: () => providersFilterSchema,
              },
            },
          ],
          result: {
            mode: "strict",
            typeSymbol: "dsh-ai-quota#AiQuotaResult",
            create: () => resultSchema,
          },
        },
      ],
    };

    // ---- design tokens -------------------------------------------------
    // One slim list, hairline separators, no cards. Usage bars use a solid
    // severity color (emerald → amber → red) instead of a full-width
    // gradient: the color answers "should I worry" at a glance.
    //
    // Every color is a CSS variable with the shipped value as its fallback,
    // so a skin can repaint the readouts without touching the code: when the
    // miku skin is detected the module sets [data-dsh-aq-miku] on <html> and
    // the stylesheet below swaps in soft Hatsune teals.
    const COLOR_OK = "var(--dsh-aq-ok, #10b981)";
    const COLOR_WARN = "var(--dsh-aq-warn, #f59e0b)";
    const COLOR_CRIT = "var(--dsh-aq-crit, #ef4444)";
    const MUTED = "var(--dsw-alias-label-tertiary)";
    const styles = {
      wrap: { maxWidth: 680, display: "flex", flexDirection: "column", gap: 10, padding: "4px 0" },
      head: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, padding: "0 2px" },
      title: { fontSize: 16, fontWeight: 600, margin: 0, letterSpacing: "-.01em" },
      headRight: { display: "flex", alignItems: "center", gap: 8 },
      updated: { color: MUTED, fontSize: 13, margin: 0 },
      list: { border: "1px solid var(--dsw-alias-border-l2)", borderRadius: 12, padding: "2px 16px", background: "var(--dsw-alias-bg-layer-3)" },
      provider: { padding: "12px 0", display: "flex", flexDirection: "column", gap: 8 },
      providerDivider: { borderTop: "1px solid var(--dsw-alias-border-l1)" },
      providerHead: { display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10 },
      providerName: { fontSize: 14, fontWeight: 600, margin: 0, display: "flex", alignItems: "center", gap: 7 },
      statusDot: { width: 7, height: 7, borderRadius: "50%", display: "inline-block", flex: "none" },
      windowRow: { display: "grid", gridTemplateColumns: "minmax(40px, max-content) minmax(60px, 1fr) auto", alignItems: "center", gap: 12, minHeight: 20 },
      windowLabel: { fontSize: 13, color: "var(--dsw-alias-label-secondary)", maxWidth: 160, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
      barTrack: { height: 5, borderRadius: 999, background: "var(--dsw-alias-bg-layer-1)", border: "1px solid var(--dsw-alias-border-l2)", boxSizing: "border-box", overflow: "hidden" },
      windowStat: { fontSize: 13, margin: 0, display: "flex", alignItems: "baseline", gap: 6, whiteSpace: "nowrap" },
      windowPct: { fontWeight: 600, fontSize: 13, minWidth: 34, textAlign: "right", display: "inline-block" },
      windowReset: { color: MUTED },
      hint: { color: MUTED, fontSize: 13, lineHeight: 1.6, margin: 0 },
      error: { color: "var(--dsw-alias-state-error-primary)", fontSize: 13, lineHeight: 1.6, margin: 0 },
      amount: { fontSize: 16, fontWeight: 700, margin: 0, letterSpacing: "-.01em", color: "var(--dsh-aq-accent, var(--dsw-alias-label-primary))", whiteSpace: "nowrap" },
      chipName: { color: "var(--dsh-aq-name, var(--dsw-alias-label-secondary))", fontWeight: 600 },
      chipValue: { fontWeight: 600, color: "var(--dsh-aq-accent, var(--dsw-alias-label-primary))" },
      chipSeg: { display: "inline-flex", alignItems: "center", gap: 6 },
      chipSegLabel: { color: "var(--dsh-aq-label, " + MUTED + ")" },
      chipSegReset: { color: "var(--dsh-aq-label, " + MUTED + ")" },
      chipMiniTrack: { display: "inline-block", width: 44, height: 4, borderRadius: 999, border: "1px solid var(--dsh-aq-track-border, var(--dsw-alias-border-l2))", boxSizing: "border-box", background: "var(--dsh-aq-track, var(--dsw-alias-bg-layer-1))", overflow: "hidden" },
      chipMiniFill: { display: "block", height: "100%", borderRadius: 999 },
      skelBar: { display: "inline-block", width: 44, height: 4, borderRadius: 999, background: "var(--dsw-alias-border-l2)" },
      skelText: { display: "inline-block", width: 68, height: 9, borderRadius: 5, background: "var(--dsw-alias-border-l2)" },
      skelName: { display: "inline-block", width: 36, height: 9, borderRadius: 5, background: "var(--dsw-alias-border-l2)" },
      // ---- the embedded settings page ----
      subPage: { display: "flex", flexDirection: "column", gap: 10 },
      subHead: { display: "flex", alignItems: "center", gap: 10 },
      subTitle: { fontSize: 14, fontWeight: 600, margin: 0 },
      settingsList: { border: "1px solid var(--dsw-alias-border-l2)", borderRadius: 12, background: "var(--dsw-alias-bg-layer-3)", overflow: "hidden" },
      settingRow: { display: "flex", alignItems: "center", gap: 12, padding: "11px 14px" },
      settingText: { flex: 1, display: "flex", flexDirection: "column", gap: 2, minWidth: 0 },
      settingName: { fontSize: 13, fontWeight: 600 },
      settingNote: { fontSize: 11, color: MUTED },
      subFoot: { display: "flex", justifyContent: "flex-end" },
    };

    // Class-based bits (hover / spin) that inline styles cannot express.
    const STYLE_TAG_ID = "dsh-ai-quota-styles";
    function ensureStyleTag() {
      if (typeof document === "undefined" || document.getElementById(STYLE_TAG_ID)) return;
      const el = document.createElement("style");
      el.id = STYLE_TAG_ID;
      el.textContent = [
        ".dsh-ab-refresh{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;padding:0;transition:background .15s ease,color .15s ease}",
        ".dsh-ab-refresh:hover{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)}",
        ".dsh-ab-refresh svg{display:block}",
        ".dsh-ab-refresh.spinning svg{animation:dsh-ab-spin .9s linear infinite}",
        "@keyframes dsh-ab-spin{to{transform:rotate(360deg)}}",
        ".dsh-ab-chip{display:inline-flex;align-items:baseline;gap:5px;font-size:12px;line-height:20px;cursor:pointer;user-select:none;white-space:nowrap;padding:0 2px;border-radius:6px}",
        ".dsh-ab-chip:hover{background:var(--dsh-aq-hover, var(--dsw-alias-bg-layer-1))}",
        // Miku skin palette: opt-in Hatsune teals. The [data-dsh-aq-miku]
        // flag lands on <html> only while dsk-miku-skin is loaded, and the
        // dark block keys off the skin's own body[data-ds-dark-theme] theme
        // attribute — so without the skin every readout keeps its shipped
        // emerald/amber/red severity colors.
        "[data-dsh-aq-miku]{--dsh-aq-ok:#22a39b;--dsh-aq-accent:#15847e;--dsh-aq-name:#2f9d94;--dsh-aq-label:#5b7874;--dsh-aq-track:rgba(34,163,155,.14);--dsh-aq-track-border:rgba(34,163,155,.24);--dsh-aq-hover:rgba(34,163,155,.08)}",
        "[data-dsh-aq-miku] body[data-ds-dark-theme]{--dsh-aq-ok:#39c5bb;--dsh-aq-accent:#6ed6ce;--dsh-aq-name:#39c5bb;--dsh-aq-label:#7a9a96;--dsh-aq-track:rgba(57,197,187,.16);--dsh-aq-track-border:rgba(57,197,187,.26);--dsh-aq-hover:rgba(57,197,187,.10)}",
        ".dsh-ab-skel{animation:dsh-ab-pulse 1.3s ease-in-out infinite}",
        "@keyframes dsh-ab-pulse{0%,100%{opacity:.35}50%{opacity:.85}}",
        // Per-provider visibility switches: a pill per provider, filled when the
        // readout is shown, dashed when the user hid it, dotted + faded when the
        // host never detected anything to show.
        ".dsh-ab-gear{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;padding:0;transition:background .15s ease,color .15s ease}",
        ".dsh-ab-gear:hover{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)}",
        ".dsh-ab-gear svg{display:block}",
        ".dsh-ab-back{display:inline-flex;align-items:center;gap:5px;font-size:12px;line-height:24px;height:26px;padding:0 9px 0 7px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;transition:background .15s ease,color .15s ease}",
        ".dsh-ab-back:hover{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)}",
        // A real switch, the shape a settings row promises.
        ".dsh-ab-switch{position:relative;flex:none;width:36px;height:20px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);cursor:pointer;padding:0;transition:background .15s ease,border-color .15s ease}",
        ".dsh-ab-switch.on{background:var(--dsh-aq-ok, #10b981);border-color:transparent}",
        ".dsh-ab-switch:disabled{opacity:.4;cursor:default}",
        ".dsh-ab-switch-knob{position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.25);transition:transform .15s ease}",
        ".dsh-ab-switch.on .dsh-ab-switch-knob{transform:translateX(16px)}",
        ".dsh-ab-visreset{font-size:12px;line-height:22px;color:var(--dsw-alias-label-tertiary);background:none;border:none;cursor:pointer;padding:0 2px;text-decoration:underline}",
        ".dsh-ab-visreset:hover{color:var(--dsw-alias-label-primary)}",
        // Hero fallback placement: the hero composer is a flex column where the
        // token heatmap's root uses order:99 to drop below the input card. The
        // seat and each [data-slot-item] wrapper are display:contents, so the
        // chip is a direct flex item in layout but NOT a direct DOM child of
        // the seat. Match through those wrappers: order:50 lands it between
        // card and heatmap, and align-self:center keeps its horizontal axis.
        '[data-slot="conversation.input.dock"] .dsh-ab-chip{order:50;align-self:center}',
        // Session placement: conversation.composer.dock is a single centered
        // row of native readouts (session stats + context meter). The chip
        // must not share that row — it reads as an overlap. When the chip is
        // present the dock wraps, and the chip takes the whole second row,
        // centred like the row above it. The seat and each [data-slot-item]
        // wrapper are display:contents, so the chip is a direct flex item in
        // layout but NOT a direct DOM child of the seat. Use a descendant
        // selector: a child combinator would silently miss the chip.
        'div:has(> [data-slot="conversation.composer.dock"]){flex-wrap:wrap;row-gap:2px}',
        '[data-slot="conversation.composer.dock"] .dsh-ab-chip{order:1;flex:0 0 100%;justify-content:center;margin-top:-2px}',
      ].join("\n");
      document.head.appendChild(el);
    }

    /**
     * Skin bridge: flag <html> while the miku skin's stylesheet is mounted, so
     * the CSS variable swap above applies. Pure CSS variable inheritance means
     * the repaint needs no React re-render, and the observer handles the skin
     * loading after this plugin (it is a separate client plugin).
     */
    const MIKU_ATTR = "data-dsh-aq-miku";
    function syncMikuSkin() {
      try {
        const on = !!document.querySelector('style[data-plugin-css^="dsk-miku-skin"], style[data-plugin="dsk-miku-skin"]');
        const root = document.documentElement;
        if (on !== root.hasAttribute(MIKU_ATTR)) root.toggleAttribute(MIKU_ATTR, on);
      } catch {
        /* ignore */
      }
    }
    function watchMikuSkin() {
      syncMikuSkin();
      if (typeof MutationObserver !== "function" || typeof document === "undefined") return () => {};
      const mo = new MutationObserver(syncMikuSkin);
      mo.observe(document.head, { childList: true, subtree: true });
      return () => mo.disconnect();
    }

    const RefreshIcon = () =>
      React.createElement("svg", { width: 13, height: 13, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round" },
        React.createElement("polyline", { points: "23 4 23 10 17 10" }),
        React.createElement("path", { d: "M20.49 15a9 9 0 1 1-2.12-9.36L23 10" })
      );

    const GearIcon = () =>
      React.createElement("svg", { width: 13, height: 13, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" },
        React.createElement("circle", { cx: 12, cy: 12, r: 3.1 }),
        React.createElement("path", { d: "M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 8.9 19.3a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.7 8.9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.54a1.7 1.7 0 0 0 1.03-1.56V3a2 2 0 1 1 4 0v.09A1.7 1.7 0 0 0 15.1 4.7a1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.46 9v.09A1.7 1.7 0 0 0 21 10.03H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1z" })
      );

    const BackIcon = () =>
      React.createElement("svg", { width: 13, height: 13, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round" },
        React.createElement("polyline", { points: "15 18 9 12 15 6" })
      );

    /** Severity band of a used-percentage: green < 70 ≤ amber < 90 ≤ red. */
    function usageLevel(used) {
      if (used === null) return "ok";
      if (used >= 90) return "crit";
      if (used >= 70) return "warn";
      return "ok";
    }

    /** Solid severity color for a used-percentage. */
    function usageColor(used) {
      const level = usageLevel(used);
      return level === "crit" ? COLOR_CRIT : level === "warn" ? COLOR_WARN : COLOR_OK;
    }

    /** The meter's hairline: neutral while healthy, the severity color once it warns. */
    function meterBorder(level) {
      if (level === "crit") return COLOR_CRIT;
      if (level === "warn") return COLOR_WARN;
      return "var(--dsh-aq-track-border, var(--dsw-alias-border-l2))";
    }

    /** "更新于 3 分钟前" — a snapshot's age is what matters, not the clock face. */
    function fmtUpdatedAt(iso, t, now) {
      if (!iso) return "";
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return "";
      const reference = typeof now === "number" ? now : Date.now();
      const mins = Math.floor((reference - d.getTime()) / 60000);
      if (!Number.isFinite(mins) || mins < 1) return t("updatedAt").replace("{time}", t("justNow"));
      if (mins < 60) return t("updatedAt").replace("{time}", t("agoMin").replace("{n}", String(mins)));
      const hours = Math.floor(mins / 60);
      if (hours < 24) return t("updatedAt").replace("{time}", t("agoHour").replace("{n}", String(hours)));
      return t("updatedAt").replace("{time}", t("agoDay").replace("{n}", String(Math.floor(hours / 24))));
    }

    /**
     * A clock that re-renders its component on an interval, so a relative
     * "updated" line keeps counting instead of freezing at its first render.
     */
    function useNow(intervalMs) {
      const [now, setNow] = React.useState(() => Date.now());
      React.useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), intervalMs);
        return () => clearInterval(timer);
      }, [intervalMs]);
      return now;
    }

    function fmtRelative(iso, t) {
      if (!iso) return t("unknown");
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return iso;
      const diffMs = d.getTime() - Date.now();
      if (diffMs <= 0) return t("resetPassed");
      const mins = Math.round(diffMs / 60000);
      if (mins < 60) return t("resetInMin").replace("{n}", String(mins));
      const hours = Math.round(mins / 60);
      if (hours < 24) return t("resetInHour").replace("{n}", String(hours));
      const days = Math.round(hours / 24);
      return t("resetInDay").replace("{n}", String(days));
    }

    function currencySymbol(currency) {
      const map = { CNY: "¥", USD: "$", EUR: "€", GBP: "£", JPY: "¥" };
      return map[currency] || (currency ? currency + " " : "");
    }

    function pct(value) {
      if (typeof value !== "number" || !Number.isFinite(value)) return null;
      return Math.max(0, Math.min(100, value));
    }

    function errorText(value, t, name) {
      const e = value.error || "";
      if (value.status === "disabled") return t("pluginDisabled");
      if (e === "codex-subscription-login-required") return t("codexSubscriptionLogin");
      if (e === "codex-cli-login-required") return t("codexCliLogin");
      if (e === "oauth-refresh-disabled") return t("oauthRefreshDisabled");
      if (value.status === "not-configured") {
        if (name === "deepseek") return t("noApiKeyDeepseek");
        if (name === "ai302") return t("noApiKey302");
        if (name === "minimax") return t("noApiKeyMinimax");
        if (name === "glm") return t("noApiKeyGlm");
        if (name === "kimi") return e === "login-expired" ? t("loginExpired") : t("noCredentialsKimi");
        return t("noApiKeyOpencode");
      }
      if (e === "login-expired") return t("loginExpired");
      if (e === "unauthorized") return t("unauthorized");
      if (e === "network") return t("network");
      if (e.indexOf("http-") === 0) return t("httpError").replace("{status}", e.slice(5));
      return e ? t("statusError") + " (" + e + ")" : t("statusError");
    }

    // ---- subscription body: one compact meter row per quota window -----
    function windowLabel(name, t) {
      return name === "5h" ? t("window5h") : name === "7d" ? t("window7d") : name === "rolling" ? t("windowRolling") : name === "weekly" ? t("windowWeekly") : name === "monthly" ? t("windowMonthly") : name;
    }

    function WindowRow(props) {
      const { w, t } = props;
      const used = pct(w.usedPercent);
      const left = pct(w.remainingPercent);
      const level = usageLevel(used);
      const color = usageColor(used);
      const label = windowLabel(w.name, t);
      const fill = {
        height: "100%",
        borderRadius: 999,
        width: (used === null ? 0 : used) + "%",
        background: color,
        transition: "width .25s ease",
      };
      const barTitle = left === null ? undefined : t("remainingShort") + " " + left + "%";
      return React.createElement("div", { style: styles.windowRow },
        React.createElement("span", { style: styles.windowLabel, title: label }, label),
        // The hairline follows the fill once the bar warns: a red bar in a
        // neutral grey outline reads as two different states at once.
        React.createElement("div", { style: { ...styles.barTrack, borderColor: meterBorder(level) }, title: barTitle },
          React.createElement("div", { style: fill })
        ),
        React.createElement("span", { style: styles.windowStat },
          React.createElement("b", { style: { ...styles.windowPct, color } }, used === null ? "—" : used + "%"),
          React.createElement("span", { style: styles.windowReset }, fmtRelative(w.resetsAt, t))
        )
      );
    }

    function SubscriptionBody(props) {
      const { value, t } = props;
      const windows = value.windows || [];
      if (windows.length === 0) {
        return React.createElement("p", { style: styles.hint }, t("noWindowData"));
      }
      return React.createElement("div", { style: { display: "flex", flexDirection: "column", gap: 7 } },
        windows.map((w, i) => React.createElement(WindowRow, { key: "w" + i, w, t }))
      );
    }

    // ---- balance body: just the remaining amount, nothing else --------
    function BalanceHead(props) {
      const { value } = props;
      const b = (value.balances || [])[0];
      if (!b || b.totalBalance === null || b.totalBalance === undefined) return null;
      return React.createElement("p", { style: styles.amount },
        React.createElement("span", { style: { fontSize: 13, fontWeight: 600, color: "var(--dsh-aq-name, var(--dsw-alias-label-secondary))", marginRight: 2 } }, currencySymbol(b.currency)),
        b.totalBalance
      );
    }

    function BalanceBody(props) {
      const { value, t } = props;
      const b = (value.balances || [])[0];
      if (!b || b.totalBalance === null || b.totalBalance === undefined) {
        return React.createElement("p", { style: styles.hint }, t("noBalanceData"));
      }
      return null; // the amount in the header says it all
    }

    // ---- provider block: name (+status dot only when abnormal), body ---
    function ProviderBlock(props) {
      const { name, title, value, t, headExtra, divider, children } = props;
      const ok = value.status === "ok";
      let body;
      if (value.status === "loading" || value.status === "skipped") {
        body = React.createElement("p", { style: styles.hint }, t("loading"));
      } else if (ok) {
        body = children;
      } else if (value.status === "not-configured" || value.status === "not-installed") {
        body = React.createElement("p", { style: styles.hint }, errorText(value, t, name));
      } else {
        body = React.createElement("p", { style: styles.error }, errorText(value, t, name));
      }
      const dotColor = value.status === "error" ? "var(--dsw-alias-state-error-primary)" : MUTED;
      return React.createElement("section", { style: { ...styles.provider, ...(divider ? styles.providerDivider : {}) } },
        React.createElement("header", { style: styles.providerHead },
          React.createElement("h3", { style: styles.providerName },
            ok ? null : React.createElement("span", { style: { ...styles.statusDot, background: dotColor } }),
            title
          ),
          headExtra || null
        ),
        body
      );
    }

    // ---- cache + per-provider independent loading ----
    const CACHE_KEY = "dsh-ai-quota.cache.v1";
    const PROVIDER_NAMES = ["codex", "kimi", "glm", "opencodeGo", "deepseek", "ai302", "minimax"];

    // Browser storage has no DSH account/peer identity. Never restore a previous
    // account's Codex usage (including from older versions), or persist new ones.
    function cacheableProviders({ codex, ...others }) {
      return others;
    }

    function loadCache() {
      try {
        const raw = window.localStorage.getItem(CACHE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (parsed && parsed.fetchedAt && parsed.providers && typeof parsed.providers === "object") {
          return { fetchedAt: parsed.fetchedAt, providers: cacheableProviders(parsed.providers) };
        }
      } catch {
        /* ignore */
      }
      return null;
    }

    function saveCache({ fetchedAt, providers }) {
      try {
        window.localStorage.setItem(CACHE_KEY, JSON.stringify({ fetchedAt, providers: cacheableProviders(providers) }));
      } catch {
        /* ignore */
      }
    }

    // One store + one timer for the entire client plugin, not for a page or
    // composer seat. Always use refresh(null): reading the host's warm cache
    // every minute would still leave balances on its slower host schedule.
    const QUOTA_REFRESH_MS = 60 * 1000;

    function createQuotaStore(refreshRemote) {
      const cached = loadCache();
      let snapshot = {
        providers: cached ? cached.providers : {},
        fetchedAt: cached ? cached.fetchedAt : null,
        refreshing: false,
        error: null,
      };
      const listeners = new Set();
      let active = false;
      let generation = 0;
      let inflight = null;
      let lastAttemptAt = null;
      const publish = (next) => {
        snapshot = next;
        listeners.forEach((listener) => listener());
      };

      function refresh(silent = false) {
        if (!active) return Promise.resolve();
        if (inflight) return inflight;
        const requestGeneration = generation;
        lastAttemptAt = Date.now();
        publish({ ...snapshot, refreshing: !silent || !snapshot.fetchedAt, error: null });
        const request = Promise.resolve()
          .then(() => {
            const isCurrent = () => active && generation === requestGeneration;
            if (isCurrent()) return refreshRemote(null, isCurrent);
          })
          .then((result) => {
            if (!active || generation !== requestGeneration) return;
            if (!result || result.ok === false || !result.value || !result.value.providers) {
              throw new Error("remote failed");
            }
            const providers = { ...snapshot.providers };
            for (const name of PROVIDER_NAMES) {
              const value = result.value.providers[name];
              // On refresh(null), skipped Codex means the caller lost access.
              if (value && (name === "codex" || value.status !== "skipped")) providers[name] = value;
            }
            const fetchedAt = result.value.fetchedAt || snapshot.fetchedAt;
            saveCache({ fetchedAt, providers });
            publish({ providers, fetchedAt, refreshing: false, error: null });
          })
          .catch(() => {
            if (!active || generation !== requestGeneration) return;
            // Keep the last reading and its real timestamp on transport errors;
            // the next minute retries, without blanking either quota surface.
            publish({ ...snapshot, refreshing: false, error: "remote failed" });
          })
          .finally(() => {
            if (inflight === request) inflight = null;
          });
        inflight = request;
        return request;
      }

      function start() {
        if (active) return () => {};
        active = true;
        generation += 1;
        const startGeneration = generation;
        void refresh(true);
        // No visibility or route guard: a hidden tab or a page without a
        // composer must not deliberately stop the one-minute refresh.
        const timer = setInterval(() => { void refresh(true); }, QUOTA_REFRESH_MS);
        const catchUp = () => {
          if (lastAttemptAt === null || Date.now() - lastAttemptAt >= QUOTA_REFRESH_MS) void refresh(true);
        };
        const onVisibility = () => {
          if (document.visibilityState !== "hidden") catchUp();
        };
        // Browsers can suspend timers while asleep/backgrounded. Catch up when
        // resumed or reconnected; do not replay a backlog of missed intervals.
        document.addEventListener("visibilitychange", onVisibility);
        window.addEventListener("online", catchUp);
        return () => {
          if (!active || generation !== startGeneration) return;
          active = false;
          generation += 1;
          inflight = null;
          clearInterval(timer);
          document.removeEventListener("visibilitychange", onVisibility);
          window.removeEventListener("online", catchUp);
        };
      }

      return {
        getSnapshot: () => snapshot,
        subscribe: (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        refresh,
        start,
      };
    }

    // Providers that were never detected — no key configured, CLI not
    // installed, or not covered by the current request — leave the page clean:
    // their row is hidden until something is configured, then it appears
    // automatically on the next refresh. Real errors (HTTP 401, timeouts) stay
    // visible for diagnosis.
    const HIDDEN_STATUSES = ["skipped", "not-configured", "not-installed"];

    // ---- per-provider visibility ----------------------------------------
    // The plugin hides a provider it never detected; this is the user's own
    // switch on top of that, for the keys that WERE detected (a plan you no
    // longer care about, an aggregator you only use occasionally). Unset means
    // visible, so a provider configured later shows up on its own. Stored per
    // browser in localStorage next to the chip cache: flipping a switch is
    // instant and needs no host round-trip or plugin reload.
    const VISIBILITY_KEY = "dsh-ai-quota.visible.v1";

    function loadVisibility() {
      const hidden = {};
      try {
        const raw = window.localStorage.getItem(VISIBILITY_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          for (const name of PROVIDER_NAMES) if (parsed[name] === false) hidden[name] = false;
        }
      } catch {
        /* ignore */
      }
      return hidden;
    }

    let hiddenProviders = loadVisibility();
    const visibilityListeners = new Set();

    function subscribeVisibility(fn) {
      visibilityListeners.add(fn);
      return () => visibilityListeners.delete(fn);
    }

    /** Stable identity until a switch flips (useSyncExternalStore contract). */
    function visibilitySnapshot() {
      return hiddenProviders;
    }

    function setProviderVisible(name, visible) {
      const next = { ...hiddenProviders };
      if (visible) delete next[name];
      else next[name] = false;
      hiddenProviders = next;
      try {
        window.localStorage.setItem(VISIBILITY_KEY, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      visibilityListeners.forEach((f) => f());
    }

    // ---- the visibility sub-page, embedded in the settings section -------
    // A second level inside the AI Quota section rather than a strip of chips
    // over the readouts: the section shows the quotas, and its "显示项" entry
    // opens this list of switches. A provider with nothing detected keeps its
    // row (so the reason is visible) but its switch is inert.

    /** One provider's row on the sub-page: name, switch, and - only when it
     *  cannot be switched on - the concrete reason why. A provider that can be
     *  toggled needs no "detected" badge: the switch already says it. */
    function VisibilityRow(props) {
      const { t, name, detected, on, onToggle, reason } = props;
      const label = t("provider" + name.charAt(0).toUpperCase() + name.slice(1));
      const title = detected
        ? (on ? t("hideHint") : t("showHint")).replace("{name}", label)
        : (reason || undefined);
      // A provider with nothing detected reads as off: there is no readout to
      // show, so a disabled "on" switch would lie.
      const checked = detected && on;
      return React.createElement("div", { style: styles.settingRow },
        React.createElement("div", { style: styles.settingText },
          React.createElement("span", { style: styles.settingName }, label),
          reason ? React.createElement("span", { style: styles.settingNote }, reason) : null
        ),
        React.createElement("button", {
          type: "button",
          className: "dsh-ab-switch" + (checked ? " on" : ""),
          role: "switch",
          "aria-checked": checked,
          "aria-label": label,
          disabled: !detected,
          title,
          onClick: detected ? () => onToggle(name, !on) : undefined,
        }, React.createElement("span", { className: "dsh-ab-switch-knob" }))
      );
    }

    /** The embedded settings page: back to the quotas, then one switch per provider. */
    function VisibilitySettings(props) {
      const { t, hidden, statuses, values, onBack } = props;
      const anyHidden = PROVIDER_NAMES.some((name) => hidden[name] === false);
      // Only a provider that cannot be switched on gets an explanation, and it
      // is the concrete one (which key/CLI/login state is missing), not a
      // restatement of the disabled switch.
      const reasonOf = (name) => {
        const status = statuses[name];
        if (status === "not-installed") return t("statusNotInstalled");
        if (status === "not-configured") return errorText(values[name] || { status }, t, name);
        // "skipped" 只是还没查（或本轮没请求），没有可解释的原因。
        return "";
      };
      return React.createElement("div", { style: styles.subPage },
        React.createElement("div", { style: styles.subHead },
          React.createElement("button", {
            type: "button",
            className: "dsh-ab-back",
            onClick: onBack,
            title: t("back"),
            "aria-label": t("back"),
          }, React.createElement(BackIcon), t("back")),
          React.createElement("h3", { style: styles.subTitle }, t("showSection"))
        ),
        React.createElement("div", { style: styles.settingsList },
          PROVIDER_NAMES.map((name) => {
            const detected = !HIDDEN_STATUSES.includes(statuses[name]);
            return React.createElement(VisibilityRow, {
              key: name,
              t,
              name,
              on: hidden[name] !== false,
              detected,
              reason: detected ? "" : reasonOf(name),
              onToggle: setProviderVisible,
            });
          })
        ),
        anyHidden
          ? React.createElement("div", { style: styles.subFoot },
              React.createElement("button", {
                type: "button",
                className: "dsh-ab-visreset",
                title: t("showAll"),
                onClick: () => PROVIDER_NAMES.forEach((name) => setProviderVisible(name, true)),
              }, t("showAll"))
            )
          : null
      );
    }

    // ---- composer balance chip -----------------------------------------
    // A minimal readout under the input box: current provider route → its
    // quota account → that provider's windows. Fixed seat:
    // conversation.composer.dock (below the input card, next to the shipped
    // stats line); on the new-chat hero — which has no composer.dock seat —
    // it falls back to conversation.input.dock, stacked above the token
    // heatmap. Both seats subscribe to the global quota store; mounting or
    // switching conversations never starts, stops, or resets its timer.

    // The composer quota chip itself has no on/off switch: it follows the
    // selected provider route. The settings page's per-provider switches do
    // reach it, though — a provider the user turned off shows no chip, exactly
    // like a route this plugin does not recognize.
    const CHIP_SEATS = [
      ["above", "conversation.input.dock", 5],
      ["below", "conversation.composer.dock", 30],
    ];

    // ---- provider route → quota provider --------------------------------
    // The chip must name the ACCOUNT the selected route bills, so the DSH
    // provider ROUTE is the only authority. One model id is served by several
    // routes with completely independent quotas — this deployment runs
    // kimi-k3 on both `opencode-go-carrick` (an OpenCode Go plan) and
    // `kimi-coding` (the Kimi subscription), and deepseek-flash on both
    // `opencode-go-carrick` and `deepseek-official` — so a model-id guess
    // prints another account's balance. An unrecognized route therefore shows
    // no chip at all: a missing number beats a wrong one.
    //
    // Order matters only for a route whose id carries two vendor tokens
    // (e.g. `opencode-302`): the more specific relay/aggregator wins.
    const ROUTE_PROVIDERS = [
      ["ai302", ["302"]],
      ["opencodeGo", ["opencode"]],
      ["codex", ["codex"]],
      ["kimi", ["kimi", "moonshot"]],
      ["deepseek", ["deepseek"]],
      ["minimax", ["minimax"]],
      // GLM Coding Plan routes are named after the vendor (zai-coding-cn,
      // glm-cn, zhipu-bigmodel-coding); `glm` also covers a route that merely
      // names its plan.
      ["glm", ["zai", "zhipu", "bigmodel", "glm"]],
    ];

    /** Match one route id (or provider display name) against the vendor tokens. */
    function providerFromText(text) {
      const s = ((text || "") + "").toLowerCase();
      if (!s) return null;
      for (const [name, tokens] of ROUTE_PROVIDERS) {
        for (const token of tokens) {
          if (s.indexOf(token) >= 0) return name;
        }
      }
      return null;
    }

    /**
     * Resolve the quota provider for a DSH provider route. The route id is the
     * primary signal; the route's own catalog group name is a fallback for an
     * installation that registered the route under an opaque alias. The model
     * id is deliberately never consulted.
     */
    function resolveQuotaProvider(route, groups) {
      const direct = providerFromText(route);
      if (direct) return direct;
      const id = ((route || "") + "");
      for (const g of Array.isArray(groups) ? groups : []) {
        if (!g || ((g.id || "") + "") !== id) continue;
        return providerFromText(g.name);
      }
      return null;
    }

    /** The hero (new-chat) composer has no composer.dock seat — detect it. */
    function composerDockPresent() {
      try {
        return !!document.querySelector('[data-slot="conversation.composer.dock"]');
      } catch {
        return false;
      }
    }

    /** Pulsing placeholder that reserves the chip's layout while loading. */
    function ChipSkeleton(props) {
      const { name } = props;
      return React.createElement("span", { className: "dsh-ab-chip", "aria-hidden": "true" },
        name
          ? React.createElement("span", { style: styles.chipName }, name)
          : React.createElement("span", { className: "dsh-ab-skel", style: styles.skelName }),
        [0, 1].map((i) =>
          React.createElement("span", { key: "sk" + i, style: { ...styles.chipSeg, marginLeft: i === 0 ? 4 : 12 } },
            React.createElement("span", { className: "dsh-ab-skel", style: styles.skelBar }),
            React.createElement("span", { className: "dsh-ab-skel", style: styles.skelText })
          )
        )
      );
    }

    function BalanceChip(props) {
      const { seat, available, directory, load, quota, t } = props;
      const subscribeDirectory = React.useCallback(
        (cb) => (directory ? directory.subscribe(cb) : () => {}),
        [directory]
      );
      const dirState = React.useSyncExternalStore(
        subscribeDirectory,
        () => (directory ? directory.getSnapshot() : null)
      );
      React.useEffect(() => { if (available && load) load(); }, [available, load]);
      const current = dirState ? dirState.current : null;
      const dirLoading = !!dirState && (dirState.status === "idle" || dirState.status === "loading");
      // The user's own switches (settings page) apply here too: a provider
      // turned off there shows no chip, exactly like an unmapped route.
      const hidden = React.useSyncExternalStore(subscribeVisibility, visibilitySnapshot);
      const resolved = available && current ? resolveQuotaProvider(current.provider, dirState.groups) : null;
      const providerHidden = !!resolved && hidden[resolved] === false;
      const provider = providerHidden ? null : resolved;
      const snapshot = React.useSyncExternalStore(quota.subscribe, quota.getSnapshot);
      const record = provider ? snapshot.providers[provider] : null;

      // Hero fallback: the input.dock instance renders only when the page has
      // no composer.dock seat (the new-chat hero); dockPresent stays null
      // until measured, so a conversation never flashes it for a frame.
      const [dockPresent, setDockPresent] = React.useState(null);
      React.useEffect(() => {
        if (seat !== "above") return;
        const check = () => setDockPresent(composerDockPresent());
        check();
        const mo = new MutationObserver(check);
        mo.observe(document.body, { childList: true, subtree: true });
        return () => mo.disconnect();
      }, [seat]);

      const visible = seat === "below" || dockPresent === false;
      if (!visible || !available || providerHidden) return null;

      const name = provider ? t("provider" + provider.charAt(0).toUpperCase() + provider.slice(1)) : null;
      const value = record && record.status === "ok" ? record : null;
      const refreshing = snapshot.refreshing && !!value;

      if (!value) {
        if ((!resolved && dirLoading) || (provider && !record && snapshot.refreshing)) {
          return React.createElement(ChipSkeleton, { name });
        }
        return null; // unmapped model / failed query: stay out of the way
      }

      const isBalance = value.kind === "balance" || value.balances !== undefined;
      const onRefresh = () => quota.refresh();
      const chipClass = "dsh-ab-chip" + (refreshing ? " dsh-ab-skel" : "");

      if (isBalance) {
        const b = (value.balances || [])[0];
        if (!b || b.totalBalance == null) return null;
        return React.createElement("span", {
          className: chipClass,
          title: t("chipRefresh"),
          onClick: onRefresh,
        },
          React.createElement("span", { style: styles.chipName }, name),
          React.createElement("b", { style: styles.chipValue }, currencySymbol(b.currency) + b.totalBalance)
        );
      }
      let windows = (value.windows || []).filter(Boolean);
      // Codex: the account-level aggregate is the useful one-line readout —
      // per-model extra windows (e.g. GPT-5.3-Codex-Spark) clutter the chip,
      // and its 5h window overlaps the 7d story. Keep only the 7d window in
      // the chip; the settings page still shows every window.
      if (provider === "codex") windows = windows.filter((w) => w.name === "7d");
      if (windows.length === 0) return null;
      return React.createElement("span", {
        className: chipClass,
        title: t("chipRefresh"),
        onClick: onRefresh,
      },
        React.createElement("span", { style: styles.chipName }, name),
        windows.map((w, i) => {
          const used = pct(w.usedPercent);
          const color = usageColor(used);
          return React.createElement("span", { key: "seg" + i, style: { ...styles.chipSeg, marginLeft: i === 0 ? 4 : 12 } },
            React.createElement("span", { style: styles.chipSegLabel }, windowLabel(w.name, t)),
            React.createElement("span", { style: { ...styles.chipMiniTrack, borderColor: meterBorder(usageLevel(used)) } },
              React.createElement("span", { style: { ...styles.chipMiniFill, width: (used === null ? 0 : used) + "%", background: color } })
            ),
            React.createElement("b", { style: { ...styles.chipValue, color } }, used === null ? "—" : used + "%"),
            React.createElement("span", { style: styles.chipSegReset }, fmtRelative(w.resetsAt, t))
          );
        })
      );
    }

    function BalancesPanel(props) {
      const { quota, t } = props;
      // Which of the section's two levels is on screen.
      const [view, setView] = React.useState("list");
      // Keeps the relative "更新于 …" line counting while the panel is open.
      const now = useNow(30000);
      // The settings page and every composer seat read the exact same snapshot.
      // No mount-time request or page-scoped quota timer is needed.
      const cards = React.useSyncExternalStore(quota.subscribe, quota.getSnapshot);
      const refreshingAny = cards.refreshing;
      // Re-render both the switches and the list when a switch flips.
      const hidden = React.useSyncExternalStore(subscribeVisibility, visibilitySnapshot);

      const statusOf = (name) => {
        const prov = cards.providers[name];
        if (prov) return prov.status;
        return refreshingAny ? "loading" : "skipped";
      };

      const renderProvider = (name, headExtra, body, divider) => {
        if (hidden[name] === false) return null; // the user's own switch
        const value = cards.providers[name] || { status: statusOf(name) };
        if (HIDDEN_STATUSES.includes(value.status)) return null;
        const titleKey = "provider" + name.charAt(0).toUpperCase() + name.slice(1);
        return React.createElement(ProviderBlock, { key: name, name, title: t(titleKey), value, t, headExtra, divider }, body);
      };

      const statuses = Object.fromEntries(PROVIDER_NAMES.map((name) => [name, statusOf(name)]));
      const updated = fmtUpdatedAt(cards.fetchedAt, t, now);
      // MiniMax 跟随 key 类型：按量 key 显示钱包余额，订阅 key 显示额度窗口。
      const minimax = cards.providers.minimax || {};
      const minimaxPlan = minimax.kind === "subscription";

      // Two levels live inside this one settings section: the quotas, and the
      // embedded page the header's gear opens.
      if (view === "visibility") {
        return React.createElement("div", { style: styles.wrap },
          React.createElement(VisibilitySettings, {
            t, hidden, statuses, values: cards.providers, onBack: () => setView("list"),
          })
        );
      }

      return React.createElement("div", { style: styles.wrap },
        React.createElement("div", { style: styles.head },
          React.createElement("h2", { style: styles.title }, t("title")),
          React.createElement("div", { style: styles.headRight },
            updated ? React.createElement("p", { style: styles.updated }, updated) : null,
            React.createElement("button", {
              className: "dsh-ab-refresh" + (refreshingAny ? " spinning" : ""),
              onClick: () => quota.refresh(),
              title: t("refresh"),
              "aria-label": t("refresh"),
            }, React.createElement(RefreshIcon)),
            React.createElement("button", {
              className: "dsh-ab-gear",
              onClick: () => setView("visibility"),
              title: t("settingsHint"),
              "aria-label": t("settingsHint"),
            }, React.createElement(GearIcon))
          )
        ),
        cards.error ? React.createElement("p", { style: styles.error, role: "status" }, t("network")) : null,
        React.createElement("div", { style: styles.list },
          renderProvider("codex", null, React.createElement(SubscriptionBody, { value: cards.providers.codex || {}, t }), false),
          renderProvider("kimi", null, React.createElement(SubscriptionBody, { value: cards.providers.kimi || {}, t }), true),
          renderProvider("glm", null, React.createElement(SubscriptionBody, { value: cards.providers.glm || {}, t }), true),
          renderProvider("opencodeGo", null, React.createElement(SubscriptionBody, { value: cards.providers.opencodeGo || {}, t }), true),
          renderProvider("deepseek", React.createElement(BalanceHead, { value: cards.providers.deepseek || {}, t }), React.createElement(BalanceBody, { value: cards.providers.deepseek || {}, t }), true),
          renderProvider("ai302", React.createElement(BalanceHead, { value: cards.providers.ai302 || {}, t }), React.createElement(BalanceBody, { value: cards.providers.ai302 || {}, t }), true),
          renderProvider("minimax",
            minimaxPlan ? null : React.createElement(BalanceHead, { value: minimax, t }),
            React.createElement(minimaxPlan ? SubscriptionBody : BalanceBody, { value: minimax, t }),
            true)
        )
      );
    }

    function apply(ctx) {
      const mountReady = ctx.remote.$mount(TYPERT_REMOTE);
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), "dsh-ai-quota: dictionaries");
      ctx.effect(ensureStyleTag, "dsh-ai-quota: styles");
      ctx.effect(watchMikuSkin, "dsh-ai-quota: miku skin flag");
      const t = ctx.locale.bind(NS);

      const callRemote = (method, filter, isCurrent) => {
        return Promise.resolve(mountReady).then(async () => {
          // Mount can finish after a hot reload/unload; do not launch a new
          // RPC for a disposed generation just because its Remote is now ready.
          if (!isCurrent()) return;
          const api = ctx.get("remote.aiQuota");
          if (!api) throw new Error("aiQuota remote is unavailable");
          return api[method](filter);
        });
      };
      const quota = createQuotaStore((filter, isCurrent) => callRemote("refresh", filter, isCurrent));
      // Plugin lifetime, independent of settings/conversation/model selection.
      // Also works when the host's own background scheduler is disabled.
      ctx.effect(() => quota.start(), "dsh-ai-quota: global minute refresh");
      const injected = () => ({ quota, t });

      ctx.slots.inject("settings.section", () => ctx.slots.register({
        name: "settings.section",
        id: "ai-quota",
        order: 41,
        label: () => t("nav"),
        locale: NS,
        inject: injected,
      }, BalancesPanel));

      // Composer chip: register into every candidate seat; the component
      // renders only in the selected one. Runs in its own dependent fiber so
      // a missing model-selection service never blocks the settings page.
      // `remote` + `remote.session` + `remote.models` + `remote.subagents` are
      // required by DSH 0.3's modelDirectories service: its directoryFor() reaches
      // those namespaces, and cordis enforces the consumer's own inject list.
      ctx.inject(["slots", "modelDirectories", "sessions", "remote", "remote.session", "remote.models", "remote.subagents"], (scope) => {
        const models = scope.modelDirectories || scope.get("modelDirectories");
        const sessions = scope.sessions;
        for (const [posKey, seat, seatOrder] of CHIP_SEATS) {
          scope.slots.inject(seat, () => scope.slots.register({
            name: seat,
            id: "ai-quota-chip",
            order: seatOrder,
            locale: NS,
            inject: (sessionId) => {
              let directory = null;
              let available = false;
              try {
                available = sessions.subagentAddress(sessionId) === void 0;
                if (available) directory = models.directoryFor(sessionId);
              } catch {
                directory = null;
                available = false;
              }
              return {
                seat: posKey,
                available,
                directory: directory ? directory.store : null,
                load: () => {
                  if (available && directory) directory.load().catch(() => {});
                },
                quota,
                t,
              };
            },
          }, BalanceChip));
        }
      });
    }

    exports.NS = NS;
    exports.apply = apply;
    exports.inject = inject;
    // Exposed for standalone route-mapping and global-refresh regression tests.
    exports.resolveQuotaProvider = resolveQuotaProvider;
    exports.createQuotaStore = createQuotaStore;
    return module.exports;
  }
});
