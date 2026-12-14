#!/usr/bin/env node
/**
 * Codex Tokens CLI - Executable Entrypoint
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const { getJsonlFiles, formatDate, processFile, runAnalysis, getTotalsForFiles } = require('../lib/analyzer');

const CODEX_DIR = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
const DEFAULT_SESSIONS_DIR = path.join(CODEX_DIR, 'sessions');

// @ai-assisted @risk:LOW — Hook and brief reports distinguish free usage from a missing rate.
function formatCredits(stats) {
    if (stats.unpricedTurns && stats.credits === 0) {
        return `crédits indéterminés (${stats.unpricedTurns} appel(s) sans tarif)`;
    }
    const value = stats.credits > 0 && stats.credits < 0.005 ? '< 0.01' : stats.credits.toFixed(2);
    const amount = value + ' crédits au tarif Standard';
    return stats.unpricedTurns ? amount + ' (partiel, ' + stats.unpricedTurns + ' appel(s) sans tarif)' : amount;
}

// @ai-assisted @risk:MED — A newer transcript may belong to a parallel agent or a free auto-review.
async function readStopEvent() {
    if (process.stdin.isTTY) return null;
    process.stdin.setEncoding('utf8');
    let input = '';
    for await (const chunk of process.stdin) input += chunk;
    if (!input.trim()) return null;
    try {
        return JSON.parse(input) ?? {};
    } catch {
        return {};
    }
}

async function latestActiveSession(files) {
    files.sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const file of files) {
        const session = await processFile(file.path, file.mtimeMs);
        if (session.deltas.length) return file;
    }
    return files[0];
}

async function stopSession(event, sessionsDir) {
    const transcript = event?.transcript_path;
    if (typeof transcript === 'string' && path.isAbsolute(transcript) && transcript.endsWith('.jsonl')) {
        const stat = fs.statSync(transcript, { throwIfNoEntry: false });
        if (stat?.isFile()) return { path: transcript, mtimeMs: stat.mtimeMs };
    }

    const id = event?.session_id || process.env.CODEX_THREAD_ID;
    if (event && !id) return null;
    if (!fs.existsSync(sessionsDir)) return null;
    const files = getJsonlFiles(sessionsDir);
    if (!id) return latestActiveSession(files); // Manual --hook Stop without Codex input.
    return files.find(file => file.name === `${id}.jsonl` || file.name.endsWith(`-${id}.jsonl`));
}

async function reportStop(sessionsDir) {
    let systemMessage = 'Consommation de la session indisponible.';
    try {
        const file = await stopSession(await readStopEvent(), sessionsDir);
        if (file) {
            const stats = await getTotalsForFiles([file]);
            if (stats.tokens > 0) {
                systemMessage = `Consommation session : ${stats.tokens.toLocaleString()} tokens, ${formatCredits(stats)}. Utilisez la commande codex-tokens dans votre terminal ou le skill $codex-tokens pour plus d'infos.`;
            }
        }
    } catch (error) {
        if (!['ENOENT', 'EACCES', 'EPERM', 'EBUSY'].includes(error.code)) throw error;
    }
    console.log(JSON.stringify({ continue: true, suppressOutput: false, systemMessage }));
}

/**
 * Main command router
 */
async function main() {
    const args = process.argv.slice(2);
    
    // Commands: help, current, week, month, year, range
    let command = "current"; // Default command is "current"
    let commandArgs = [];
    let adminCostsArg = null;
    let businessSeat = false;
    let sessionsDir = DEFAULT_SESSIONS_DIR;
    let hookMode = false;
    let hookEventName = null;
    let cliBriefMode = false;

    // Command parser
    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        if (arg === '--hook' || arg === '--json') {
            hookMode = true;
            if (i + 1 < args.length && !args[i+1].startsWith('-')) {
                hookEventName = args[i+1];
                i++;
            }
        } else if (arg === '--business-seat') {
            businessSeat = true;
        } else if (arg === '--cli') {
            cliBriefMode = true;
        } else if (arg === '-a' || arg === '--admin-costs') {
            adminCostsArg = args[++i];
        } else if (arg === '-h' || arg === '--help' || arg === 'help') {
            command = "help";
        } else if (['current', 'week', 'month', 'year', 'range'].includes(arg)) {
            command = arg;
        } else if (!arg.startsWith('-')) {
            // If it's a positional argument and not a command, it's a command argument
            commandArgs.push(arg);
        }
    }

    if (command === "help") {
        printHelp();
        return;
    }

    if (hookEventName === 'Stop') {
        await reportStop(sessionsDir);
        return;
    }

    if (hookMode || cliBriefMode) {
        // Find session files
        if (!fs.existsSync(sessionsDir)) {
            console.error(`Error: Codex sessions directory '${sessionsDir}' does not exist.`);
            process.exit(1);
        }
        const allFiles = getJsonlFiles(sessionsDir);
        if (allFiles.length === 0) {
            if (cliBriefMode) {
                console.log("Aucune session Codex trouvée.");
            } else {
                console.log(JSON.stringify({
                    continue: true,
                    suppressOutput: false,
                    systemMessage: "Aucune session Codex trouvée."
                }, null, 2));
            }
            return;
        }

        const sessionToAnalyze = await latestActiveSession(allFiles);
        const sessionStats = await getTotalsForFiles([sessionToAnalyze]);

        // 2. Week: filter and get totals
        const today = new Date();
        const todayStr = formatDate(today);
        const dayOfWeek = today.getDay();
        const diffToMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
        const monday = new Date(today);
        monday.setDate(today.getDate() - diffToMonday);
        const startOfWeek = formatDate(monday);
        const weekStats = await getTotalsForFiles(allFiles, { start: startOfWeek, end: todayStr });

        // 3. Month: filter and get totals
        const startOfMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-01`;
        const monthStats = await getTotalsForFiles(allFiles, { start: startOfMonth, end: todayStr });

        const message = `session : ${sessionStats.tokens.toLocaleString()} tokens, ${formatCredits(sessionStats)} | cette semaine : ${weekStats.tokens.toLocaleString()} tokens, ${formatCredits(weekStats)} | ce mois-ci : ${monthStats.tokens.toLocaleString()} tokens, ${formatCredits(monthStats)}. Utilisez la commande codex-tokens dans votre terminal ou le skill $codex-tokens pour plus d'infos.`;

        if (cliBriefMode) {
            console.log(message);
        } else {
            const hookOutput = {
                continue: true,
                suppressOutput: false,
                systemMessage: message
            };

            if (hookEventName === "SessionStart") {
                hookOutput.hookSpecificOutput = {
                    hookEventName: "SessionStart",
                    additionalContext: `Codex tokens usage brief summary displayed to user.`
                };
            }

            console.log(JSON.stringify(hookOutput, null, 2));
        }
        return;
    }

    // Intercept console.log if in hookMode
    const logBuffer = [];
    const originalConsoleLog = console.log;
    if (hookMode) {
        console.log = (...logArgs) => {
            const line = logArgs.map(arg => typeof arg === 'object' ? JSON.stringify(arg) : arg).join(' ');
            logBuffer.push(line);
        };
    }

    try {
        // Load admin costs
        let adminCosts = {};
        if (adminCostsArg) {
            if (fs.existsSync(adminCostsArg)) {
                try {
                    const fileContent = fs.readFileSync(adminCostsArg, 'utf8');
                    adminCosts = JSON.parse(fileContent);
                    console.log(`Loaded admin billing totals from JSON file: '${adminCostsArg}'`);
                } catch (err) {
                    console.error(`Error reading JSON file ${adminCostsArg}: ${err.message}`);
                    process.exit(1);
                }
            } else {
                try {
                    const pairs = adminCostsArg.split(',');
                    for (const pair of pairs) {
                        const [d, c] = pair.split(':');
                        if (d && c) {
                            adminCosts[d.trim()] = parseFloat(c.trim());
                        }
                    }
                } catch (err) {
                    console.error(`Error parsing --admin-costs string '${adminCostsArg}'. Format must be YYYY-MM-DD:credits. Error: ${err.message}`);
                    process.exit(1);
                }
            }
        } else {
            // Look for default admin_costs.json in current directory or project root
            if (fs.existsSync("admin_costs.json")) {
                try {
                    const fileContent = fs.readFileSync("admin_costs.json", 'utf8');
                    adminCosts = JSON.parse(fileContent);
                    console.log("Loaded admin billing totals from local 'admin_costs.json' file.");
                } catch (err) {}
            }
        }

        // Scan for all files
        if (!fs.existsSync(sessionsDir)) {
            console.error(`Error: Codex sessions directory '${sessionsDir}' does not exist.`);
            process.exit(1);
        }
        const allFiles = getJsonlFiles(sessionsDir);

        if (allFiles.length === 0) {
            console.log(`No session logs found in '${sessionsDir}'.`);
            return;
        }

        // Dispatch commands
        const today = new Date();
        const todayStr = formatDate(today);

        switch (command) {
            case 'current': {
                const sessionToAnalyze = await latestActiveSession(allFiles);
                await runAnalysis([sessionToAnalyze], `Active Session (${sessionToAnalyze.name})`, adminCosts, { businessSeat });
                break;
            }

            case 'week': {
                // Find Monday of the current week
                const dayOfWeek = today.getDay();
                const diffToMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
                const monday = new Date(today);
                monday.setDate(today.getDate() - diffToMonday);
                const startOfWeek = formatDate(monday);
                
                const period = { start: startOfWeek, end: todayStr };
                await runAnalysis(allFiles, `Current Week (${startOfWeek} to ${todayStr})`, adminCosts, { businessSeat, period });
                break;
            }

            case 'month': {
                const startOfMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-01`;
                const period = { start: startOfMonth, end: todayStr };
                await runAnalysis(allFiles, `Current Month (${startOfMonth} to ${todayStr})`, adminCosts, { businessSeat, period });
                break;
            }

            case 'year': {
                const startOfYear = `${today.getFullYear()}-01-01`;
                const period = { start: startOfYear, end: todayStr };
                await runAnalysis(allFiles, `Current Year (${startOfYear} to ${todayStr})`, adminCosts, { businessSeat, period });
                break;
            }

            case 'range': {
                let start = commandArgs[0];
                let end = commandArgs[1];

                if (!start || !end) {
                    console.error("Error: 'range' command requires <start_date> and <end_date> arguments in YYYY-MM-DD format.");
                    console.log("Usage: codex-tokens range YYYY-MM-DD YYYY-MM-DD");
                    process.exit(1);
                }

                const period = { start, end };
                await runAnalysis(allFiles, `Custom Range (${start} to ${end})`, adminCosts, { businessSeat, period });
                break;
            }

            default:
                printHelp();
                break;
        }
    } finally {
        if (hookMode) {
            console.log = originalConsoleLog;
            const reportText = logBuffer.join('\n');
            const hookOutput = {
                continue: true,
                suppressOutput: false,
                systemMessage: reportText
            };
            if (hookEventName === "SessionStart") {
                hookOutput.hookSpecificOutput = {
                    hookEventName: "SessionStart",
                    additionalContext: `Codex tokens usage analyzed automatically for ${command}.`
                };
            }
            console.log(JSON.stringify(hookOutput, null, 2));
        }
    }
}

function printHelp() {
    console.log(`
Codex Tokens CLI - Tool usage guide
===================================
A CLI tool to analyze your real-time token & credit consumption in Codex sessions.

Available Commands:
  codex-tokens                   Analyzes and reports on your current active session.
  codex-tokens current           Same as above.
  codex-tokens week              Analyzes and aggregates usage for the current week (Mon-Sun).
  codex-tokens month             Analyzes and aggregates usage for the current month.
  codex-tokens year              Analyzes and aggregates usage for the current year.
  codex-tokens range <S> <E>     Analyzes usage between Start date <S> and End date <E> (YYYY-MM-DD).

Options:
  -a, --admin-costs <arg>        Provide daily Admin credit totals to estimate possible Fast surcharges.
                                 Can be a comma-separated list 'YYYY-MM-DD:credits,YYYY-MM-DD:credits'
                                 or a path to a JSON configuration file.
  --business-seat                Apply the dated Business Standard/Premium Fast credit promotion.
  --cli                          Display only a brief, single-line summary of session, week, and month statistics.
  -h, --help                     Display this help manual.

Examples:
  codex-tokens
  codex-tokens week
  codex-tokens month -a "2026-06-03:3233.80"
  codex-tokens range 2026-06-01 2026-06-15 --admin-costs admin_costs.json
`);
}

main().catch(err => {
    console.error("Unhandled CLI Error:", err);
    process.exit(1);
});
