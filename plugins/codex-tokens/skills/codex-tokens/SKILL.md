---
name: codex-tokens
description: Analyze, track, and optimize token and OpenAI credit consumption in Codex sessions. Estimates Standard credits and reconciles possible Fast surcharges.
---

# Codex Tokens Analyzer Skill

This skill allows you to run commands to analyse user's token and credit. By default, you should only return commands output and do not interpret results.

ONLY IF USER ASK TO : This skill allows you to analyze, report, and optimize the user's token and OpenAI credit consumption across all Codex sessions (~/.codex/sessions). It supports analyzing the current active session, the current week, the current month, the current year, or custom date ranges. It also features a solver that compares daily Admin credit totals with possible Fast surcharges on eligible calls.

## Run the bundled CLI

For a skill invocation, use the CLI from the currently loaded plugin so that the command and rate card come from the same version. The examples below use its global command name. For example, run a monthly report directly with this PowerShell command.

```powershell
node "<installed-plugin-root>\skills\codex-tokens\cli\bin\cli.js" month
```

## Auto-Installation Instructions for the Agent

For standalone terminal use, install or refresh the global `codex-tokens` command from the loaded plugin. `PLUGIN_ROOT` is available only inside a Codex plugin hook and must not be required in a normal PowerShell session. Invoke `scripts/install.js` from the absolute path of the currently loaded plugin:

```powershell
node "<installed-plugin-root>\skills\codex-tokens\scripts\install.js"
```

This script first removes the existing global `codex-tokens-cli` installation when present, packages the bundled CLI with `npm pack`, and installs the resulting archive globally. It does not modify the marketplace cache or any other npm package.
On Windows, the installer invokes `npm.cmd` through the shell so that it works with the usual PowerShell/npm launcher. If npm cannot be started, the error identifies the selected command and the `ENOENT` or `EPERM` cause. The `create` message sometimes printed before the command is wrapper noise from the Codex execution environment and is unrelated to this installer.

The plugin version is managed in `.codex-plugin/plugin.json` and follows SemVer. The bundled npm CLI package has its own independent version in `cli/package.json`; it must not be used to build a plugin installation path. Plugin hooks execute the version currently installed by the marketplace through the `PLUGIN_ROOT` environment variable.

---

## Command Usage Guide

Once installed, the following commands are available globally:

### 1. Current Session Analysis
The automatic Stop hook reads the transcript path supplied by Codex, with the session ID as fallback. If the requested session has no counters, it reports usage as unavailable. Unpriced calls appear as unknown or partial credits. [Codex hook inputs](https://learn.chatgpt.com/docs/hooks)

The standalone command selects the most recently modified session with usage in `$CODEX_HOME/sessions` (default `~/.codex/sessions`). The global npm command has its own installed version. Refresh it separately after a marketplace update.
```powershell
codex-tokens
# or: codex-tokens current
```

### 2. Timeframe-Based Analysis
Aggregates and reports on all sessions within the specified timeframe:
```powershell
codex-tokens week    # Current week (Monday to today)
codex-tokens month   # Current month (1st of month to today)
codex-tokens year    # Current year (Jan 1st to today)
```

### 3. Custom Date Range Analysis
Analyzes sessions within a custom interval (dates are inclusive and formatted as `YYYY-MM-DD`):
```powershell
codex-tokens range 2026-06-01 2026-06-15
```

### 4. Fast Mode Detection
Pass daily purchased-credit totals for the same sessions using `-a` or `--admin-costs`. Add `--business-seat` for a Business Standard or Premium seat to apply its temporary Fast rate.
```powershell
codex-tokens month -a "2026-06-03:3233.80"
# or using a JSON config file:
codex-tokens month -a admin_costs.json --business-seat
```

---

## Credit rates

The CLI estimates Standard credits for ChatGPT Business, Enterprise and Edu workspaces on token-based credit billing. It counts uncached input, cached input and output separately. Reasoning tokens are already part of output. Each usage event takes its local calendar date, with the session folder date as a fallback for older records. The full dated catalog is in [pricings.json](cli/lib/pricings.json). Rates were checked on 2026-12-14. [OpenAI credit rate card](https://help.openai.com/en/articles/11481834-chatgpt-rate-card-business-enterpriseedu-credit-based-pricing)

| Model | Input credits / 1M | Cached input credits / 1M | Output credits / 1M |
| --- | ---: | ---: | ---: |
| GPT-6.3 Astra, GPT-6.2 Astra and GPT-6.2 Astra Law | 200 | 10 | 1,000 |
| GPT-6.2 Sol and GPT-6.1 Sol | 50 | 2.5 | 250 |
| GPT-6.1 Terra | 25 | 1.25 | 125 |
| GPT-6 Astra, Astra Law and GPT-6 Rosalind Research | 250 | 25 | 1,250 |
| GPT-6 Sol | 50 | 5 | 250 |
| GPT-6 Luna | 2.5 | 0.25 | 12.5 |
| GPT-5.6 Sol and Daybreak Blue using GPT-5.6 Sol | 125 | 12.5 | 750 |
| GPT-5.6 Terra | 50 | 5 | 300 |
| GPT-5.6 Luna | 5 | 0.5 | 30 |
| GPT-5.5 Rosalind Research and Discovery | 125 | 12.5 | 625 |
| Daybreak Red using GPT-6 Cyber | 500 | 50 | 2,500 |
| Daybreak Red using GPT-5.5 or GPT-5.6 Cyber | 312.5 | 31.25 | 1,875 |
| GPT-5.3-Codex and GPT-5.2 | 43.75 | 4.375 | 350 |
| GPT-Image-2 image tokens | 200 | 50 | 750 |
| GPT-Image-2 text tokens | 125 | 31.25 | 250 |

### Historical reports

- GPT-6.3 Astra starts on December 11, 2026 and shares GPT-6.2 Astra's Standard and Fast credit rates. Audio and video usage is already reflected in input tokens. [GPT-6.3 Astra release](https://learn.chatgpt.com/docs/whats-new/gpt-63-astra) · [OpenAI pricing](https://learn.chatgpt.com/docs/pricing)
- GPT-6.1 Terra starts on October 26, GPT-6 Rosalind on October 30, GPT-6 Cyber on November 5, and the GPT-6.2 models on November 17. October 30 is also the first dated confirmation used here for GPT-5.5 Rosalind Discovery. Older model IDs remain available for historical estimates. [Model release notes](https://help.openai.com/en/articles/9624314-model-release-notes) · [GPT-6 Cyber](https://openai.com/index/introducing-gpt-6-cyber/) · [GPT-6.2 in Codex](https://openai.com/index/introducing-gpt-6-2-astra-sol/) · [Astra for Law](https://openai.com/index/astra-law-6-2/)
- For GPT-5.6 Sol and Daybreak Blue, the published promotional rates (100 / 10 / 500) were observed on November 30 and the new rates on December 7. The exact changeover is unpublished. Usage from December 1 through 6 is included in token counts and flagged as unpriced. Credit totals are partial whenever an applicable rate is missing. [OpenAI pricing](https://learn.chatgpt.com/docs/pricing) · [Dated observations of the OpenAI rate card](https://www.usagepricing.com/blueprint/activity/openai-2026-12-07-gpt-56-sol-codex-credits-up)
- For the original GPT-6 Astra Law and GPT-5.5 Cyber, December 1 is the dated credit-card observation used for the revised rates. Earlier reports retain the preceding estimate. The Law and GPT-6 Rosalind promotional rates are published through at least December 31. [December 1 rate-card snapshot](https://github.com/ChenLuoi/codex-ops#readme) · [OpenAI credit rate card](https://help.openai.com/en/articles/11481834-chatgpt-rate-card-business-enterpriseedu-credit-based-pricing)
- ChatGPT auto-review safety checks (`codex-auto-review`) count as zero credits from the October 6 announcement. Code review uses its model's rate. [Announcement](https://x.com/thsottiaux/status/2107368734981517634) · [OpenAI auto-review guidance](https://help.openai.com/en/articles/11369540-using-codex-with-your-chatgpt-plan)

### Speed and billing

Fast usually costs 2× Standard in purchased credits on the eight eligible GPT-6 models listed by the CLI. For Business Standard and Premium seats, `--business-seat` applies 1× from the November 24 announcement through December 31, 2026, inclusive. During that offer an Admin total cannot distinguish Fast from Standard on those seats. The default uses the ordinary purchased-credit multiplier. Reconciliation proposes possible sessions using each call's eligible premium. [Business offer](https://help.openai.com/en/articles/12003714-chatgpt-business-models-and-limits) · [November 24 announcement](https://x.com/thsottiaux/status/2125299248782778588)

Ultrafast costs 6× Standard in purchased credits for GPT-6 Astra and GPT-6.1 Sol. GPT-6.2 Astra and Sol use 3× through February 28, 2027, then 6× from March 1 (Pacific time). The CLI reports a Standard baseline and only infers Fast surcharges. To reconcile Ultrafast usage, use the applicable multiplier and workspace billing detail. Subscription allowances, legacy per-message billing and API-key USD prices have separate rules. [OpenAI speed multipliers](https://learn.chatgpt.com/docs/pricing#speed-multipliers)

> AI-assisted – Documentation and pricing reference updated with GPT-6.3 Astra. Human review by @alefebvre before validation.
