// @ai-assisted @risk:LOW — Credit estimates verified with synthetic token counters.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { getTotalsForFiles } = require('../lib/analyzer');
const catalog = require('../lib/pricings.json');

const cli = path.resolve(__dirname, '../bin/cli.js');

function fixture(t) {
    const tempRoot = path.resolve(os.tmpdir());
    const dir = fs.mkdtempSync(path.join(tempRoot, 'codex-tokens-pricing-'));
    t.after(() => {
        assert.equal(path.dirname(dir), tempRoot);
        assert.ok(path.basename(dir).startsWith('codex-tokens-pricing-'));
        fs.rmSync(dir, { recursive: true, force: true });
    });

    function session(name, day, calls, flat = false) {
        const folder = path.join(dir, '.codex', 'sessions', ...(flat ? [] : day.split('-')));
        fs.mkdirSync(folder, { recursive: true });
        const file = path.join(folder, name + '.jsonl');
        const lines = [];
        const totals = { input_tokens: 0, cached_input_tokens: 0, output_tokens: 0, total_tokens: 0 };
        for (const { model, timestamp, input = 1_000_000, cached = 0, output = 0 } of calls) {
            totals.input_tokens += input;
            totals.cached_input_tokens += cached;
            totals.output_tokens += output;
            totals.total_tokens += input + output;
            lines.push(JSON.stringify({ type: 'turn_context', payload: { model } }));
            lines.push(JSON.stringify({
                type: 'event_msg', timestamp,
                payload: { type: 'token_count', info: { total_token_usage: totals } }
            }));
        }
        fs.writeFileSync(file, lines.join('\n'));
        const mtime = new Date(calls.at(-1).timestamp || day + 'T12:00:00Z');
        fs.utimesSync(file, mtime, mtime);
        return { path: file, mtimeMs: mtime.getTime() };
    }

    function invoke(args, input = '') {
        const init = "const dir = process.argv.splice(1,1)[0]; require('node:os').homedir = () => dir; require(process.argv[1]);";
        const result = spawnSync(process.execPath, ['-e', init, dir, cli, ...args], {
            cwd: dir, input, encoding: 'utf8', timeout: 8000,
            env: { ...process.env, CODEX_HOME: path.join(dir, '.codex'), CODEX_THREAD_ID: '', TZ: 'UTC' }
        });
        assert.ifError(result.error);
        assert.equal(result.status, 0, result.stderr);
        return result.stdout;
    }

    function stop(event) {
        return JSON.parse(invoke(['--hook', 'Stop'], JSON.stringify(event))).systemMessage;
    }

    return { session, report: (...args) => invoke(args), stop };
}

test('published Standard rates price uncached input, cache reads and output separately', async t => {
    const { session } = fixture(t);
    const rows = [
        ['gpt-6.2-astra', 200, 10, 1000],
        ['gpt-6.2-astra-law', 200, 10, 1000],
        ['gpt-6.2-sol-2026-11-17', 50, 2.5, 250],
        ['gpt-6.1-sol', 50, 2.5, 250],
        ['gpt-6.1-terra', 25, 1.25, 125],
        ['gpt-6-astra-law', 250, 25, 1250],
        ['gpt-6-sol', 50, 5, 250],
        ['gpt-6-luna', 2.5, 0.25, 12.5],
        ['gpt-6-rosalind', 250, 25, 1250],
        ['gpt-5.5-rosalind-discovery', 125, 12.5, 625],
        ['gpt-rosalind-research', 125, 12.5, 625],
        ['gpt-6-cyber', 500, 50, 2500],
        ['gpt-5.5-cyber-preview', 312.5, 31.25, 1875],
        ['gpt-5.6-cyber', 312.5, 31.25, 1875],
        ['gpt-daybreak-red-latest', 312.5, 31.25, 1875],
        ['gpt-daybreak-blue-latest', 125, 12.5, 750],
        ['gpt-5.6-terra', 50, 5, 300],
        ['gpt-5.6-luna', 5, 0.5, 30],
        ['gpt-image-2 (image)', 200, 50, 750],
        ['gpt-image-2 (text)', 125, 31.25, 250]
    ];
    for (const [model, input, cached, output] of rows) {
        const file = session('rates', '2026-12-11', [{ model, input: 3_000_000, cached: 1_000_000, output: 50_000 }]);
        const stats = await getTotalsForFiles([file]);
        assert.equal(stats.credits, 2 * input + cached + 0.05 * output, model);
        assert.equal(stats.tokens, 3_050_000);
        assert.equal(stats.unpricedTurns, 0);
    }
});

test('resumed sessions use the event day and disclose the undocumented Sol transition', async t => {
    const { session, report } = fixture(t);
    const file = session('resumed', '2026-11-30', [
        { model: 'gpt-5.6-sol', timestamp: '2026-11-30T12:00:00Z' },
        { model: 'gpt-5.6-sol', timestamp: '2026-12-04T12:00:00Z' },
        { model: 'gpt-5.6-sol', timestamp: '2026-12-07T12:00:00Z' }
    ]);
    assert.deepEqual(await getTotalsForFiles([file]), { tokens: 3_000_000, credits: 225, unpricedTurns: 1 });
    const detail = report('range', '2026-12-07', '2026-12-07');
    assert.match(detail, /Standard Billing Tier\)\s*: 125\.00 credits/);
    const uncertain = report('range', '2026-12-04', '2026-12-04', '-a', '2026-12-04:100');
    assert.match(uncertain, /gpt-5\.6-sol[^\n]+N\/A/);
    assert.match(uncertain, /Fast inference skipped/);
    assert.match(JSON.parse(report('--hook', 'Stop')).systemMessage, /225\.00 crédits au tarif Standard \(partiel/);
});

test('historic paid review, free auto-review, unknown models and regular code review stay distinct', async t => {
    const { session, report } = fixture(t);
    const file = session('review', '2026-10-05', [
        { model: 'codex-auto-review', timestamp: '2026-10-05T12:00:00Z' },
        { model: 'codex-auto-review', timestamp: '2026-10-06T12:00:00Z' },
        { model: 'gpt-5.3-codex', timestamp: '2026-10-06T12:00:00Z' },
        { model: 'unlisted-model', timestamp: '2026-10-06T12:00:00Z' }
    ]);
    assert.deepEqual(await getTotalsForFiles([file]), { tokens: 4_000_000, credits: 48.75, unpricedTurns: 1 });
    const detail = report('range', '2026-10-06', '2026-10-06');
    assert.match(detail, /codex-auto-review[^\n]+\| 0\.00/);
    assert.match(detail, /unlisted-model[^\n]+N\/A/);
    assert.match(detail, /43\.75 credits \(partial\)/);
});

test('a mixed-model session only earns a Fast premium on its eligible calls', t => {
    const { session, report } = fixture(t);
    session('mixed', '2026-12-11', [
        { model: 'gpt-6.2-sol' },
        { model: 'gpt-6.2-astra-law' }
    ]);
    const result = report('current', '-a', '2026-12-11:300');
    assert.match(result, /mixed\.jsonl[^\n]+250\.00 -> Fast: 300\.00/);
    const business = report('current', '--business-seat', '-a', '2026-12-11:300');
    assert.doesNotMatch(business, /Possible Fast surcharge for/);
    assert.match(business, /250\.00 credits/);
});

test('Business Fast promotion applies only to its inclusive dates, even across a calendar year', t => {
    const { session, report } = fixture(t);
    const days = ['2026-11-23', '2026-11-24', '2026-12-31', '2027-01-01'];
    session('promo', days[0], days.map(day => ({ model: 'gpt-6.1-terra', timestamp: day + 'T12:00:00Z' })));
    const totals = days.map(day => day + ':50').join(',');
    const result = report('range', days[0], days.at(-1), '-a', totals, '--business-seat');
    assert.equal((result.match(/Standard: 25\.00 -> Fast: 50\.00/g) || []).length, 2);
    assert.match(result, /Adjusted Total Credits[^\n]+150\.00 credits/);
    const nextYear = report('range', days.at(-1), days.at(-1), '-a', '2027-01-01:50', '--business-seat');
    assert.match(nextYear, /Standard: 25\.00 -> Fast: 50\.00/);
});

test('date ranges also include timestamped calls from flat imported files', t => {
    const { session, report } = fixture(t);
    session('flat', '2026-12-10', [
        { model: 'gpt-6.2-sol', timestamp: '2026-12-10T12:00:00Z' },
        { model: 'gpt-6.2-astra', timestamp: '2026-12-11T12:00:00Z' }
    ], true);
    assert.match(report('range', '2026-12-10', '2026-12-10'), /Standard Billing Tier\)\s*: 50\.00 credits/);
});

test('each new rate begins on its catalog date and does not backfill an earlier day', async t => {
    const { session } = fixture(t);
    const file = session('launch', '2026-11-16', [
        { model: 'gpt-6.2-astra', timestamp: '2026-11-16T12:00:00Z' },
        { model: 'gpt-6.2-astra', timestamp: '2026-11-17T12:00:00Z' }
    ]);
    assert.deepEqual(await getTotalsForFiles([file]), { tokens: 2_000_000, credits: 200, unpricedTurns: 1 });
});

test('historical rates are ordered, non-overlapping and preserve the original tariff periods', () => {
    for (const [model, history] of Object.entries(catalog)) {
        for (const [index, rate] of history.entries()) {
            assert.ok(!rate.endDate || rate.startDate <= rate.endDate, model);
            if (index) assert.ok(history[index - 1].endDate && history[index - 1].endDate < rate.startDate, model);
            for (const value of [rate.input, rate.cached, rate.output]) assert.ok(Number.isFinite(value) && value >= 0, model);
        }
    }
    assert.equal(catalog['gpt-5.6-sol'][0].output, 750);
    assert.equal(catalog['gpt-5.6-sol'][1].output, 500);
    assert.equal(catalog['gpt-6-astra-law'][0].input, 312.5);
    assert.equal(catalog['gpt-5.5-cyber'][0].input, 500);
});

// @ai-assisted @risk:LOW — Check the actual Stop hook input when sessions overlap.
test('Stop follows the requested transcript even when a free auto-review is newer', t => {
    const { session, stop } = fixture(t);
    const astra = session('astra', '2026-12-14', [
        { model: 'gpt-6.2-astra', timestamp: '2026-12-14T08:00:00Z', input: 10000, cached: 5000, output: 1000 }
    ]);
    session('review', '2026-12-14', [{ model: 'codex-auto-review' }]);
    assert.match(stop({ transcript_path: astra.path, session_id: 'astra' }), /2\.05 crédits/);
});

test('Stop resolves the session id or reports unavailable counters without borrowing a different session', t => {
    const { session, stop } = fixture(t);
    session('rollout-2026-12-12T10-00-00-abc', '2026-12-12', [{ model: 'gpt-6.2-astra' }]);
    session('newest', '2026-12-14', [{ model: 'gpt-6.2-sol' }]);
    assert.match(stop({ transcript_path: null, session_id: 'abc' }), /200\.00 crédits/);
    assert.match(stop({ session_id: 'unknown' }), /indisponible/i);
    const empty = session('empty', '2026-12-14', [{ model: 'gpt-6.2-astra', input: 0 }]);
    assert.match(stop({ transcript_path: empty.path }), /indisponible/i);
});

test('GPT-6.3 Astra uses its launch date, cache rate, output rate and Fast eligibility', t => {
    const { session, stop, report } = fixture(t);
    const file = session('astra', '2026-12-11', [
        { model: 'gpt-6.3-astra', input: 10000, cached: 5000, output: 1000 }
    ]);
    assert.match(stop({ transcript_path: file.path }), /2\.05 crédits/);
    assert.match(report('current', '-a', '2026-12-11:4.10'), /Standard: 2\.05 -> Fast: 4\.10/);
    assert.doesNotMatch(report('current', '--business-seat', '-a', '2026-12-11:4.10'), /Possible Fast surcharge/);
    const early = session('early', '2026-12-10', [{ model: 'gpt-6.3-astra' }]);
    assert.match(stop({ transcript_path: early.path }), /sans tarif/);
});

test('Stop distinguishes missing rates, tiny positive amounts and free auto-review', t => {
    const { session, stop } = fixture(t);
    const message = model => stop({ transcript_path: session('one', '2026-12-14', [{ model, input: 1 }]).path });
    assert.doesNotMatch(message('unknown-model'), /0\.00 crédits/);
    assert.match(message('gpt-6.2-astra'), /< 0\.01 crédit/);
    assert.match(message('codex-auto-review'), /0\.00 crédits/);
});
