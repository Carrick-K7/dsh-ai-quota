# Local 0.2.1-rc.1 adaptation

Base: actual installed dsh-ai-quota 0.12.0-local.020rc2.2, NOT .1. Its shipped files match the current maintenance source. Local version 0.12.0-local.021rc1.1.

Only release peers are aligned: DSH0.2.1-rc.1, Cordis~4.0.5 and Schemastery~3.18.5. Runtime JS is retained from the actual current install. Kimi's narrow cached-error self-heal (probe local synthetic token state, refresh usage only when it becomes usable) is preserved. Host autoPolling remains opt-in and disabled by default, without startup warmup. Kimi OAuth refresh remains separately opt-in. Existing user configuration is not read or reset; parent reports current autoPolling=false and allowKimiOAuthRefresh=true.

Important baseline fact: the current installed browser client already initiates a shared refresh and repeats it every minute, independently of host autoPolling; it also runs while hidden. This is pre-existing current code, not introduced by the RC adaptation. Do not confuse host autoPolling=false with disabling that client refresh loop.

Actual 021RC defineTool/Cordis/Typert strict registries and schemas run in 13 isolated tests. All provider traffic, CLI, filesystem and tokens in those tests are synthetic. No real quota query, credential access or OAuth refresh occurs. Parent owns assembled browser acceptance.
