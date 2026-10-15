---
name: codex-tokens
description: Analyze, track, and optimize token and OpenAI credit consumption in Codex sessions. Detects Fast Mode sessions.
---

# Codex Tokens Analyzer Skill

This skill allows you to run commands to analyse user's token and credit. By default, you should only return commands output and do not interpret results.

ONLY IF USER ASK TO : This skill allows you to analyze, report, and optimize the user's token and OpenAI credit consumption across all Codex sessions (~/.codex/sessions). It supports analyzing the current active session, the current week, the current month, the current year, or custom date ranges. It also features a programmatic Dynamic Programming solver to detect which sessions were run in "Fast Mode" based on real OpenAI Admin billing totals.

## Auto-Installation Instructions for the Agent

If the command `codex-tokens` is not found or fails in the shell, the agent may install the bundled CLI globally. `PLUGIN_ROOT` is available only inside a Codex plugin hook and must not be required in a normal PowerShell session. Invoke `scripts/install.js` from the absolute path of the currently loaded plugin:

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
Analyzes the most recently modified `.jsonl` session file in `~/.codex/sessions`:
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
To investigate billing discrepancies due to credit-based "Fast Mode", pass the actual OpenAI Admin billing values using `-a` or `--admin-costs`:
```powershell
codex-tokens month -a "2026-06-03:3233.80"
# or using a JSON config file:
codex-tokens month -a admin_costs.json
```

---

## Pricing Reference (ChatGPT Business / Enterprise / Edu credit-based rate card)

Source: [OpenAI ChatGPT Rate Card](https://help.openai.com/en/articles/11481834-chatgpt-rate-card-business-enterpriseedu-credit-based-pricing), consulted on 2026-10-01. Rates are credits per 1M tokens and apply to the current rate-card entries in `cli/lib/pricings.json`.

| Model | Input | Cached input | Output |
| --- | ---: | ---: | ---: |
| GPT-6 Astra | 250 | 25 | 1,250 |
| GPT-6.1 Sol | 50 | 2.5 | 250 |
| GPT-6 Sol | 50 | 5 | 250 |
| GPT-6 Luna | 2.5 | 0.25 | 12.5 |
| GPT-5.6 Sol | 100 | 10 | 500 |
| GPT-5.6 Terra | 50 | 5 | 300 |
| GPT-5.6 Luna | 5 | 0.5 | 30 |
| GPT-Rosalind-Research | 125 | 12.5 | 625 |
| GPT-5.5 | 125 | 12.5 | 750 |
| Daybreak Blue | 100 | 10 | 500 |
| Daybreak Red | 312.5 | 31.25 | 1,875 |
| GPT-5.3-Codex | 43.75 | 4.375 | 350 |
| GPT-5.2 | 43.75 | 4.375 | 350 |
| GPT-Image-2 (image) | 200 | 50 | 750 |
| GPT-Image-2 (text) | 125 | 31.25 | 250 |
| GPT-6 Astra Law* | 312.5 | 31.25 | 1,562.5 |

GPT-5.4 and GPT-5.4 mini are retained in the JSON only for historical session analysis; the current article says they are no longer available in Codex with ChatGPT sign-in. The new-model entries are dated 2026-10-01, the date this rate card was consulted, because the source does not provide a per-model effective date.

For credit-based Codex usage, Fast mode is 2× Standard for GPT-6.1 Sol, GPT-6 Astra, GPT-6 Sol, and GPT-6 Luna. GPT-6 Astra Ultrafast is 6× Standard, but token logs do not identify Ultrafast reliably and the CLI does not infer it.

`codex-auto-review` follows the current GPT-5.6 Luna rate; its prior GPT-5.3-Codex-equivalent rate remains versioned for historical sessions. *GPT-6 Astra Law is restricted to selected law firms.

> AI-assisted – Documentation and pricing-reference update generated with AI assistance; human review required before release.
