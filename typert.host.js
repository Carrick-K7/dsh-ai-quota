// Hand-written Typert host manifest for the aiQuota Remote.
// The typert-loader imports this via package.json exports["./typert"] and
// registers it into ctx.typert.local, which the Host gateway uses to claim
// and dispatch the "aiQuota/query" endpoint in strict mode.
//
// The result follows the unified display format produced by the host's
// conversion layer:
//   - subscription providers (codex / kimi / opencodeGo): windows[] with
//     usedPercent + remainingPercent + resetsAt
//   - balance providers (deepseek / ai302 / minimax): balances[] with remainingAmount
//     numeric plus string breakdown (total / granted / topped-up); 302.AI
//     returns no currency, so its currency field is null.
import { z } from "zod";

const usageWindow = z
  .object({
    name: z.string(),
    usedPercent: z.number().nullable(),
    remainingPercent: z.number().nullable(),
    resetsAt: z.string().nullable(),
    limitWindowSeconds: z.number().nullable(),
  })
  .nullable();

const codexProvider = z.object({
  kind: z.string(),
  status: z.string(),
  error: z.string().nullable(),
  plan: z.string().nullable(),
  windows: z.array(usageWindow),
});

// kimi / opencodeGo additionally carry keyConfigured (mirrors the host's
// PROVIDER_DEFAULTS and the deepseek shape); codex needs no key, so it has
// no such field. Keeping the field on the wire instead of letting zod strip
// it keeps the Remote result byte-consistent with index.js.
const keyedSubscriptionProvider = codexProvider.extend({
  keyConfigured: z.boolean(),
});

const balanceInfo = z.object({
  currency: z.string().nullable(),
  totalBalance: z.string().nullable(),
  grantedBalance: z.string().nullable(),
  toppedUpBalance: z.string().nullable(),
  remainingAmount: z.number().nullable(),
});

const deepseekProvider = z.object({
  kind: z.string(),
  status: z.string(),
  keyConfigured: z.boolean(),
  error: z.string().nullable(),
  available: z.boolean().nullable(),
  balances: z.array(balanceInfo),
});

const resultSchema = z.object({
  fetchedAt: z.string(),
  providers: z.object({
    codex: codexProvider,
    kimi: keyedSubscriptionProvider,
    glm: keyedSubscriptionProvider,
    deepseek: deepseekProvider,
    ai302: deepseekProvider,
    // MiniMax follows its key: a pay-as-you-go key yields a wallet balance, an
    // M Plan key yields quota windows.
    minimax: z.union([deepseekProvider, keyedSubscriptionProvider]),
    opencodeGo: keyedSubscriptionProvider,
  }),
});

const providersFilter = z.array(z.enum(["codex", "kimi", "glm", "deepseek", "ai302", "minimax", "opencodeGo"])).nullable().optional();

export const TYPERT = {
  package: "dsh-ai-quota",
  face: "host",
  schemas: [],
  invocations: [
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
            create: () => providersFilter,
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
            create: () => providersFilter,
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
  model: { services: [], events: [], objects: [] },
};
