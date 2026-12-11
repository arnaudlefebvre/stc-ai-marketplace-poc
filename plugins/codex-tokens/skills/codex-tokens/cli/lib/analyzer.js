const fs = require('fs');
const path = require('path');
const readline = require('readline');

// Official Rate Card History
const PRICING_HISTORY = require('./pricings.json');

// @ai-assisted @risk:MED — Dated ChatGPT credit rates and model IDs found in Codex sessions.
const MODEL_ALIASES = new Map([
    ['gpt-daybreak-blue-latest', 'daybreak-blue'],
    ['gpt-daybreak-red-latest', 'daybreak-red'],
    ['gpt-5.5-cyber-preview', 'gpt-5.5-cyber'],
    ['gpt-5.6-cyber', 'daybreak-red'],
    ['gpt-5.5-rosalind-research', 'gpt-rosalind-research'],
    ['gpt-5.5-rosalind-discovery', 'gpt-rosalind-discovery'],
    ['gpt-6-rosalind-research', 'gpt-6-rosalind'],
    ['gpt-image-2 (image)', 'gpt-image-2-image'],
    ['gpt-image-2 (text)', 'gpt-image-2-text']
]);

function getRatesForModelAndDate(model, day) {
    const baseId = model.replace(/-\d{4}-\d{2}-\d{2}$/, '');
    const history = PRICING_HISTORY[MODEL_ALIASES.get(baseId) || baseId];
    if (!Array.isArray(history)) return null;

    return history.find(rate => day >= rate.startDate && (!rate.endDate || day <= rate.endDate)) || null;
}

function standardCredits(delta, rates) {
    if (!rates) return null;
    const uncached = delta.input - delta.cached;
    return (uncached * rates.input + delta.cached * rates.cached + delta.output * rates.output) / 1_000_000;
}

function fastPremium(credits, rates, day, businessSeat) {
    if (businessSeat && day >= '2026-11-24' && day <= '2026-12-31') return 0;
    return credits * ((rates.fastMultiplier || 1) - 1);
}

/**
 * Recursively scans directory to find all .jsonl files with their mtime
 */
function getJsonlFiles(dir) {
    let results = [];
    const list = fs.readdirSync(dir);
    list.forEach(file => {
        const fullPath = path.join(dir, file);
        const stat = fs.statSync(fullPath);
        if (stat && stat.isDirectory()) {
            results = results.concat(getJsonlFiles(fullPath));
        } else if (file.endsWith('.jsonl')) {
            results.push({
                path: fullPath,
                name: file,
                mtimeMs: stat.mtimeMs
            });
        }
    });
    return results;
}

/**
 * Resolves day (YYYY-MM-DD) from file path or modification time
 */
function getFileDay(filePath, mtimeMs) {
    return getFolderDay(filePath) || formatDate(new Date(mtimeMs));
}

function getFolderDay(filePath) {
    const datePath = filePath.match(/(?:^|[\\/])(\d{4})[\\/](\d{2})[\\/](\d{2})[\\/]/);
    return datePath ? datePath.slice(1).join('-') : null;
}

function formatDate(date) {
    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
}

function filesForPeriod(files, period) {
    if (!period) return files;
    return files.filter(file => {
        const firstDay = getFolderDay(file.path);
        if (!firstDay) return true; // A flat or imported file can contain older events than its mtime.
        const modifiedDay = formatDate(new Date(file.mtimeMs));
        return firstDay <= period.end && (firstDay >= period.start || modifiedDay >= period.start);
    });
}

/**
 * Parses a single JSONL file line-by-line asynchronously
 */
async function processFile(filePath, mtimeMs, period = null) {
    const fileStream = fs.createReadStream(filePath);
    const rl = readline.createInterface({
        input: fileStream,
        crlfDelay: Infinity
    });

    let currentModel = "unknown";
    const dayStr = getFileDay(filePath, mtimeMs);

    let prevInput = 0;
    let prevCached = 0;
    let prevOutput = 0;
    let prevReasoning = 0;
    let prevTotal = 0;

    const deltas = [];

    for await (const line of rl) {
        try {
            if (!line.trim()) continue;
            const data = JSON.parse(line);
            const etype = data.type;
            const payload = data.payload || {};

            if (etype === 'turn_context') {
                const model = payload.model;
                if (typeof model === 'string' && model) {
                    currentModel = model;
                }
            } else if (etype === 'event_msg' && payload.type === 'token_count') {
                const info = payload.info || {};
                const totalUsage = info.total_token_usage || {};
                if (totalUsage && Object.keys(totalUsage).length > 0) {
                    const currInput = totalUsage.input_tokens || 0;
                    const currCached = totalUsage.cached_input_tokens || 0;
                    const currOutput = totalUsage.output_tokens || 0;
                    const currReasoning = totalUsage.reasoning_output_tokens || 0;
                    const currTotal = totalUsage.total_tokens || 0;

                    if (currTotal > prevTotal) {
                        const deltaInput = currInput - prevInput;
                        const deltaCached = currCached - prevCached;
                        const deltaOutput = currOutput - prevOutput;
                        const deltaReasoning = currReasoning - prevReasoning;
                        const deltaTotal = currTotal - prevTotal;

                        const timestamp = Date.parse(data.timestamp);
                        const day = Number.isFinite(timestamp) ? formatDate(new Date(timestamp)) : dayStr;
                        deltas.push({
                            model: currentModel,
                            day,
                            input: deltaInput,
                            cached: deltaCached,
                            output: deltaOutput,
                            reasoning: deltaReasoning,
                            total: deltaTotal
                        });

                        prevInput = currInput;
                        prevCached = currCached;
                        prevOutput = currOutput;
                        prevReasoning = currReasoning;
                        prevTotal = currTotal;
                    }
                }
            }
        } catch (e) {
            // Ignore parse errors on bad lines
        }
    }

    return {
        filePath: filePath,
        fileName: path.basename(filePath),
        day: dayStr,
        model: currentModel,
        deltas: period ? deltas.filter(d => d.day >= period.start && d.day <= period.end) : deltas
    };
}

/**
 * Core Analyzer and Output Generator
 */
async function runAnalysis(filesList, timeframeName, adminCosts = null, { businessSeat = false, period = null } = {}) {
    const modelStats = Object.create(null);
    const fileStats = [];
    let sessionsAnalyzed = 0;
    let unpricedTurns = 0;

    for (const fileObj of filesForPeriod(filesList, period)) {
        const fileResult = await processFile(fileObj.path, fileObj.mtimeMs, period);
        if (period && !fileResult.deltas.length) continue;
        sessionsAnalyzed++;
        const fileDays = new Map();

        for (const d of fileResult.deltas) {
            const { model, day } = d;
            if (!modelStats[model]) {
                modelStats[model] = { input: 0, cached: 0, output: 0, reasoning: 0, total: 0, turns: 0, credits: 0, unpriced: 0 };
            }
            if (!fileDays.has(day)) {
                fileDays.set(day, { name: fileResult.fileName, day, models: new Set(), credits_std: 0, premium: 0, unpriced: false });
            }
            const fileDay = fileDays.get(day);
            fileDay.models.add(model);
            modelStats[model].input += d.input;
            modelStats[model].cached += d.cached;
            modelStats[model].output += d.output;
            modelStats[model].reasoning += d.reasoning;
            modelStats[model].total += d.total;
            modelStats[model].turns += 1;

            const rates = getRatesForModelAndDate(model, day);
            const credits = standardCredits(d, rates);
            if (credits === null) {
                modelStats[model].unpriced++;
                unpricedTurns++;
                fileDay.unpriced = true;
            } else {
                modelStats[model].credits += credits;
                fileDay.credits_std += credits;
                fileDay.premium += fastPremium(credits, rates, day, businessSeat);
            }
        }
        fileStats.push(...fileDays.values());
    }

    if (!sessionsAnalyzed) {
        console.log(`No session logs found for the timeframe: '${timeframeName}'.`);
        return;
    }
    console.log(`Analyzing ${sessionsAnalyzed} session file(s) for ${timeframeName}...`);

    // Print Report
    console.log("\n" + "=".repeat(90));
    console.log(`                      CODEX TOKEN & CREDIT USAGE REPORT`);
    console.log(`                      Timeframe: ${timeframeName.toUpperCase()}`);
    console.log("=".repeat(90));

    // 1. Global Summary
    let totalInput = 0;
    let totalCached = 0;
    let totalOutput = 0;
    let totalTokens = 0;
    let totalTurns = 0;

    for (const m in modelStats) {
        totalInput += modelStats[m].input;
        totalCached += modelStats[m].cached;
        totalOutput += modelStats[m].output;
        totalTokens += modelStats[m].total;
        totalTurns += modelStats[m].turns;
    }

    const cacheHitRate = totalInput > 0 ? (totalCached / totalInput * 100) : 0;

    console.log("\n[GLOBAL SUMMARY]");
    console.log(`  Sessions Analyzed   : ${sessionsAnalyzed}`);
    console.log(`  Total LLM Calls     : ${totalTurns.toLocaleString()}`);
    console.log(`  Total Input Tokens  : ${totalInput.toLocaleString()}`);
    console.log(`  Total Cached Tokens : ${totalCached.toLocaleString()} (Cache Hit Rate: ${cacheHitRate.toFixed(2)}%)`);
    console.log(`  Total Output Tokens : ${totalOutput.toLocaleString()}`);
    console.log(`  Total Tokens        : ${totalTokens.toLocaleString()}`);

    // 2. Results by Model
    console.log("\n" + "-".repeat(90));
    console.log(`${'MODEL NAME'.padEnd(18)} | ${'TURNS'.padEnd(6)} | ${'INPUT TOKENS'.padEnd(14)} | ${'CACHED TOKENS'.padEnd(14)} | ${'OUTPUT TOKENS'.padEnd(12)} | ${'STD CREDITS'.padEnd(12)}`);
    console.log("-".repeat(90));

    let totalStdCredits = 0.0;
    const sortedModels = Object.keys(modelStats).sort();
    for (const model of sortedModels) {
        const s = modelStats[model];
        const credits = s.credits;
        totalStdCredits += credits;
        let displayCredits = credits.toFixed(2);
        if (s.unpriced === s.turns) displayCredits = 'N/A';
        else if (s.unpriced) displayCredits += ' (partial)';

        console.log(`${model.padEnd(18)} | ${s.turns.toString().padEnd(6)} | ${s.input.toLocaleString().padEnd(14)} | ${s.cached.toLocaleString().padEnd(14)} | ${s.output.toLocaleString().padEnd(12)} | ${displayCredits.padEnd(12)}`);
    }

    console.log("-".repeat(90));
    console.log(`${'TOTAL'.padEnd(18)} | ${totalTurns.toString().padEnd(6)} | ${totalInput.toLocaleString().padEnd(14)} | ${totalCached.toLocaleString().padEnd(14)} | ${totalOutput.toLocaleString().padEnd(12)} | ${totalStdCredits.toFixed(2).padEnd(12)}`);

    if (unpricedTurns) {
        console.log(`Partial credit total: no published rate in the catalog for ${unpricedTurns} call(s). Their tokens are included.`);
    }

    // 3. Fast Mode Analysis
    console.log("\n" + "-".repeat(90));
    console.log("[FAST MODE ANALYSIS - DYNAMIC DETECTION]");
    console.log("By default, the Rate Card assumes Standard billing tier (1.0x).");
    const fastModels = Object.keys(PRICING_HISTORY).filter(key => PRICING_HISTORY[key].some(rate => rate.fastMultiplier));
    console.log(`Fast mode usually costs 2x Standard on purchased credits for ${fastModels.join(', ')}.`);
    console.log(`Business Standard/Premium seats pay 1x for eligible Fast usage from 2026-11-24 through 2026-12-31 (${businessSeat ? 'applied' : 'use --business-seat for those seats'}).`);
    console.log("Ultrafast is outside Fast inference. On purchased credits GPT-6 Astra and GPT-6.1 Sol cost 6x. GPT-6.2 Astra/Sol cost 3x through 2027-02-28, then 6x (Pacific time).");

    const partialLabel = unpricedTurns ? " (partial)" : "";
    let totalAddedCredits = 0.0;

    if (adminCosts && Object.keys(adminCosts).length > 0) {
        console.log("\nChecking discrepancies for provided daily admin billing totals:");
        const sortedDays = Object.keys(adminCosts).sort();
        for (const day of sortedDays) {
            const targetBilling = adminCosts[day];
            const dayFiles = fileStats.filter(f => f.day === day);
            if (dayFiles.length === 0) continue;
            if (dayFiles.some(file => file.unpriced)) {
                console.log(`   - ${day}: incomplete Standard pricing. Fast inference skipped.`);
                continue;
            }

            const dayStdSum = dayFiles.reduce((sum, f) => sum + f.credits_std, 0);
            const targetDiff = targetBilling - dayStdSum;

            if (targetDiff < -0.5) {
                console.log(`   - ${day}: billing is below the Standard estimate. Fast inference skipped.`);
            } else if (targetDiff > 0.5) {
                console.log(`\n[>] Detecting Fast Mode sessions for ${day}:`);
                console.log(`   Target billing: ${targetBilling.toFixed(2)} credits | Standard cost: ${dayStdSum.toFixed(2)} credits | Diff to explain: ${targetDiff > 0 ? '+' : ''}${targetDiff.toFixed(2)}`);

                // Subset-sum DP solver
                const roundedFiles = dayFiles
                    .map((f, idx) => ({ idx, val: Math.round(f.premium * 10) / 10 }))
                    .filter(f => f.val > 0);
                const targetRounded = Math.round(targetDiff * 10) / 10;

                let dp = { 0.0: [] };
                for (const file of roundedFiles) {
                    const newDp = { ...dp };
                    for (const sStr in dp) {
                        const s = parseFloat(sStr);
                        const subset = dp[sStr];
                        const newSum = Math.round((s + file.val) * 10) / 10;
                        if (newSum <= targetRounded + 50) {
                            if (newDp[newSum] === undefined || newDp[newSum].length > subset.length + 1) {
                                newDp[newSum] = [...subset, file.idx];
                            }
                        }
                    }
                    dp = newDp;
                }

                let closestKey = null;
                let minDiff = Infinity;
                for (const sStr in dp) {
                    const s = parseFloat(sStr);
                    const diff = Math.abs(s - targetRounded);
                    if (diff < minDiff) {
                        minDiff = diff;
                        closestKey = s;
                    }
                }

                if (minDiff < 5.0 && closestKey > 0) {
                    const fastIndices = dp[closestKey];
                    console.log(`   Possible Fast surcharge for ${fastIndices.length} session(s):`);
                    for (const idx of fastIndices) {
                        const f = dayFiles[idx];
                        console.log(`     - ${f.name} [${[...f.models].join(', ')}] (Standard: ${f.credits_std.toFixed(2)} -> Fast: ${(f.credits_std + f.premium).toFixed(2)})`);
                        totalAddedCredits += f.premium;
                    }
                } else {
                    console.log(`   [Error] Could not find a mathematically plausible combination of Fast Mode sessions to explain this difference.`);
                    console.log(`      (Closest match difference: ${minDiff.toFixed(2)} credits)`);
                }
            } else {
                console.log(`   - ${day}: Consistent with Standard pricing (${dayStdSum.toFixed(2)} credits).`);
            }
        }
        const adjustedTotalCredits = totalStdCredits + totalAddedCredits;
        console.log(`\nAdjusted Total Credits (Standard + possible Fast premium) : ${adjustedTotalCredits.toFixed(2)} credits${partialLabel}`);
    } else {
        console.log(`\nAdjusted Total Credits (Standard Billing Tier)         : ${totalStdCredits.toFixed(2)} credits${partialLabel}`);
        console.log("(Provide daily admin billing values via --admin-costs to detect Fast mode sessions.)");
    }

    console.log("=".repeat(90));
}

/**
 * Computes simple totals (tokens and standard credits) for a list of files
 */
async function getTotalsForFiles(filesList, period = null) {
    let totalTokens = 0;
    let totalStdCredits = 0;
    let unpricedTurns = 0;

    for (const fileObj of filesForPeriod(filesList, period)) {
        const fileResult = await processFile(fileObj.path, fileObj.mtimeMs, period);
        for (const d of fileResult.deltas) {
            totalTokens += d.total;
            const credits = standardCredits(d, getRatesForModelAndDate(d.model, d.day));
            if (credits === null) unpricedTurns++;
            else totalStdCredits += credits;
        }
    }

    return { tokens: totalTokens, credits: totalStdCredits, unpricedTurns };
}

module.exports = {
    getJsonlFiles,
    formatDate,
    getFileDay,
    processFile,
    runAnalysis,
    getTotalsForFiles
};
