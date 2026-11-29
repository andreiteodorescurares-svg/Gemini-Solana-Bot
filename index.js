const http = require('http');
const fs = require('fs');

const TOKEN = process.env.TELEGRAM_TOKEN;
const CHAT_ID = String(process.env.TELEGRAM_CHAT_ID || '');
const PORT = process.env.PORT || 8000;
const STATE_FILE = './state.json';

const TG_HOST = 'https://' + 'api.telegram.org' + '/bot' + TOKEN;
const RUG_HOST = 'https://' + 'api.rugcheck.xyz' + '/v1/tokens/';
const DEX_PROF = 'https://' + '://dexscreener.com' + '/token-profiles/latest/v1';
const DEX_TOK = 'https://' + '://dexscreener.com' + '/latest/dex/tokens/';

if (!TOKEN || !CHAT_ID) {
  console.error('Mancano TELEGRAM_TOKEN o TELEGRAM_CHAT_ID');
  process.exit(1);
}

const DEFAULT_STATE = () => ({
  startBalance: 10.0,
  cash: 10.0,
  peakEquity: 10.0,
  wins: 0,
  losses: 0,
  consecutiveLosses: 0,
  scannedCount: 0,
  filteredCount: 0,
  positions: [],
  closedTrades: [],
  seenMints: {},
  paused: false,
  startedAt: Date.now()
});

let state = DEFAULT_STATE();
try {
  if (fs.existsSync(STATE_FILE)) {
    state = Object.assign(DEFAULT_STATE(), JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')));
  }
} catch (e) {}

function saveState() {
  try {
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
  } catch (e) {}
}

function getTotalEquity() {
  const openVal = state.positions.reduce((acc, p) => acc + p.remainingCost * (p.currentPrice / p.entryPrice), 0);
  return state.cash + openVal;
}

async function sendTg(text) {
  try {
    await fetch(TG_HOST + '/sendMessage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: CHAT_ID, text: text, parse_mode: 'HTML', disable_web_page_preview: true })
    });
  } catch (e) {
    console.error('TG error:', e.message);
  }
}

async function sendBackupFile() {
  try {
    const form = new FormData();
    form.append('chat_id', CHAT_ID);
    form.append('caption', '💾 Backup automatico | Equity: $' + getTotalEquity().toFixed(2));
    form.append('document', new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' }), 'backup_solana_bot.json');
    await fetch(TG_HOST + '/sendDocument', { method: 'POST', body: form });
  } catch (e) {}
}

let lastUpdateId = 0;
async function pollTelegramCommands() {
  try {
    const res = await fetch(TG_HOST + '/getUpdates?offset=' + (lastUpdateId + 1) + '&timeout=5');
    const data = await res.json();
    if (!data.ok || !data.result) return;
    for (const upd of data.result) {
      lastUpdateId = upd.update_id;
      const msg = upd.message;
      if (!msg || String(msg.chat.id) !== CHAT_ID || !msg.text) continue;
      const cmd = msg.text.trim().toLowerCase();

      if (cmd === '/start' || cmd === '/status') {
        const eq = getTotalEquity();
        const pnl = eq - state.startBalance;
        const pnlPct = ((pnl / state.startBalance) * 100).toFixed(1);
        const tot = state.wins + state.losses;
        const wr = tot ? ((state.wins / tot) * 100).toFixed(0) : 0;
        const posList = state.positions.length
          ? state.positions.map(p => {
              const mult = (p.currentPrice / p.entryPrice).toFixed(2);
              const pPct = (((p.currentPrice - p.entryPrice) / p.entryPrice) * 100).toFixed(1);
              return '• <b>$' + p.symbol + '</b> (' + p.dex + '): ' + (pPct > 0 ? '+' : '') + pPct + '% (' + mult + 'x) | Size $' + p.remainingCost.toFixed(2);
            }).join('\n')
          : 'Nessuna posizione aperta';

        await sendTg(
          '📊 <b>GEMINI SOLANA BOT (24/7)</b>\n\n' +
          '💰 <b>Equity:</b> $' + eq.toFixed(2) + ' (' + (pnl >= 0 ? '+' : '') + '$' + pnl.toFixed(2) + ' / ' + pnlPct + '%)\n' +
          '💵 <b>Cash libero:</b> $' + state.cash.toFixed(2) + ' | Peak: $' + state.peakEquity.toFixed(2) + '\n' +
          '🏆 <b>Trade chiusi:</b> ' + tot + ' (' + state.wins + 'W / ' + state.losses + 'L - WR ' + wr + '%)\n' +
          '🔍 <b>Scansionati:</b> ' + state.scannedCount + ' | Scartati: ' + state.filteredCount + '\n' +
          '⚖️ <b>Sizer:</b> ' + (state.consecutiveLosses >= 2 ? 'HALVED (-50%)' : 'FULL (30%)') + '\n\n' +
          '📈 <b>Posizioni attive (' + state.positions.length + '/2):</b>\n' + posList
        );
      } else if (cmd === '/backup') {
        await sendBackupFile();
      } else if (cmd === '/reset') {
        state = DEFAULT_STATE();
        saveState();
        await sendTg('🔄 <b>Sessione resettata!</b> Nuovo saldo iniziale: $10.00');
      }
    }
  } catch (e) {}
}

async function checkRug(mint, liqUsd, fdv) {
  try {
    const controller = new AbortController();
    const id = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(RUG_HOST + mint + '/report/summary', { signal: controller.signal });
    clearTimeout(id);
    if (res.ok) {
      const data = await res.json();
      const score = data.score || 0;
      const rugged = data.rugged === true;
      const highRisks = (data.risks || []).filter(r => r.level === 'danger' || r.level === 'error');
      if (rugged || highRisks.length > 0 || score > 2500) return { pass: false, reason: 'RugCheck Danger' };
      return { pass: true, reason: 'RugCheck OK (' + score + ')' };
    }
  } catch (e) {}
  if (fdv > 0 && liqUsd / fdv < 0.04) return { pass: false, reason: 'Liq/FDV troppo basso' };
  return { pass: true, reason: 'Fallback Metriche OK' };
}

async function updateOpenPositions() {
  if (!state.positions.length) return;
  const mints = Array.from(new Set(state.positions.map(p => p.mint))).join(',');
  try {
    const res = await fetch(DEX_TOK + mints);
    const data = await res.json();
    const pairs = data.pairs || [];

    for (let i = state.positions.length - 1; i >= 0; i--) {
      const pos = state.positions[i];
      const pair = pairs.find(p => p.pairAddress === pos.pairAddress) || pairs.find(p => p.baseToken && p.baseToken.address === pos.mint);
      if (!pair) continue;

      const price = parseFloat(pair.priceUsd || pos.currentPrice);
      const liq = (pair.liquidity && pair.liquidity.usd) ? pair.liquidity.usd : 0;
      pos.currentPrice = price;
      if (price > pos.highestPrice) pos.highestPrice = price;

      const mult = price / pos.entryPrice;
      const pnlPct = (mult - 1) * 100;
      const dropFromPeak = ((pos.highestPrice - price) / pos.highestPrice) * 100;
      const ageMin = (Date.now() - pos.openedAt) / 60000;

      if (liq < 2500) {
        const recovered = pos.remainingCost * mult;
        state.cash += recovered;
        state.losses++;
        state.consecutiveLosses++;
        state.positions.splice(i, 1);
        await sendTg('🚨 <b>EXIT (LP PULLED) $' + pos.symbol + '</b>\nPrezzo: $' + price.toFixed(6) + ' (' + pnlPct.toFixed(1) + '%)\nEquity: $' + getTotalEquity().toFixed(2));
        continue;
      }

      if (!pos.tp1Hit && mult >= 2.0) {
        const sellCost = pos.initialCost * 0.4;
        const realized = sellCost * mult;
        state.cash += realized;
        pos.remainingCost -= sellCost;
        pos.tp1Hit = true;
        await sendTg('🎯 <b>TP1 (2x) $' + pos.symbol + '</b>\nVenduto 40% (+$' + (realized - sellCost).toFixed(2) + ')\nEquity: $' + getTotalEquity().toFixed(2));
      }

      if (!pos.tp2Hit && mult >= 4.0) {
        const sellCost = pos.initialCost * 0.3;
        const realized = sellCost * mult;
        state.cash += realized;
        pos.remainingCost -= sellCost;
        pos.tp2Hit = true;
        await sendTg('🚀 <b>TP2 (4x) $' + pos.symbol + '</b>\nVenduto 30% (+$' + (realized - sellCost).toFixed(2) + ')\nEquity: $' + getTotalEquity().toFixed(2));
      }

      let exitReason = null;
      if (pnlPct <= -12) exitReason = 'HARD STOP -12%';
      else if ((pos.tp1Hit || mult >= 1.35) && dropFromPeak >= 25) exitReason = 'TRAILING STOP -25%';
      else if (ageMin >= 25) exitReason = 'TIME STOP 25m';

      if (exitReason) {
        const realized = pos.remainingCost * mult;
        const totalReturned = realized + (pos.tp1Hit ? pos.initialCost * 0.4 * 2 : 0) + (pos.tp2Hit ? pos.initialCost * 0.3 * 4 : 0);
        const netTradePnl = totalReturned - pos.initialCost;
        state.cash += realized;

        if (netTradePnl >= 0) {
          state.wins++;
          state.consecutiveLosses = 0;
        } else {
          state.losses++;
          state.consecutiveLosses++;
        }

        state.positions.splice(i, 1);
        const eq = getTotalEquity();
        if (eq > state.peakEquity) state.peakEquity = eq;

        await sendTg(
          (netTradePnl >= 0 ? '✅' : '🛑') + ' <b>EXIT $' + pos.symbol + '</b> (' + exitReason + ')\n' +
          'Entry: $' + pos.entryPrice.toFixed(6) + ' → Exit: $' + price.toFixed(6) + '\n' +
          'PnL Trade: <b>' + (netTradePnl >= 0 ? '+' : '') + '$' + netTradePnl.toFixed(2) + '</b> (' + pnlPct.toFixed(1) + '%)\n' +
          '💰 Equity: <b>$' + eq.toFixed(2) + '</b>'
        );
      }
    }
    saveState();
  } catch (e) {
    console.error('Update pos error:', e.message);
  }
}

async function scanMarket() {
  const eq = getTotalEquity();
  if (eq > state.peakEquity) state.peakEquity = eq;
  const dd = ((eq - state.peakEquity) / state.peakEquity) * 100;
  if (dd <= -30) {
    if (!state.paused) {
      state.paused = true;
      await sendTg('⚠️ <b>DRAWDOWN LIMIT -30% RAGGIUNTO</b>\nBot in pausa automatica. Invia /reset per riavviare.');
      saveState();
    }
    return;
  }

  if (state.positions.length >= 2) return;

  try {
    const profRes = await fetch(DEX_PROF);
    const profiles = await profRes.json();
    const solMints = Array.from(new Set((profiles || []).filter(t => t.chainId === 'solana').map(t => t.tokenAddress))).slice(0, 20);
    if (!solMints.length) return;

    const pairsRes = await fetch(DEX_TOK + solMints.join(','));
    const pairsData = await pairsRes.json();
    const pairs = (pairsData.pairs || []).filter(p => p.chainId === 'solana');

    for (const pair of pairs) {
      if (state.positions.length >= 2) break;
      const mint = pair.baseToken && pair.baseToken.address;
setInterval(sendBackupFile, 6 * 3600000);
setInterval(async () => {
await updateOpenPositions();
await scanMarket();
}, 15000);
setInterval(pollTelegramCommands, 3000);
http.createServer((req, res) => {
res.writeHead(200, { 'Content-Type': 'text/plain' });
res.end('Gemini Solana Bot Active | Equity: $' + getTotalEquity().toFixed(2));
}).listen(PORT, () => {
console.log('Server avviato sulla porta ' + PORT);
sendTg('🚀 Gemini Solana Bot avviato 24/7!\nSaldo: $' + getTotalEquity().toFixed(2) + '\nComandi: /status | /backup | /reset');
});