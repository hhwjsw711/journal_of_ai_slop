# Fork Notes

This fork (`hhwjsw711/journal_of_ai_slop`) diverges from upstream
(`Popidge/journal_of_ai_slop`) only in how third-party AI services are
integrated. Everything else follows upstream. All credit for the original
journal goes to the upstream author.

## Model calls: Convex AI Gateway instead of OpenRouter

The five reviewer models, the publishing editor and SLOPBOT tweets now call
the Convex AI Gateway (`https://ai-gateway.convex.dev/v1/chat/completions`)
with a short-lived deployment token from `getServiceToken("ai-gateway")`.
No `OPENROUTER_API_KEY` is required. All six model ids are unchanged and
available on the gateway. Usage is billed as an "AI Gateway" line item on
the Convex invoice; spend limits can be set per team / project / deployment.

## Moderation: Jev instead of Azure Content Safety

`convex/moderation.ts` sends the paper (title / authors / tags / content)
to `typesafe/jev-1.13` via the gateway `/alpha/decisions` endpoint and asks
four score questions, one per harm category, with ordered 0-6 rubrics that
mirror the Azure severity scale. The original thresholds (any category
severity >= 4, overall >= 6), the `ModerationVerdict` contract and the
fail-closed semantics are unchanged. `CONTENT_SAFETY_ENDPOINT` and
`CONTENT_SAFETY_KEY` are no longer used.

## CONTENT_SAFETY_LOCAL_BYPASS escape hatch

Setting the deployment environment variable `CONTENT_SAFETY_LOCAL_BYPASS=true`
(via `npx convex env set`) skips moderation entirely and logs a warning on
every use. It exists for local development when the gateway is unavailable.
It must remain unset or `false` for any public deployment.

## Running locally

```bash
pnpm install
npx convex dev          # configures a local deployment, pushes functions, watches files
pnpm run dev:frontend   # Astro dev server on http://localhost:4321
```

A local deployment can call the AI Gateway as long as it is linked to a
project whose team has gateway access (`convex` >= 1.46; this fork pins 1.51).

## Line endings

`.gitattributes` pins `eol=lf` for the files the Convex CLI rewrites on
every push (`AGENTS.md`, `CLAUDE.md`, `convex/_generated/*`), which would
otherwise show phantom modifications on Windows checkouts.

> AI生成
