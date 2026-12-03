# AI Quota RC2 local build

Version `0.12.0-local.020rc2.2`, target **DSH 0.2.0-rc.2 only**. Local build, not published to a registry.

## Global one-minute refresh

At the user's request, opening DSH now immediately calls `aiQuota/refresh` with a null filter (all seven providers), then repeats every 60 seconds for the lifetime of the client plugin. The timer is independent of pages, composer seats, model selection, provider visibility switches and host polling configuration. It does not deliberately pause in hidden tabs; visibility/online recovery catches up overdue attempts after browser suspension.

Settings and composer chips share a single store, with in-flight deduplication, silent background updates, last-result retention on transport failure, and disposal/generation guards against stale writes after reload. Navigating between pages does not restart the timer. Manual refresh uses the same store.

## Preserved compatibility

- Strict RC2 remote codecs keep their `create()` factories and input/result validation.
- Preserve deployed composer dock wrapping/centering and disabled/OAuth-refresh status messages.
- Host implementation, tool registration, provider filtering/deduplication and credential handling are unchanged.
- Host `enabled` still gates provider I/O. Kimi OAuth refresh/write remains separately controlled by `allowKimiOAuthRefresh`.
- `autoPolling`, `autoPollingProviders`, and `refreshIntervalMs` control host-only polling; disabling that scheduler no longer suppresses the required browser refresh.
- Exact DSH peers remain `0.2.0-rc.2`, Cordis `~4.0.4`, Schemastery `~3.18.4`.

## Verification

`node --experimental-vm-modules test-host.mjs /opt/dsh-releases/0.2.0-rc.2` passes all 13 isolated host/client/codec tests. The client test now asserts immediate and every-minute all-provider refresh instead of the superseded cache-only behavior. All provider network, credential, file and CLI facilities in this suite are synthetic.

All 20 scheduler, shared-store and lifecycle regressions in `test-client-refresh.mjs` pass against both the workspace and RC2 bundles, including delayed Remote mount after disposal. Live verification uses the existing authenticated GUI at `http://127.0.0.1:3080`, after loading the rebuilt hand-written client bundle; no replacement server is needed.
