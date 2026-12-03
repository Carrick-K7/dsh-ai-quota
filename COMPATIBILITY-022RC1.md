# Local 0.2.2-rc.1 adaptation

Base: the deployed and maintained `dsh-ai-quota` `0.12.0-local.021rc3.1` runtime source. Local candidate version: `0.12.0-local.022rc1.1`.

Only the local version, release peers and this compatibility note are changed. DSH peers are exactly `0.2.2-rc.1`, Cordis is `~4.1.0`, and Schemastery is `~3.19.0`. Host, browser client, Typert codecs, provider implementations and tool behavior are retained.

The existing host `autoPolling=false` default and lack of startup warmup are unchanged. The existing browser client still performs its shared immediate refresh and one-minute polling independently of host polling. Kimi OAuth refresh remains a separate opt-in. The parent reports the existing user configuration as `autoPolling=false` and `allowKimiOAuthRefresh=true`; this adaptation neither reads nor resets that configuration and does not turn those user settings into hard-coded package defaults.

Validation uses the real DSH 0.2.2-rc.1 Cordis, Schemastery, tools and Typert contracts with synthetic providers, synthetic credentials, synthetic files and a synthetic CLI. No real quota request, OAuth refresh, credential read, production profile read, Web server, or external provider call is performed.
