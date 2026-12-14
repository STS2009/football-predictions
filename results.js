// Results & profitability tracker for the prediction log in data/history.json.
// Settlement model: 1 unit flat stake per pick, priced from the stored 1X2 odds.

const STAKE = 1;
const OUTCOME_KEY = { '1': 'home', 'X': 'draw', '2': 'away' };

function oddsForTip(tip, odds) {
    if (!odds || !tip) return null;
    const has = (k) => odds[k] && odds[k] !== 'N/A' && !isNaN(parseFloat(odds[k]));
    if (!has('home') || !has('draw') || !has('away')) return null;
    const price = (k) => parseFloat(odds[k]);

    if (tip.length === 1) {
        const k = OUTCOME_KEY[tip];
        return k && has(k) ? price(k) : null;
    }
    if (tip.length === 2 && /^[1X2]{2}$/.test(tip)) {
        // Double chance priced from the 1X2 market: 1 / (1/oA + 1/oB)
        const a = price(OUTCOME_KEY[tip[0]]);
        const b = price(OUTCOME_KEY[tip[1]]);
        return 1 / (1 / a + 1 / b);
    }
    return null;
}

function settle(records) {
    const bets = [];
    records.forEach((r) => {
        const tip = (r.short_tip || '').trim();
        const odd = oddsForTip(tip, r.odds);
        const graded = r.correct_1x2 === true || r.correct_1x2 === false;
        if (!odd || !graded) return;
        bets.push({
            date: (r.date || '').slice(0, 10),
            league: r.league || '-',
            match: `${r.home_team} v ${r.away_team}`,
            tip,
            odd,
            won: r.correct_1x2 === true,
            score: r.home_goals != null && r.away_goals != null ? `${r.home_goals}-${r.away_goals}` : '',
            pnl: r.correct_1x2 === true ? STAKE * (odd - 1) : -STAKE,
        });
    });
    bets.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    return bets;
}

function summarise(bets) {
    const staked = bets.length * STAKE;
    const returned = bets.reduce((s, b) => s + (b.won ? b.odd * STAKE : 0), 0);
    const wins = bets.filter((b) => b.won).length;

    let equity = 0;
    let peak = 0;
    let maxDD = 0;
    let streak = 0;
    let worstStreak = 0;
    let bestStreak = 0;
    const curve = [];
    bets.forEach((b) => {
        equity += b.pnl;
        peak = Math.max(peak, equity);
        maxDD = Math.min(maxDD, equity - peak);
        streak = b.won ? Math.max(streak, 0) + 1 : Math.min(streak, 0) - 1;
        bestStreak = Math.max(bestStreak, streak);
        worstStreak = Math.min(worstStreak, streak);
        curve.push(equity);
    });

    return {
        n: bets.length,
        wins,
        losses: bets.length - wins,
        hit: bets.length ? wins / bets.length : 0,
        staked,
        returned,
        profit: returned - staked,
        roi: staked ? (returned - staked) / staked : 0,
        avgOdd: bets.length ? bets.reduce((s, b) => s + b.odd, 0) / bets.length : 0,
        maxDD,
        bestStreak,
        worstStreak: Math.abs(worstStreak),
        curve,
        first: bets.length ? bets[0].date : '-',
        last: bets.length ? bets[bets.length - 1].date : '-',
    };
}

function groupBy(bets, keyFn) {
    const map = new Map();
    bets.forEach((b) => {
        const k = keyFn(b);
        if (!map.has(k)) map.set(k, []);
        map.get(k).push(b);
    });
    return [...map.entries()].map(([key, list]) => ({ key, ...summarise(list) }));
}

const fmtUnits = (v) => (v > 0 ? '+' : '') + v.toFixed(2) + 'u';
const fmtPct = (v) => (v * 100).toFixed(1) + '%';
const signClass = (v) => (v > 0 ? 'pos' : v < 0 ? 'neg' : 'flat');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function kpiCards(s, unpriced) {
    const card = (label, value, sub, cls = '') =>
        `<div class="kpi"><div class="k-label">${label}</div><div class="k-value ${cls}">${value}</div><div class="k-sub">${sub}</div></div>`;
    return [
        card('Settled bets', s.n, `${s.first} → ${s.last}`),
        card('Profit', fmtUnits(s.profit), `${s.staked.toFixed(0)}u staked`, signClass(s.profit)),
        card('ROI', fmtPct(s.roi), 'return per unit staked', signClass(s.roi)),
        card('Hit rate', fmtPct(s.hit), `${s.wins}W / ${s.losses}L`),
        card('Avg odds', s.avgOdd.toFixed(2), 'price per pick'),
        card('Max drawdown', s.maxDD.toFixed(2) + 'u', `worst run ${s.worstStreak} losses`, s.maxDD < 0 ? 'neg' : 'flat'),
        card('Not priced', unpriced, 'bets with no captured odds'),
    ].join('');
}

function equityChart(curve) {
    if (!curve.length) return '<div class="empty">No settled bets yet.</div>';
    const W = 900, H = 280, P = { t: 18, r: 16, b: 26, l: 46 };
    const values = [0, ...curve];
    const min = Math.min(...values), max = Math.max(...values);
    const span = Math.max(max - min, 1);
    const x = (i) => P.l + (i / Math.max(curve.length - 1, 1)) * (W - P.l - P.r);
    const y = (v) => P.t + (1 - (v - min) / span) * (H - P.t - P.b);

    const pts = curve.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
    const area = `${P.l},${y(0)} ${pts} ${x(curve.length - 1)},${y(0)}`;
    const last = curve[curve.length - 1];
    const stroke = last >= 0 ? '#10b981' : '#ef4444';
    const ticks = [min, min + span / 2, max].map((v) => v.toFixed(2));

    const gridLines = ticks
        .map((t, i) => {
            const v = min + (span * i) / 2;
            return `<line x1="${P.l}" y1="${y(v)}" x2="${W - P.r}" y2="${y(v)}" stroke="rgba(255,255,255,.07)" stroke-width="1"/>
                    <text x="${P.l - 8}" y="${y(v) + 4}" fill="#94a3b8" font-size="11" text-anchor="end">${t}u</text>`;
        })
        .join('');

    return `<svg class="equity" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Cumulative profit curve">
        ${gridLines}
        <line x1="${P.l}" y1="${y(0)}" x2="${W - P.r}" y2="${y(0)}" stroke="rgba(255,255,255,.22)" stroke-dasharray="4 4"/>
        <polygon points="${area}" fill="${stroke}" opacity="0.10"/>
        <polyline points="${pts}" fill="none" stroke="${stroke}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>
        <circle cx="${x(curve.length - 1)}" cy="${y(last)}" r="4" fill="${stroke}"/>
    </svg>`;
}

function statsTable(rows, firstCol, sortDesc = true, note = '') {
    if (!rows.length) return '<div class="empty">Nothing settled yet.</div>';
    const sorted = [...rows].sort((a, b) => (sortDesc ? b.profit - a.profit : a.key.localeCompare(b.key)));
    const body = sorted
        .map(
            (r) => `<tr>
            <td class="l">${esc(r.key)}</td>
            <td>${r.n}</td>
            <td>${fmtPct(r.hit)}</td>
            <td>${r.staked.toFixed(0)}u</td>
            <td class="${signClass(r.profit)}">${fmtUnits(r.profit)}</td>
            <td class="${signClass(r.roi)}">${fmtPct(r.roi)}</td>
        </tr>`
        )
        .join('');
    return `<table>
        <thead><tr><th class="l">${firstCol}</th><th>Bets</th><th>Hit</th><th>Staked</th><th>P&amp;L</th><th>ROI</th></tr></thead>
        <tbody>${body}</tbody>
    </table>${note ? `<p class="note" style="margin-top:.75rem">${note}</p>` : ''}`;
}

function logTable(bets) {
    if (!bets.length) return '<div class="empty">No settled bets yet.</div>';
    const rows = [...bets]
        .reverse()
        .map(
            (b) => `<tr>
            <td class="l muted">${esc(b.date)}</td>
            <td class="l">${esc(b.match)}</td>
            <td class="l muted">${esc(b.league)}</td>
            <td><span class="tip">${esc(b.tip)}</span></td>
            <td>${b.odd.toFixed(2)}</td>
            <td class="muted">${esc(b.score)}</td>
            <td class="${b.won ? 'res-win' : 'res-loss'}">${b.won ? 'Won' : 'Lost'}</td>
            <td class="${signClass(b.pnl)}">${fmtUnits(b.pnl)}</td>
        </tr>`
        )
        .join('');
    return `<table>
        <thead><tr><th class="l">Date</th><th class="l">Match</th><th class="l">League</th><th>Tip</th><th>Odds</th><th>Score</th><th>Result</th><th>P&amp;L</th></tr></thead>
        <tbody>${rows}</tbody>
    </table>`;
}

async function init() {
    const status = document.getElementById('method');
    try {
        // Permanent ledger first; history.json is only a 100-bet rolling window.
        let records = [];
        let ledgerUpdated = '';
        try {
            const lr = await fetch(`data/results.json?t=${Date.now()}`);
            if (lr.ok) {
                const ld = await lr.json();
                records = ld.bets || [];
                ledgerUpdated = ld.updated || '';
            }
        } catch (e) { /* fall through to history.json */ }

        if (!records.length) {
            const res = await fetch(`data/history.json?t=${Date.now()}`);
            const data = await res.json();
            records = data.history_log || [];
        }

        const graded = records.filter((r) => r.correct_1x2 === true || r.correct_1x2 === false);
        const bets = settle(records);
        const s = summarise(bets);
        const unpriced = graded.length - bets.length;

        document.getElementById('kpis').innerHTML = kpiCards(s, unpriced);
        document.getElementById('chart').innerHTML = equityChart(s.curve);
        document.getElementById('curve-sub').textContent = `${s.n} settled bets, ${s.first} → ${s.last}`;
        document.getElementById('by-month').innerHTML = statsTable(
            groupBy(bets, (b) => b.date.slice(0, 7)),
            'Month',
            false
        );
        document.getElementById('by-market').innerHTML = statsTable(groupBy(bets, (b) => b.tip), 'Tip');
        const leagues = groupBy(bets, (b) => b.league).filter((r) => r.n >= 3);
        document.getElementById('by-league').innerHTML = statsTable(leagues, 'League');
        document.getElementById('log-count').textContent = `${bets.length} bets, newest first`;
        document.getElementById('log').innerHTML = logTable(bets);

        document.getElementById('method').innerHTML = `
            <strong>Stake:</strong> 1 unit per pick, no compounding, no filters.<br>
            <strong>Price:</strong> the 1X2 odds the bot saved before kickoff. Straight picks take their own price.
            Double chance (1X, X2, 12) is derived from the same 1X2 market as <code>1 / (1/oA + 1/oB)</code>, which is
            usually a shade worse than a real bookmaker's double-chance price.<br>
            <strong>Ledger:</strong> settled bets are appended to <code>data/results.json</code> by the evening job and never
            trimmed, so the curve keeps growing. Updated ${ledgerUpdated ? esc(ledgerUpdated.slice(0, 10)) : 'daily'}.<br>
            <strong>Coverage:</strong> ${s.n} of ${graded.length} graded picks had odds captured
            (${unpriced} skipped — no odds stored).<br>
            <strong>Verdict:</strong> ${s.profit >= 0 ? 'the model is up' : 'the model is down'}
            ${Math.abs(s.roi * 100).toFixed(1)}% over ${s.n} bets. With ${s.n} bets, a ±10% swing is noise —
            treat anything under a few hundred bets as an early read, not proof.`;
    } catch (err) {
        console.error(err);
        status.textContent = 'Could not load data/history.json.';
    }
}

init();
