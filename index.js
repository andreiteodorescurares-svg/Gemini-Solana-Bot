'use strict';

// ============================================================================
// GEMINI BOT - Paper trading ultra-realistico su Solana (alta asimmetria: runner 5x-20x+)
// Node.js >= 18, zero dipendenze esterne (solo moduli nativi: http, fs, path, crypto, zlib)
//
// NOVITA DI QUESTA VERSIONE
//  1. Dual-loop: Position Monitor ogni 5s (solo con posizioni aperte, lock isMonitorRunning)
//     e Token Scanner ogni 25s (solo se ACTIVE e con slot liberi, lock isScannerRunning).
//  2. Prezzi del monitor da Jupiter Price API (una sola chiamata per tutti i mint aperti),
//     DexScreener solo come fallback; cooldown automatico di 30s su HTTP 429 per endpoint.
//     La liquidita (che Jupiter non fornisce) si legge da DexScreener ogni 30s.
//  3. Scanner: boosts + profiles (fallback GeckoTerminal), filtri velocity, anti-wash e FDV/liquidita,
//     ranking per momentum, blacklist persistente dei mint (state.mintCooldowns).
//  4. Simulazione: slippage dinamico + price impact, fee swap e di rete, rug protection sulla
//     liquidita, uscite asimmetriche (SL -25%, TP1 2x vende 50%, TP2 4x vende 35%, moonbag 15% con
//     trailing a scaglioni 75/65/55% del picco, time stop 20m sotto 1.20x).
//  5. seenMints ripulito a ogni ciclo (12h), contabilita coerente (cassa, costo residuo,
//     incassi parziali, fee) e salvataggi su disco ridotti.
//  6. Money management micro-capitale: size 15%, daily drawdown -20% e hard floor 55% di
//     START_EQUITY, sempre con pausa manuale e notifica Telegram (mai riavvio automatico).
//
// NOTA JUPITER: la Price API v2 (https://api.jup.ag/price/v2) e deprecata e richiede una API
// key. Di default si usa la v3 (https://api.jup.ag/price/v3), che risponde anche senza chiave
// (0.5 richieste al secondo: il monitor ne fa 0.2). Il parser accetta entrambi i formati:
// per forzare la v2 imposta JUPITER_PRICE_URL=https://api.jup.ag/price/v2.
// Con una chiave Jupiter imposta JUPITER_API_KEY (inviata come header x-api-key).
//
// VARIABILI AMBIENTE (tutte opzionali)
//   PORT, DASHBOARD_TOKEN, START_EQUITY (40, in USD), MAX_POSITIONS (2), SIZE_PCT (0.15),
//   DAILY_DD_PCT (20), HARD_FLOOR_PCT (55), FEE_NETWORK_USD (0.005), FEE_SWAP_PCT (0.25),
//   MONITOR_INTERVAL_MS (5000), SCAN_INTERVAL_MS (25000),
//   JUPITER_PRICE_URL, JUPITER_API_KEY, DATA_DIR,
//   TG_BOT_TOKEN e TG_CHAT_ID (alias: TELEGRAM_TOKEN e TELEGRAM_CHAT_ID)
// ============================================================================

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

const NL = String.fromCharCode(10);
const SQ = String.fromCharCode(39);
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function envNum(name, def) {
  const v = parseFloat(process.env[name]);
  return Number.isFinite(v) ? v : def;
}

function envStr(name, alt) {
  return String(process.env[name] || (alt ? process.env[alt] : '') || '').trim();
}

// ============================================================================
// CONFIGURAZIONE
// ============================================================================
const PORT = Math.floor(envNum('PORT', 3000));
const DASHBOARD_TOKEN = envStr('DASHBOARD_TOKEN');
const START_EQUITY = envNum('START_EQUITY', 40);
const MAX_POSITIONS = Math.max(1, Math.floor(envNum('MAX_POSITIONS', 2)));
const SIZE_PCT = envNum('SIZE_PCT', 0.15);
const DD_STOP_PCT = envNum('DD_STOP_PCT', 30); // non piu usata: vedi DAILY_DD_PCT e HARD_FLOOR_PCT
const DAILY_DD_PCT = envNum('DAILY_DD_PCT', 20);
const HARD_FLOOR_PCT = envNum('HARD_FLOOR_PCT', 55);
const DAY_MS = 24 * 60 * 60 * 1000;
const FEE_NETWORK_USD = envNum('FEE_NETWORK_USD', 0.005);
const FEE_SWAP_PCT = envNum('FEE_SWAP_PCT', 0.25);
const MONITOR_INTERVAL_MS = Math.max(250, Math.floor(envNum('MONITOR_INTERVAL_MS', 5000)));
const SCAN_INTERVAL_MS = Math.max(1000, Math.floor(envNum('SCAN_INTERVAL_MS', 25000)));

const JUPITER_PRICE_URL = envStr('JUPITER_PRICE_URL') || 'https://api.jup.ag/price/v3';
const JUPITER_API_KEY = envStr('JUPITER_API_KEY');

const TG_BOT_TOKEN = envStr('TG_BOT_TOKEN', 'TELEGRAM_TOKEN');
const TG_CHAT_ID = envStr('TG_CHAT_ID', 'TELEGRAM_CHAT_ID');

const DATA_DIR = envStr('DATA_DIR') || path.join(__dirname, 'data');
const STATE_FILE = path.join(DATA_DIR, 'state.json');
const HTML_FILE = path.join(__dirname, 'index.html');

// Filtri scanner (strategia runner)
const MIN_LIQ_USD = 12000;
const MIN_POOL_AGE_MIN = 3;
const MAX_POOL_AGE_MIN = 180;
const MIN_VOL5M_USD = 2000;
const MIN_VOL_LIQ_RATIO = 0.15;
const MIN_TX_5M = 8;
const MAX_H1_CHANGE_PCT = 350;
const MIN_BUY_RATIO_PCT = 68;
const MIN_M5_CHANGE_PCT = 3;
const MAX_MINTS_PER_SCAN = 60;
const MAX_RUGCHECKS_PER_SCAN = 4;
const RESCAN_AFTER_MS = 60 * 1000;
const RUG_MAX_SCORE = 800;
const MIN_TRADE_USD = 1.5;
const MIN_VOL_ACCEL = 2.5;
const MAX_AVG_TX_LIQ_FRAC = 0.15;
const MAX_FDV_LIQ_RATIO = 25;

// Uscite asimmetriche
const STOP_LOSS_MULT = 0.75;
const TP1_MULT = 2.0;
const TP1_PCT = 50;
const TP2_MULT = 4.0;
const TP2_PCT = 35;
const TP3_MULT = 8.0;
const TRAIL1_FRAC = 0.75;
const TRAIL1_FLOOR = 1.45;
const TRAIL2_FRAC = 0.65;
const TRAIL2_FLOOR = 2.50;
const TRAIL3_FRAC = 0.55;
const TRAIL3_FLOOR = 4.50;
const TIME_STOP_MIN = 20;
const TIME_STOP_MULT = 1.20;

// Simulazione di esecuzione
const BASE_SLIPPAGE_PCT = 0.8;
const IMPACT_MULT = 2;
const MAX_SLIPPAGE_PCT = 30;
const RUG_EXTRA_SLIPPAGE_PCT = 45;
const LIQ_CRASH_ABS_USD = 2500;
const LIQ_CRASH_DROP = 0.75;
const LIQ_STALE_MS = 120 * 1000;

// Rete, persistenza, storico
const RATE_LIMIT_COOLDOWN_MS = 30 * 1000;
const LIQ_CHECK_INTERVAL_MS = 30 * 1000;
const DS_FALLBACK_MIN_GAP_MS = 4 * 1000;
const STATE_SAVE_INTERVAL_MS = 30 * 1000;
const SEEN_MAX_AGE_MS = 12 * 60 * 60 * 1000;
const SEEN_MAX_ENTRIES = 3000;
const HIST_MAX = 1200;
const HIST_MIN_GAP_MS = 60 * 1000;
const COOLDOWN_LOSS_MS = 3 * 60 * 60 * 1000;
const COOLDOWN_WIN_MS = 45 * 60 * 1000;

const INSTANCE_ID = crypto.randomBytes(3).toString('hex').toUpperCase();
const START_TIME = Date.now();

// ============================================================================
// HELPER
// ============================================================================
function num(x) {
  const n = Number(x);
  return Number.isFinite(n) ? n : 0;
}

function round(x, d) {
  const k = Math.pow(10, d);
  return Math.round(num(x) * k) / k;
}

function usd(x, d) {
  const n = num(x);
  return (n < 0 ? '-' : '') + '$' + Math.abs(n).toFixed(d === undefined ? 2 : d);
}

function susd(x) {
  const n = num(x);
  return (n >= 0 ? '+' : '-') + '$' + Math.abs(n).toFixed(2);
}

function priceFmt(p) {
  const n = num(p);
  if (n <= 0) return '$0';
  if (n < 0.00001) return '$' + n.toFixed(10);
  if (n < 0.01) return '$' + n.toFixed(7);
  return '$' + n.toFixed(4);
}

function isMint(s) {
  if (typeof s !== 'string' || s.length < 32 || s.length > 44) return false;
  for (let i = 0; i < s.length; i++) {
    if (B58.indexOf(s.charAt(i)) < 0) return false;
  }
  return true;
}

// Slippage simulato: base + price impact proporzionale a sizeUsd / liquidita
// (con liquidita totale L la riserva lato USD vale circa L/2, quindi impatto ~ 2 * size / L)
function slippagePct(tradeUsd, liqUsd) {
  const impact = liqUsd > 0 ? IMPACT_MULT * (tradeUsd / liqUsd) * 100 : MAX_SLIPPAGE_PCT;
  return Math.min(MAX_SLIPPAGE_PCT, BASE_SLIPPAGE_PCT + impact);
}

// ============================================================================
// STATO E PERSISTENZA
// ============================================================================
function createInitialState() {
  const now = Date.now();
  return {
    sessionId: crypto.randomBytes(4).toString('hex'),
    status: 'ACTIVE',
    pauseReason: '',
    startEquity: START_EQUITY,
    availableCash: START_EQUITY,
    peakEquity: START_EQUITY,
    dayStartEquity: START_EQUITY,
    dayStartAt: now,
    hardHalt: false,
    mintCooldowns: {},
    feesPaid: 0,
    slippagePaid: 0,
    openPositions: [],
    closedTrades: [],
    equityHistory: [{ t: now, equity: START_EQUITY }],
    logs: [
      { t: now, m: 'SYSTEM Avvio istanza ' + INSTANCE_ID + ' con equity iniziale ' + usd(START_EQUITY) }
    ],
    stats: {
      closed: 0,
      wins: 0,
      losses: 0,
      realizedPnl: 0,
      bestTrade: null,
      worstTrade: null,
      scanned: 0,
      filtered: 0,
      rugBlocks: 0,
      consecutiveLosses: 0,
      cycles: 0
    },
    agents: {
      scanner: 'In attesa del primo ciclo...',
      rug: 'Pronto (Fail-closed)',
      sizer: 'Base ' + Math.round(SIZE_PCT * 100) + '% equity',
      executor: 'Monitor attivo solo con posizioni aperte',
      logger: 'Audit trail attivo',
      equity: 'Start ' + usd(START_EQUITY)
    },
    seenMints: {}
  };
}

let state = createInitialState();
let lastSaveAt = 0;

function addLog(message) {
  const now = Date.now();
  const text = String(message).slice(0, 300);
  state.logs.unshift({ t: now, m: text });
  if (state.logs.length > 100) state.logs.length = 100;
  const tag = text.split(' ')[0];
  state.agents.logger = 'Ultimo: ' + tag + ' (' + new Date(now).toISOString().slice(11, 19) + ')';
  console.log(new Date(now).toISOString() + ' ' + text);
}

function calcUnrealizedPnl() {
  let sum = 0;
  for (let i = 0; i < state.openPositions.length; i++) {
    sum += num(state.openPositions[i].pnlUsd);
  }
  return sum;
}

function calcOpenPositionsValue() {
  let sum = 0;
  for (let i = 0; i < state.openPositions.length; i++) {
    sum += num(state.openPositions[i].currentValueUsd);
  }
  return sum;
}

// Equity = cassa + valore di mercato (al prezzo mid) dei token residui.
// Fee e slippage sono gia riflessi: le fee escono dalla cassa, lo slippage e nel prezzo di fill.
function calcTotalEquity() {
  const eq = num(state.availableCash) + calcOpenPositionsValue();
  return Number.isFinite(eq) ? eq : num(state.startEquity);
}

function sampleHistory(h, max) {
  if (h.length <= max) return h;
  const out = [];
  const step = (h.length - 1) / (max - 1);
  for (let k = 0; k < max; k++) out.push(h[Math.round(k * step)]);
  return out;
}

function recordEquityPoint(force) {
  const now = Date.now();
  const eq = round(calcTotalEquity(), 4);
  if (eq > state.peakEquity) state.peakEquity = eq;
  const pnlPct = state.startEquity > 0 ? (eq - state.startEquity) / state.startEquity * 100 : 0;
  state.agents.equity = usd(eq) + ' (' + (pnlPct >= 0 ? '+' : '') + pnlPct.toFixed(1) + '%)';

  const h = state.equityHistory;
  const last = h[h.length - 1];
  const gap = last ? now - last.t : Infinity;
  if (force || !last || gap >= HIST_MIN_GAP_MS || (gap >= 10000 && Math.abs(last.equity - eq) >= 0.05)) {
    h.push({ t: now, equity: eq });
    if (h.length > HIST_MAX) {
      const half = Math.floor(h.length / 2);
      const older = [];
      for (let i = 0; i < half; i += 2) older.push(h[i]);
      state.equityHistory = older.concat(h.slice(half));
    }
  }
}

function ensureDataDir() {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  } catch (err) {
    console.error('[STORAGE] Errore creazione directory data:', err.message);
  }
}

// Scrittura immediata (eventi di trade, cambio stato, reset, spegnimento)
function saveState() {
  ensureDataDir();
  try {
    const tmpFile = STATE_FILE + '.tmp';
    fs.writeFileSync(tmpFile, JSON.stringify(state), 'utf8');
    fs.renameSync(tmpFile, STATE_FILE);
    lastSaveAt = Date.now();
  } catch (err) {
    console.error('[STORAGE] Errore salvataggio stato:', err.message);
  }
}

// Scrittura periodica: al massimo una volta ogni STATE_SAVE_INTERVAL_MS
function saveStateIfDue() {
  if (Date.now() - lastSaveAt >= STATE_SAVE_INTERVAL_MS) saveState();
}

// Porta le posizioni salvate da versioni precedenti al formato corrente
function normalizePosition(p) {
  const pos = Object.assign({}, p);
  pos.entryPrice = num(pos.entryPrice);
  pos.currentPrice = num(pos.currentPrice) || pos.entryPrice;
  pos.sizeUsd = num(pos.sizeUsd);
  pos.remainingPct = pos.remainingPct === undefined ? 100 : num(pos.remainingPct);
  pos.realizedPartialUsd = num(pos.realizedPartialUsd);
  pos.costBasisRemaining = num(pos.costBasisRemaining) || pos.sizeUsd * pos.remainingPct / 100;
  if (!(num(pos.tokens) > 0)) pos.tokens = pos.entryPrice > 0 ? pos.costBasisRemaining / pos.entryPrice : 0;
  pos.tokensBought = num(pos.tokensBought) || pos.tokens;
  pos.outlayUsd = num(pos.outlayUsd) || pos.sizeUsd + FEE_NETWORK_USD;
  pos.feesUsd = num(pos.feesUsd);
  pos.slippageUsd = num(pos.slippageUsd);
  pos.entryLiqUsd = num(pos.entryLiqUsd);
  pos.liqUsd = num(pos.liqUsd) || pos.entryLiqUsd;
  pos.lastLiqAt = num(pos.lastLiqAt);
  pos.lastPriceAt = num(pos.lastPriceAt);
  pos.openedAt = num(pos.openedAt) || Date.now();
  pos.tp1 = !!pos.tp1;
  pos.tp2 = !!pos.tp2;
  pos.tp3 = !!pos.tp3;
  pos.peakMult = num(pos.peakMult);
  revalue(pos);
  return pos;
}

function loadState() {
  ensureDataDir();
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.availableCash === 'number') {
        const base = createInitialState();
        state = Object.assign({}, base, parsed, {
          stats: Object.assign({}, base.stats, parsed.stats || {}),
          agents: Object.assign({}, base.agents, parsed.agents || {}),
          openPositions: Array.isArray(parsed.openPositions) ? parsed.openPositions.map(normalizePosition) : [],
          closedTrades: Array.isArray(parsed.closedTrades) ? parsed.closedTrades : [],
          equityHistory: Array.isArray(parsed.equityHistory) && parsed.equityHistory.length > 0
            ? parsed.equityHistory
            : base.equityHistory,
          logs: Array.isArray(parsed.logs) && parsed.logs.length > 0 ? parsed.logs : base.logs,
          seenMints: parsed.seenMints && typeof parsed.seenMints === 'object' ? parsed.seenMints : {},
          mintCooldowns: parsed.mintCooldowns && typeof parsed.mintCooldowns === 'object' ? parsed.mintCooldowns : {},
          feesPaid: num(parsed.feesPaid),
          slippagePaid: num(parsed.slippagePaid)
        });
        if (!(num(parsed.dayStartEquity) > 0)) {
          state.dayStartEquity = calcTotalEquity();
          state.dayStartAt = Date.now();
        }
        addLog('SYSTEM Ripristinato stato da disco (' + state.openPositions.length + ' posizioni aperte)');
      }
    } else {
      saveState();
    }
  } catch (err) {
    console.error('[STORAGE] Errore caricamento stato, uso stato iniziale:', err.message);
    state = createInitialState();
    saveState();
  }
}

// ============================================================================
// RETE: fetch con timeout e cooldown automatico su HTTP 429
// ============================================================================
const cooldowns = {};
const errorLogAt = {};

function endpointKey(url) {
  if (url.indexOf(JUPITER_PRICE_URL) === 0 || url.indexOf('api.jup.ag') >= 0) return 'jupiter';
  if (url.indexOf('token-boosts') >= 0) return 'ds-boosts';
  if (url.indexOf('token-profiles') >= 0) return 'ds-profiles';
  if (url.indexOf('/latest/dex/tokens/') >= 0) return 'ds-tokens';
  if (url.indexOf('rugcheck.xyz') >= 0) return 'rugcheck';
  if (url.indexOf('api.telegram.org') >= 0) return 'telegram';
  if (url.indexOf('geckoterminal.com') >= 0) return 'gecko';
  return 'other';
}

// Logga un errore di sorgente al massimo una volta al minuto per sorgente
function noteSourceError(key, err) {
  if (err && err.code === 'COOLDOWN') return;
  const now = Date.now();
  if (now - (errorLogAt[key] || 0) < 60000) return;
  errorLogAt[key] = now;
  const why = err && err.name === 'AbortError' ? 'timeout' : (err && err.message ? err.message : 'errore');
  addLog('SYSTEM Sorgente ' + key + ' non disponibile (' + why + ')');
}

async function fetchJson(url, timeoutMs, extraHeaders) {
  const key = endpointKey(url);
  const until = cooldowns[key] || 0;
  if (until > Date.now()) {
    const e = new Error('cooldown ' + key + ' ancora ' + Math.ceil((until - Date.now()) / 1000) + 's');
    e.code = 'COOLDOWN';
    e.endpoint = key;
    throw e;
  }
  const controller = new AbortController();
  const timer = setTimeout(function () { controller.abort(); }, timeoutMs || 8000);
  try {
    const headers = Object.assign({ 'Accept': 'application/json', 'User-Agent': 'GeminiBot/2.0' }, extraHeaders || {});
    const res = await fetch(url, { signal: controller.signal, headers: headers });
    if (res.status === 429) {
      cooldowns[key] = Date.now() + RATE_LIMIT_COOLDOWN_MS;
      addLog('SYSTEM HTTP 429 su ' + key + ': cooldown ' + (RATE_LIMIT_COOLDOWN_MS / 1000) + 's, il bot continua');
      const e429 = new Error('HTTP 429 ' + key);
      e429.status = 429;
      e429.endpoint = key;
      throw e429;
    }
    if (!res.ok) {
      const e = new Error('HTTP ' + res.status + ' ' + key);
      e.status = res.status;
      e.endpoint = key;
      throw e;
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// ============================================================================
// SORGENTI DI MERCATO: DexScreener e Jupiter
// ============================================================================
function pairLiq(p) {
  return num(p && p.liquidity && p.liquidity.usd);
}

// Mappa mint -> miglior coppia Solana (maggiore liquidita) da DexScreener
async function dsTokens(mints) {
  const best = new Map();
  for (let i = 0; i < mints.length; i += 30) {
    const chunk = mints.slice(i, i + 30);
    const data = await fetchJson('https://api.dexscreener.com/latest/dex/tokens/' + chunk.join(','), 9000);
    const pairs = data && Array.isArray(data.pairs) ? data.pairs : [];
    for (let k = 0; k < pairs.length; k++) {
      const p = pairs[k];
      if (!p || p.chainId !== 'solana' || !p.baseToken || !p.baseToken.address) continue;
      const addr = p.baseToken.address;
      if (chunk.indexOf(addr) < 0) continue;
      const cur = best.get(addr);
      if (!cur || pairLiq(p) > pairLiq(cur)) best.set(addr, p);
    }
  }
  return best;
}

// Prezzi USD da Jupiter in una sola chiamata. Accetta il formato v3 ({mint: {usdPrice}})
// e quello v2 ({data: {mint: {price}}}). I token non quotati sono omessi dalla risposta.
async function jupiterPrices(mints) {
  const out = new Map();
  const headers = JUPITER_API_KEY ? { 'x-api-key': JUPITER_API_KEY } : {};
  const data = await fetchJson(JUPITER_PRICE_URL + '?ids=' + mints.join(','), 6000, headers);
  const root = data && data.data && typeof data.data === 'object' ? data.data : (data || {});
  for (let i = 0; i < mints.length; i++) {
    const item = root[mints[i]];
    if (!item) continue;
    const price = parseFloat(item.usdPrice !== undefined ? item.usdPrice : item.price);
    if (Number.isFinite(price) && price > 0) out.set(mints[i], price);
  }
  return out;
}

let lastLiqCheckAt = 0;
let lastDsFallbackAt = 0;

// Dati del monitor: Jupiter come fonte primaria dei prezzi; DexScreener solo per i token che
// Jupiter non quota e, a bassa frequenza, per la liquidita. Ritorna Map mint -> {price, source, liq}
async function fetchMonitorData(mints) {
  const now = Date.now();
  const result = new Map();
  let jup = new Map();
  try {
    jup = await jupiterPrices(mints);
  } catch (err) {
    noteSourceError('jupiter', err);
  }
  jup.forEach(function (price, mint) {
    result.set(mint, { price: price, source: 'jupiter', liq: null });
  });

  const missing = mints.filter(function (m) { return !jup.has(m); });
  const liqDue = now - lastLiqCheckAt >= LIQ_CHECK_INTERVAL_MS;
  const fallbackDue = missing.length > 0 && now - lastDsFallbackAt >= DS_FALLBACK_MIN_GAP_MS;
  if (fallbackDue || liqDue) {
    if (fallbackDue) lastDsFallbackAt = now;
    try {
      const ds = await dsTokens(mints);
      lastLiqCheckAt = now;
      for (let i = 0; i < mints.length; i++) {
        const p = ds.get(mints[i]);
        if (!p) continue;
        const price = parseFloat(p.priceUsd);
        const liq = pairLiq(p);
        const cur = result.get(mints[i]);
        if (cur) {
          cur.liq = liq;
        } else if (Number.isFinite(price) && price > 0) {
          result.set(mints[i], { price: price, source: 'dexscreener', liq: liq });
        }
      }
    } catch (err) {
      noteSourceError('dexscreener', err);
    }
  }
  return result;
}

// ============================================================================
// TELEGRAM (NOTIFICHE E COMANDI)
// ============================================================================
async function sendTelegramMessage(text, targetChatId) {
  const chatId = targetChatId || TG_CHAT_ID;
  if (!TG_BOT_TOKEN || !chatId) return;
  const controller = new AbortController();
  const timer = setTimeout(function () { controller.abort(); }, 15000);
  try {
    await fetch('https://api.telegram.org/bot' + TG_BOT_TOKEN + '/sendMessage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: String(text).slice(0, 4000) }),
      signal: controller.signal
    });
  } catch (err) {
    console.error('[TELEGRAM] Errore invio messaggio:', err.message);
  } finally {
    clearTimeout(timer);
  }
}

// Scarta gli aggiornamenti arretrati all'avvio: niente comandi vecchi rieseguiti (es. /reset)
async function dropTelegramPending() {
  if (!TG_BOT_TOKEN) return;
  try {
    await fetch('https://api.telegram.org/bot' + TG_BOT_TOKEN + '/deleteWebhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ drop_pending_updates: true })
    });
  } catch (err) {
    console.error('[TELEGRAM] Errore deleteWebhook:', err.message);
  }
}

let tgLastUpdateId = 0;
let isTgPolling = false;

async function pollTelegramCommands() {
  if (!TG_BOT_TOKEN || !TG_CHAT_ID || isTgPolling || shuttingDown) return;
  isTgPolling = true;
  try {
    const url = 'https://api.telegram.org/bot' + TG_BOT_TOKEN + '/getUpdates?offset=' + (tgLastUpdateId + 1) + '&timeout=0';
    const data = await fetchJson(url, 5000);
    if (!data || !data.ok || !Array.isArray(data.result)) return;

    for (let i = 0; i < data.result.length; i++) {
      const upd = data.result[i];
      if (upd.update_id > tgLastUpdateId) tgLastUpdateId = upd.update_id;
      const msg = upd.message || upd.edited_message;
      if (!msg || !msg.text || !msg.chat) continue;

      const senderId = String(msg.chat.id);
      if (senderId !== TG_CHAT_ID) continue;

      const cmd = msg.text.trim().split(' ')[0].toLowerCase().split('@')[0];
      const eq = calcTotalEquity();
      const pnl = eq - state.startEquity;
      const pnlPct = state.startEquity > 0 ? pnl / state.startEquity * 100 : 0;

      if (cmd === '/start' || cmd === '/help') {
        await sendTelegramMessage(
          'GEMINI BOT (' + INSTANCE_ID + ')' + NL +
          'Comandi disponibili:' + NL +
          '/status - Stato generale ed Equity' + NL +
          '/posizioni - Dettaglio posizioni aperte' + NL +
          '/pausa - Sospende nuovi ingressi' + NL +
          '/riprendi - Riattiva lo scanner' + NL +
          '/reset - Azzera la sessione a ' + usd(START_EQUITY),
          senderId
        );
      } else if (cmd === '/status') {
        await sendTelegramMessage(
          'STATO GEMINI BOT (' + INSTANCE_ID + ')' + NL +
          'Stato: ' + state.status + (state.pauseReason ? ' (' + state.pauseReason + ')' : '') + NL +
          'Equity: ' + usd(eq) + ' (' + susd(pnl) + ' / ' + pnlPct.toFixed(1) + '%)' + NL +
          'Cassa: ' + usd(state.availableCash) + ' | Picco: ' + usd(state.peakEquity) + NL +
          'Fee: ' + usd(state.feesPaid) + ' | Slippage: ' + usd(state.slippagePaid) + NL +
          'Posizioni: ' + state.openPositions.length + '/' + MAX_POSITIONS + NL +
          'Trade chiusi: ' + state.stats.closed + ' (' + state.stats.wins + 'W / ' + state.stats.losses + 'L)' + NL +
          'Cicli scanner: ' + state.stats.cycles,
          senderId
        );
      } else if (cmd === '/posizioni') {
        if (state.openPositions.length === 0) {
          await sendTelegramMessage('Nessuna posizione aperta al momento.', senderId);
        } else {
          const lines = state.openPositions.map(function (p) {
            return '- ' + p.ticker + ' (' + num(p.mult).toFixed(2) + 'x, picco ' + num(p.peakMult).toFixed(2) + 'x): ' +
              susd(p.pnlUsd) + ' (' + num(p.pnlPct).toFixed(1) + '%), residuo ' + num(p.remainingPct) + '%';
          });
          await sendTelegramMessage('POSIZIONI APERTE:' + NL + lines.join(NL), senderId);
        }
      } else if (cmd === '/pausa') {
        state.status = 'PAUSED';
        state.pauseReason = 'Pausa manuale da Telegram';
        addLog('SYSTEM ' + state.pauseReason);
        saveState();
        await sendTelegramMessage('Bot messo in PAUSA. Le posizioni aperte restano comunque monitorate.', senderId);
      } else if (cmd === '/riprendi') {
        if (state.hardHalt) {
          await sendTelegramMessage('HARD FLOOR attivo: riavvio bloccato (' + state.pauseReason + '). Usa /reset per ripartire.', senderId);
        } else {
          state.status = 'ACTIVE';
          state.pauseReason = '';
          state.dayStartEquity = calcTotalEquity();
          state.dayStartAt = Date.now();
          addLog('SYSTEM Scanner riattivato da Telegram (baseline giornaliera ' + usd(state.dayStartEquity) + ')');
          saveState();
          await sendTelegramMessage('Bot RIATTIVATO. Baseline giornaliera: ' + usd(state.dayStartEquity) + '. Scansione ripresa.', senderId);
        }
      } else if (cmd === '/reset') {
        resetSession('Telegram');
        await sendTelegramMessage('Sessione azzerata! Nuova equity iniziale: ' + usd(START_EQUITY), senderId);
      }
    }
  } catch (err) {
    if (err.code !== 'COOLDOWN') console.error('[TELEGRAM] Errore polling comandi:', err.message);
  } finally {
    isTgPolling = false;
  }
}

function resetSession(source) {
  const keepBans = state.mintCooldowns || {};
  state = createInitialState();
  state.mintCooldowns = keepBans;
  rugCache.clear();
  lastReasons.clear();
  addLog('SYSTEM Sessione resettata da ' + source);
  saveState();
}

// ============================================================================
// AGENTE 1: SCANNER (boosts + profiles, filtri runner, ranking per momentum)
// ============================================================================
const lastReasons = new Map();

function isMintBanned(mint, now) {
  return !!state.mintCooldowns && num(state.mintCooldowns[mint]) > now;
}

// Ban dopo la chiusura completa: 3h per STOP LOSS / RUG, 45m per TP, TRAILING e TIME STOP
function setMintCooldown(mint, reason) {
  const r = String(reason);
  const ms = (r.indexOf('STOP LOSS') === 0 || r.indexOf('RUG') === 0) ? COOLDOWN_LOSS_MS : COOLDOWN_WIN_MS;
  if (!state.mintCooldowns) state.mintCooldowns = {};
  state.mintCooldowns[mint] = Math.max(num(state.mintCooldowns[mint]), Date.now() + ms);
}

// Elimina da seenMints i token piu vecchi di 12 ore (e limita la dimensione massima)
function cleanupSeenMints() {
  const cutoff = Date.now() - SEEN_MAX_AGE_MS;
  const keys = Object.keys(state.seenMints);
  for (let i = 0; i < keys.length; i++) {
    if (num(state.seenMints[keys[i]]) < cutoff) delete state.seenMints[keys[i]];
  }
  const left = Object.keys(state.seenMints);
  if (left.length > SEEN_MAX_ENTRIES) {
    left.sort(function (a, b) { return state.seenMints[a] - state.seenMints[b]; });
    for (let j = 0; j < left.length - SEEN_MAX_ENTRIES; j++) delete state.seenMints[left[j]];
  }
  // ban scaduti
  const cdNow = Date.now();
  if (!state.mintCooldowns) state.mintCooldowns = {};
  const cdKeys = Object.keys(state.mintCooldowns);
  for (let c = 0; c < cdKeys.length; c++) {
    if (num(state.mintCooldowns[cdKeys[c]]) <= cdNow) delete state.mintCooldowns[cdKeys[c]];
  }
  lastReasons.forEach(function (v, k) {
    if (!Object.prototype.hasOwnProperty.call(state.seenMints, k)) lastReasons.delete(k);
  });
}

let discoveryNote = '';

function isRateLimited(err) {
  return !!err && (err.code === 'COOLDOWN' || err.status === 429);
}

// Fallback gratuito: mint dei base_token dei trending pool Solana di GeckoTerminal
async function geckoTrendingMints() {
  const data = await fetchJson('https://api.geckoterminal.com/api/v2/networks/solana/trending_pools', 8000,
    { 'Accept': 'application/json;version=20230302' });
  const list = data && Array.isArray(data.data) ? data.data : [];
  const out = [];
  const seen = {};
  for (let i = 0; i < list.length; i++) {
    const rel = list[i] && list[i].relationships;
    const id = rel && rel.base_token && rel.base_token.data ? String(rel.base_token.data.id || '') : '';
    const addr = id.indexOf('_') >= 0 ? id.slice(id.indexOf('_') + 1) : id;
    if (isMint(addr) && !seen[addr]) {
      seen[addr] = 1;
      out.push(addr);
    }
  }
  return out;
}

async function discoverMints() {
  discoveryNote = '';
  const sources = [
    'https://api.dexscreener.com/token-profiles/latest/v1',
    'https://api.dexscreener.com/token-boosts/latest/v1'
  ];
  const results = await Promise.allSettled(sources.map(function (u) { return fetchJson(u, 8000); }));
  const found = [];
  const dedupe = {};
  let okCount = 0;
  let limited = 0;
  for (let i = 0; i < results.length; i++) {
    if (results[i].status !== 'fulfilled') {
      if (isRateLimited(results[i].reason)) limited++;
      noteSourceError(endpointKey(sources[i]), results[i].reason);
      continue;
    }
    okCount++;
    const list = results[i].value;
    if (!Array.isArray(list)) continue;
    for (let k = 0; k < list.length; k++) {
      const it = list[k];
      if (it && it.chainId === 'solana' && isMint(it.tokenAddress) && !dedupe[it.tokenAddress]) {
        dedupe[it.tokenAddress] = 1;
        found.push(it.tokenAddress);
      }
    }
  }
  if (found.length > 0) return found;

  // a) entrambi gli endpoint in cooldown/429: pausa temporanea, nessun errore
  if (limited === sources.length) {
    discoveryNote = 'In cooldown rate-limit (attesa 30s)...';
    state.agents.scanner = discoveryNote;
    return [];
  }

  // b) DexScreener in errore/timeout oppure 0 token Solana: fallback GeckoTerminal
  try {
    const g = await geckoTrendingMints();
    if (g.length > 0 && Date.now() - (errorLogAt.geckoUsed || 0) > 60000) {
      errorLogAt.geckoUsed = Date.now();
      addLog('SYSTEM Discovery da fallback GeckoTerminal (' + g.length + ' mint)');
    }
    return g;
  } catch (err) {
    noteSourceError('gecko', err);
    if (isRateLimited(err)) {
      discoveryNote = 'In cooldown rate-limit (attesa 30s)...';
      state.agents.scanner = discoveryNote;
      return [];
    }
    if (okCount === 0) throw new Error('Discovery non raggiungibile (DexScreener e GeckoTerminal)');
    return [];
  }
}

function evaluatePair(mint, p, now) {
  const ticker = String((p.baseToken && p.baseToken.symbol) || 'UNKNOWN').slice(0, 20);
  const priceUsd = parseFloat(p.priceUsd || '0');
  const liqUsd = pairLiq(p);
  const vol5m = num(p.volume && p.volume.m5);
  const tx = (p.txns && p.txns.m5) ? p.txns.m5 : {};
  const buys = num(tx.buys);
  const sells = num(tx.sells);
  const totalTx = buys + sells;
  const buyRatio = totalTx > 0 ? buys / totalTx * 100 : 0;
  const ch5 = num(p.priceChange && p.priceChange.m5);
  const ch1h = num(p.priceChange && p.priceChange.h1);
  const created = num(p.pairCreatedAt);
  const ageMin = created > 0 ? (now - created) / 60000 : -1;
  const volLiq = liqUsd > 0 ? vol5m / liqUsd : 0;

  function no(code, reason) {
    return { ok: false, code: code, reason: reason, ticker: ticker };
  }

  if (!(priceUsd > 0)) return no('PRICE', 'prezzo USD mancante o non valido');
  if (liqUsd < MIN_LIQ_USD) return no('LIQ', 'liquidita ' + usd(liqUsd, 0) + ' < ' + usd(MIN_LIQ_USD, 0));
  if (ageMin < 0) return no('AGE', 'eta pool non disponibile');
  if (ageMin < MIN_POOL_AGE_MIN) return no('AGE', 'pool troppo giovane (' + ageMin.toFixed(1) + 'm < ' + MIN_POOL_AGE_MIN + 'm)');
  if (ageMin > MAX_POOL_AGE_MIN) return no('AGE', 'pool troppo vecchia (' + Math.round(ageMin) + 'm > ' + MAX_POOL_AGE_MIN + 'm)');
  if (vol5m < MIN_VOL5M_USD || volLiq < MIN_VOL_LIQ_RATIO) {
    return no('VOL', 'volume 5m ' + usd(vol5m, 0) + ' = ' + (volLiq * 100).toFixed(1) + '% della liquidita (serve >= ' +
      Math.round(MIN_VOL_LIQ_RATIO * 100) + '% e >= ' + usd(MIN_VOL5M_USD, 0) + ')');
  }
  if (totalTx < MIN_TX_5M) return no('TX', 'solo ' + totalTx + ' transazioni in 5m (< ' + MIN_TX_5M + ')');

  // VELOCITY: il volume 5m deve accelerare rispetto alla media 5m dell'ultima ora
  const avgVol5mH1 = num(p.volume && p.volume.h1) / 12;
  if (!(vol5m > avgVol5mH1 * MIN_VOL_ACCEL)) {
    return no('VEL', 'volume 5m ' + usd(vol5m, 0) + ' <= ' + MIN_VOL_ACCEL + 'x la media 5m di 1h (' + usd(avgVol5mH1, 0) + ')');
  }
  // ANTI-WASH / ANTI-BUNDLE: size media per transazione contro liquidita (totalTx >= MIN_TX_5M, niente /0)
  const avgTxUsd = vol5m / totalTx;
  if (avgTxUsd > liqUsd * MAX_AVG_TX_LIQ_FRAC) {
    return no('WASH', 'size media tx ' + usd(avgTxUsd, 0) + ' > ' + Math.round(MAX_AVG_TX_LIQ_FRAC * 100) + '% della liquidita (' + usd(liqUsd * MAX_AVG_TX_LIQ_FRAC, 0) + ')');
  }
  // SUPPLY GONFIATA: FDV / liquidita. FDV assente = scarto (fail-closed)
  const fdv = num(p.fdv) || num(p.marketCap);
  if (!(fdv > 0)) return no('FDV', 'FDV non disponibile (fail-closed)');
  if (fdv / liqUsd > MAX_FDV_LIQ_RATIO) {
    return no('FDV', 'FDV/liq ' + (fdv / liqUsd).toFixed(1) + ' > ' + MAX_FDV_LIQ_RATIO + ' (FDV ' + usd(fdv, 0) + ')');
  }
  if (ch1h > MAX_H1_CHANGE_PCT) return no('FOMO', 'gia +' + ch1h.toFixed(0) + '% in 1h (> ' + MAX_H1_CHANGE_PCT + '%)');
  if (buyRatio < MIN_BUY_RATIO_PCT) return no('BUY', 'buy ratio ' + buyRatio.toFixed(0) + '% < ' + MIN_BUY_RATIO_PCT + '% (' + buys + 'B/' + sells + 'S)');
  if (ch5 <= MIN_M5_CHANGE_PCT) return no('MOM', 'variazione 5m ' + ch5.toFixed(1) + '% <= +' + MIN_M5_CHANGE_PCT + '%');

  const score = buyRatio * 0.6 + Math.min(volLiq, 1) * 100 * 0.4;
  return {
    ok: true,
    ticker: ticker,
    cand: {
      mint: mint,
      ticker: ticker,
      dex: p.dexId || 'solana',
      priceUsd: priceUsd,
      liqUsd: liqUsd,
      vol5m: vol5m,
      volLiq: volLiq,
      buyRatio: buyRatio,
      ch5: ch5,
      ageMin: ageMin,
      score: score
    }
  };
}

async function runScannerAgent() {
  state.stats.cycles++;
  cleanupSeenMints();
  state.agents.scanner = 'Ciclo #' + state.stats.cycles + ' - Scansione DexScreener...';
  try {
    const found = await discoverMints();
    if (found.length === 0 && discoveryNote) {
      state.agents.scanner = discoveryNote;
      return [];
    }
    const now = Date.now();
    const fresh = [];
    for (let i = 0; i < found.length; i++) {
      const m = found[i];
      if (state.openPositions.some(function (p) { return p.mint === m; })) continue;
      if (now - num(state.seenMints[m]) < RESCAN_AFTER_MS) continue;
      if (isMintBanned(m, now)) continue;
      fresh.push(m);
      if (fresh.length >= MAX_MINTS_PER_SCAN) break;
    }
    if (fresh.length === 0) {
      state.agents.scanner = 'Ciclo #' + state.stats.cycles + ': nessun token nuovo da valutare (' + found.length + ' in lista)';
      return [];
    }

    const best = await dsTokens(fresh);
    const candidates = [];
    for (let i = 0; i < fresh.length; i++) {
      const mint = fresh[i];
      if (!Object.prototype.hasOwnProperty.call(state.seenMints, mint)) state.stats.scanned++;
      state.seenMints[mint] = now;
      const p = best.get(mint);
      if (!p) continue;

      const ev = evaluatePair(mint, p, now);
      if (!ev.ok) {
        if (lastReasons.get(mint) !== ev.code) {
          lastReasons.set(mint, ev.code);
          state.stats.filtered++;
          addLog('FILTERED ' + ev.ticker + ' [' + ev.code + '] ' + ev.reason);
        }
        continue;
      }
      lastReasons.delete(mint);
      candidates.push(ev.cand);
    }

    candidates.sort(function (a, b) { return b.score - a.score; });
    state.agents.scanner = 'Ciclo #' + state.stats.cycles + ': ' + candidates.length + ' candidati su ' + fresh.length + ' pool valutate';
    return candidates;
  } catch (err) {
    if (!isRateLimited(err)) noteSourceError('scanner', err);
    state.agents.scanner = isRateLimited(err) ? 'In cooldown rate-limit (attesa 30s)...' : 'Errore API: ' + err.message;
    return [];
  }
}

// ============================================================================
// AGENTE 2: RUG CHECK (Fail-Closed, risultati in cache)
// ============================================================================
const rugCache = new Map();

async function runRugCheckAgent(candidate) {
  const hit = rugCache.get(candidate.mint);
  if (hit && hit.until > Date.now()) {
    state.agents.rug = (hit.pass ? 'PASS' : 'BLOCKED') + ' ' + candidate.ticker + ' (cache)';
    return hit.pass;
  }
  state.agents.rug = 'Analisi ' + candidate.ticker + '...';
  try {
    const report = await fetchJson('https://api.rugcheck.xyz/v1/tokens/' + candidate.mint + '/report/summary', 6000);
    if (!report || typeof report !== 'object' || !Array.isArray(report.risks)) throw new Error('risposta non valida');
    const score = num(report.score);
    const hasDanger = report.risks.some(function (r) { return r && String(r.level || '').toLowerCase() === 'danger'; });

    if (hasDanger || score > RUG_MAX_SCORE) {
      state.stats.rugBlocks++;
      state.agents.rug = 'BLOCKED ' + candidate.ticker + ' (score ' + score + ')';
      addLog('SKIP ' + candidate.ticker + ' bloccato da RugCheck (score: ' + score + ', danger: ' + hasDanger + ')');
      rugCache.set(candidate.mint, { until: Date.now() + 10 * 60 * 1000, pass: false });
      return false;
    }
    state.agents.rug = 'PASS ' + candidate.ticker + ' (score ' + score + ')';
    rugCache.set(candidate.mint, { until: Date.now() + 10 * 60 * 1000, pass: true });
    return true;
  } catch (err) {
    state.stats.rugBlocks++;
    state.agents.rug = 'FAIL-CLOSED su ' + candidate.ticker;
    addLog('SKIP ' + candidate.ticker + ' RugCheck non raggiungibile (' + (err.name === 'AbortError' ? 'timeout' : err.message) + '), niente ingresso al buio');
    rugCache.set(candidate.mint, { until: Date.now() + 45 * 1000, pass: false });
    return false;
  }
}

// ============================================================================
// AGENTE 3: SIZER
// ============================================================================
function runSizerAgent() {
  const eq = calcTotalEquity();
  let effectivePct = SIZE_PCT;
  if (state.stats.consecutiveLosses >= 2) effectivePct = SIZE_PCT / 2;

  let targetUsd = eq * effectivePct;
  const maxAffordable = state.availableCash - FEE_NETWORK_USD;
  if (targetUsd > maxAffordable) targetUsd = maxAffordable;

  if (targetUsd < MIN_TRADE_USD) {
    state.agents.sizer = 'Cassa insufficiente (< ' + usd(MIN_TRADE_USD) + ')';
    return 0;
  }
  state.agents.sizer = 'Size ' + usd(targetUsd) + ' (' + Math.round(effectivePct * 100) + '% eq)';
  return round(targetUsd, 2);
}

// ============================================================================
// AGENTE 4: EXECUTOR (ingresso, uscite parziali/totali con slippage e fee)
// ============================================================================

// Riallinea i valori derivati di una posizione dopo ogni nuovo prezzo o vendita
function revalue(pos) {
  pos.mult = pos.entryPrice > 0 ? pos.currentPrice / pos.entryPrice : 1;
  if (pos.mult > num(pos.peakMult)) pos.peakMult = pos.mult;
  pos.currentValueUsd = pos.tokens * pos.currentPrice;
  // PnL live = incassi parziali netti + valore di mercato residuo - esborso totale (size + fee di rete)
  pos.pnlUsd = pos.realizedPartialUsd + pos.currentValueUsd - pos.outlayUsd;
  pos.pnlPct = pos.sizeUsd > 0 ? pos.pnlUsd / pos.sizeUsd * 100 : 0;
}

function openPosition(c, sizeUsd) {
  const slipPct = slippagePct(sizeUsd, c.liqUsd);
  const fillPrice = c.priceUsd * (1 + slipPct / 100);
  const swapFee = sizeUsd * FEE_SWAP_PCT / 100;
  const tokens = (sizeUsd - swapFee) / fillPrice;
  const slipUsd = tokens * (fillPrice - c.priceUsd);
  const fees = swapFee + FEE_NETWORK_USD;
  const now = Date.now();

  state.availableCash -= sizeUsd + FEE_NETWORK_USD;
  state.feesPaid += fees;
  state.slippagePaid += slipUsd;

  const pos = {
    id: crypto.randomBytes(4).toString('hex'),
    mint: c.mint,
    ticker: c.ticker,
    dex: c.dex,
    entryPrice: fillPrice,
    entryMid: c.priceUsd,
    currentPrice: c.priceUsd,
    tokens: tokens,
    tokensBought: tokens,
    sizeUsd: sizeUsd,
    outlayUsd: sizeUsd + FEE_NETWORK_USD,
    costBasisRemaining: sizeUsd - swapFee,
    currentValueUsd: tokens * c.priceUsd,
    realizedPartialUsd: 0,
    remainingPct: 100,
    mult: 1,
    peakMult: 0,
    pnlUsd: 0,
    pnlPct: 0,
    feesUsd: fees,
    slippageUsd: slipUsd,
    entrySlippagePct: slipPct,
    entryLiqUsd: c.liqUsd,
    liqUsd: c.liqUsd,
    lastLiqAt: now,
    lastPriceAt: now,
    priceSource: 'dexscreener',
    tp1: false,
    tp2: false,
    tp3: false,
    openedAt: now
  };
  revalue(pos);
  state.openPositions.push(pos);

  state.agents.executor = 'APERTO ' + pos.ticker + ' @ ' + priceFmt(fillPrice);
  addLog('ENTER ' + pos.ticker + ' size ' + usd(sizeUsd) + ' @ ' + priceFmt(fillPrice) + ' (slippage ' + slipPct.toFixed(2) +
    '%, fee ' + usd(fees, 3) + ', buyRatio ' + c.buyRatio.toFixed(0) + '%, liq ' + usd(c.liqUsd, 0) + ')');
  sendTelegramMessage('ENTER ' + pos.ticker + NL +
    'Size: ' + usd(sizeUsd) + ' @ ' + priceFmt(fillPrice) + NL +
    'Slippage: ' + slipPct.toFixed(2) + '% | Fee: ' + usd(fees, 3) + NL +
    'Buy Ratio: ' + c.buyRatio.toFixed(0) + '% | Liq: ' + usd(c.liqUsd, 0) + NL +
    'Momentum: ' + c.score.toFixed(0) + ' | Eta pool: ' + c.ageMin.toFixed(0) + 'm');
  saveState();
  return pos;
}

// Vende pctOfOriginal (percentuale della posizione ORIGINALE) al prezzo mid corrente, con
// slippage dinamico e fee. extraSlipPct = penalita aggiuntiva (rug/illiquidita).
// Ritorna true se la posizione e stata chiusa del tutto.
function sellPosition(pos, pctOfOriginal, reason, extraSlipPct) {
  if (state.openPositions.indexOf(pos) < 0 || pos.tokens <= 0) return false;
  const closing = pctOfOriginal >= pos.remainingPct - 0.0001;
  const pct = closing ? pos.remainingPct : pctOfOriginal;
  const fraction = closing ? 1 : pct / pos.remainingPct;
  const tokensSold = closing ? pos.tokens : pos.tokens * fraction;
  const mid = pos.currentPrice;
  const liqRef = pos.liqUsd > 0 ? pos.liqUsd : pos.entryLiqUsd;
  const slipPct = Math.min(90, slippagePct(tokensSold * mid, liqRef) + num(extraSlipPct));
  const execPrice = mid * (1 - slipPct / 100);
  const gross = tokensSold * execPrice;
  const swapFee = gross * FEE_SWAP_PCT / 100;
  const fees = swapFee + FEE_NETWORK_USD;
  const net = gross - fees;
  const slipUsd = tokensSold * (mid - execPrice);

  state.availableCash += net;
  state.feesPaid += fees;
  state.slippagePaid += slipUsd;
  pos.feesUsd += fees;
  pos.slippageUsd += slipUsd;
  pos.realizedPartialUsd += net;
  pos.tokens = closing ? 0 : pos.tokens - tokensSold;
  pos.costBasisRemaining = closing ? 0 : pos.costBasisRemaining * (1 - fraction);
  pos.remainingPct = closing ? 0 : pos.remainingPct - pct;
  revalue(pos);

  if (!closing) {
    addLog('TP ' + pos.ticker + ' (' + reason + ') venduto ' + pct + '%, incassato ' + usd(net) + ' (slippage ' + slipPct.toFixed(2) + '%)');
    state.agents.executor = 'TP ' + pos.ticker + ' (' + reason + ')';
    sendTelegramMessage('TP ' + pos.ticker + ' (' + reason + ')' + NL +
      'Venduto ' + pct + '% | Incassato ' + usd(net) + NL +
      'Residuo: ' + pos.remainingPct + '% | Mult: ' + pos.mult.toFixed(2) + 'x');
    saveState();
    return false;
  }

  const tradeNet = pos.realizedPartialUsd - pos.outlayUsd;
  const tradePct = pos.sizeUsd > 0 ? tradeNet / pos.sizeUsd * 100 : 0;
  state.stats.closed++;
  state.stats.realizedPnl += tradeNet;
  if (tradeNet >= 0) {
    state.stats.wins++;
    state.stats.consecutiveLosses = 0;
  } else {
    state.stats.losses++;
    state.stats.consecutiveLosses++;
  }

  const record = {
    at: Date.now(),
    ticker: pos.ticker,
    mint: pos.mint,
    net: round(tradeNet, 3),
    pnlPct: round(tradePct, 2),
    fees: round(pos.feesUsd, 3),
    reason: reason
  };
  if (!state.stats.bestTrade || record.net > state.stats.bestTrade.net) {
    state.stats.bestTrade = { ticker: record.ticker, net: record.net };
  }
  if (!state.stats.worstTrade || record.net < state.stats.worstTrade.net) {
    state.stats.worstTrade = { ticker: record.ticker, net: record.net };
  }
  state.closedTrades.unshift(record);
  if (state.closedTrades.length > 50) state.closedTrades.length = 50;
  state.openPositions.splice(state.openPositions.indexOf(pos), 1);
  setMintCooldown(pos.mint, reason);

  addLog('EXIT ' + pos.ticker + ' (' + reason + ') Netto: ' + susd(tradeNet) + ' (' + tradePct.toFixed(1) + '%), fee ' + usd(pos.feesUsd, 3));
  state.agents.executor = 'CHIUSO ' + pos.ticker + ': ' + reason;
  sendTelegramMessage('EXIT ' + pos.ticker + ' (' + reason + ')' + NL +
    'Netto: ' + susd(tradeNet) + ' (' + tradePct.toFixed(1) + '%)' + NL +
    'Fee totali: ' + usd(pos.feesUsd, 3) + ' | Slippage: ' + usd(pos.slippageUsd, 3) + NL +
    'Equity: ' + usd(calcTotalEquity()));
  recordEquityPoint(true);
  saveState();
  return true;
}

// Tier del trailing dai flag persistenti: a ogni scaglione la frazione del picco scende
// (trailing piu largo) ma il floor sale.
function trailTier(pos) {
  if (pos.tp3) return { n: 3, frac: TRAIL3_FRAC, floor: TRAIL3_FLOOR };
  if (pos.tp2) return { n: 2, frac: TRAIL2_FRAC, floor: TRAIL2_FLOOR };
  return { n: 1, frac: TRAIL1_FRAC, floor: TRAIL1_FLOOR };
}

// Regole di uscita asimmetriche, valutate con il prezzo piu recente.
// priceFresh = true solo se questo tick ha ricevuto un prezzo nuovo per la posizione.
function evaluateExits(pos, priceFresh, now) {
  // 1) Rug protection: liquidita sotto $2.500 o crollata di oltre il 75% rispetto all'ingresso
  if (pos.liqUsd > 0 && pos.lastLiqAt > 0 && now - pos.lastLiqAt <= LIQ_STALE_MS) {
    const crashedAbs = pos.liqUsd < LIQ_CRASH_ABS_USD;
    const crashedRel = pos.entryLiqUsd > 0 && pos.liqUsd < pos.entryLiqUsd * (1 - LIQ_CRASH_DROP);
    if (crashedAbs || crashedRel) {
      sellPosition(pos, 100, 'RUG/ILLIQUIDITA liq ' + usd(pos.liqUsd, 0) + ' (ingresso ' + usd(pos.entryLiqUsd, 0) + ')', RUG_EXTRA_SLIPPAGE_PCT);
      return;
    }
  }

  const ageMin = (now - pos.openedAt) / 60000;

  if (priceFresh) {
    // 2) Stop loss secco
    if (pos.mult <= STOP_LOSS_MULT) {
      sellPosition(pos, 100, 'STOP LOSS -25%');
      return;
    }
    // 3) Trailing a scaglioni dopo TP1 (T1 75%/1.45x, T2 65%/2.50x, T3 55%/4.50x)
    if (pos.tp1) {
      const t = trailTier(pos);
      const trailStop = Math.max(t.floor, pos.peakMult * t.frac);
      if (pos.mult <= trailStop) {
        sellPosition(pos, 100, 'TRAILING STOP T' + t.n + ' ' + trailStop.toFixed(2) + 'x (picco ' + pos.peakMult.toFixed(2) + 'x)');
        return;
      }
    }
    // 4) Take profit scalari (se il prezzo salta piu soglie insieme, si eseguono in sequenza)
    if (!pos.tp1 && pos.mult >= TP1_MULT) {
      pos.tp1 = true;
      sellPosition(pos, TP1_PCT, 'TP1 ' + TP1_MULT.toFixed(1) + 'x');
    }
    if (!pos.tp2 && pos.tp1 && pos.mult >= TP2_MULT) {
      pos.tp2 = true;
      sellPosition(pos, TP2_PCT, 'TP2 ' + TP2_MULT.toFixed(1) + 'x');
    }
    // TP3: nessuna vendita. Il 15% residuo corre libero con trailing T3, senza tetto massimo
    if (!pos.tp3 && pos.tp2 && pos.mult >= TP3_MULT) {
      pos.tp3 = true;
      addLog('MOONBAG ' + pos.ticker + ' oltre ' + TP3_MULT.toFixed(1) + 'x: residuo ' + pos.remainingPct + '% libero, trailing 55% del picco (floor ' + TRAIL3_FLOOR.toFixed(2) + 'x)');
      sendTelegramMessage('MOONBAG ' + pos.ticker + NL +
        'Oltre ' + TP3_MULT.toFixed(1) + 'x | Mult: ' + pos.mult.toFixed(2) + 'x' + NL +
        'Residuo ' + pos.remainingPct + '% con trailing 55% del picco (floor ' + TRAIL3_FLOOR.toFixed(2) + 'x)');
      saveState();
    }
  }

  // 5) Time stop: dopo TIME_STOP_MIN minuti sotto TIME_STOP_MULT senza TP1 libera lo slot
  if (ageMin >= TIME_STOP_MIN && pos.mult < TIME_STOP_MULT && !pos.tp1) {
    sellPosition(pos, 100, 'TIME STOP ' + TIME_STOP_MIN + 'm');
  }
}

// ============================================================================
// LOOP VELOCE: POSITION MONITOR (ogni 5s, solo con posizioni aperte)
// ============================================================================
let isMonitorRunning = false;
let isScannerRunning = false;
let shuttingDown = false;

function checkDrawdown() {
  const now = Date.now();
  const eq = calcTotalEquity();
  if (eq > state.peakEquity) state.peakEquity = eq;

  // Baseline giornaliera: si rinnova ogni 24h (il rollover NON riattiva mai il bot)
  if (!(num(state.dayStartEquity) > 0) || now - num(state.dayStartAt) >= DAY_MS) {
    state.dayStartEquity = eq;
    state.dayStartAt = now;
  }

  // Livello 2 - HARD FLOOR (% di startEquity): pausa definitiva, solo /reset sblocca
  const floorUsd = state.startEquity * HARD_FLOOR_PCT / 100;
  if (!state.hardHalt && eq < floorUsd) {
    state.hardHalt = true;
    state.status = 'PAUSED';
    state.pauseReason = 'HARD FLOOR: equity ' + usd(eq) + ' < ' + usd(floorUsd) + ' (' + HARD_FLOOR_PCT + '% di ' + usd(state.startEquity) + ')';
    addLog('SYSTEM Bot in PAUSA DEFINITIVA: ' + state.pauseReason);
    sendTelegramMessage('HARD FLOOR RAGGIUNTO' + NL + state.pauseReason + NL +
      'Pausa definitiva: nuovi ingressi bloccati, le posizioni aperte restano monitorate. Solo /reset ripristina il bot.');
    saveState();
    return;
  }

  // Livello 1 - DAILY DRAWDOWN: pausa manuale, si riprende solo con /riprendi
  const ddDay = state.dayStartEquity > 0 ? (eq - state.dayStartEquity) / state.dayStartEquity * 100 : 0;
  if (state.status === 'ACTIVE' && ddDay <= -DAILY_DD_PCT) {
    state.status = 'PAUSED';
    state.pauseReason = 'Daily drawdown ' + ddDay.toFixed(1) + '% (limite -' + DAILY_DD_PCT + '%, base ' + usd(state.dayStartEquity) + ')';
    addLog('SYSTEM Bot messo in PAUSA: ' + state.pauseReason);
    sendTelegramMessage('STOP DAILY DRAWDOWN' + NL + state.pauseReason + NL +
      'Nuovi ingressi sospesi, le posizioni restano monitorate. Riprendi manualmente con /riprendi.');
    saveState();
  }
}

async function monitorPositions(sid) {
  const mints = state.openPositions.map(function (p) { return p.mint; });
  const data = await fetchMonitorData(mints);
  if (state.sessionId !== sid) return;

  const now = Date.now();
  const tradesBefore = state.stats.closed;
  const openBefore = state.openPositions.length;
  const sources = {};
  for (let i = state.openPositions.length - 1; i >= 0; i--) {
    const pos = state.openPositions[i];
    const d = data.get(pos.mint);
    if (d) {
      pos.currentPrice = d.price;
      pos.priceSource = d.source;
      pos.lastPriceAt = now;
      sources[d.source] = 1;
      if (d.liq !== null) {
        pos.liqUsd = d.liq;
        pos.lastLiqAt = now;
      }
    }
    revalue(pos);
    evaluateExits(pos, !!d, now);
  }

  const srcText = Object.keys(sources).join('+') || 'nessun prezzo';
  state.agents.executor = 'Monitor ' + state.openPositions.length + ' posizioni | prezzi: ' + srcText;
  checkDrawdown();
  recordEquityPoint(state.stats.closed !== tradesBefore || state.openPositions.length !== openBefore);
  saveStateIfDue();
}

async function monitorTick() {
  if (shuttingDown || isMonitorRunning) return;
  if (state.openPositions.length === 0) return;
  isMonitorRunning = true;
  try {
    await monitorPositions(state.sessionId);
  } catch (err) {
    console.error('[MONITOR] Errore:', err.message);
  } finally {
    isMonitorRunning = false;
  }
}

// ============================================================================
// LOOP LENTO: TOKEN SCANNER (ogni 25s, solo se ACTIVE e con slot liberi)
// ============================================================================
async function scannerTick() {
  if (shuttingDown || isScannerRunning) return;
  if (state.status !== 'ACTIVE') return;
  if (state.openPositions.length >= MAX_POSITIONS) {
    state.agents.scanner = 'Slot pieni (' + state.openPositions.length + '/' + MAX_POSITIONS + ') - Monitoraggio';
    return;
  }
  isScannerRunning = true;
  const sid = state.sessionId;
  try {
    const candidates = await runScannerAgent();
    let rugChecks = 0;
    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      if (shuttingDown || state.sessionId !== sid) break;
      if (state.status !== 'ACTIVE' || state.openPositions.length >= MAX_POSITIONS) break;
      if (state.openPositions.some(function (p) { return p.mint === cand.mint; })) continue;
      if (isMintBanned(cand.mint, Date.now())) continue;

      const cached = rugCache.get(cand.mint);
      if (!(cached && cached.until > Date.now())) {
        if (rugChecks >= MAX_RUGCHECKS_PER_SCAN) break;
        rugChecks++;
      }
      const isSafe = await runRugCheckAgent(cand);
      if (state.sessionId !== sid || state.status !== 'ACTIVE' || state.openPositions.length >= MAX_POSITIONS) break;
      if (!isSafe) continue;

      const sizeUsd = runSizerAgent();
      if (sizeUsd <= 0) break;
      openPosition(cand, sizeUsd);
    }
    checkDrawdown();
    recordEquityPoint(false);
    saveStateIfDue();
  } catch (err) {
    console.error('[SCANNER] Errore nel ciclo:', err);
  } finally {
    isScannerRunning = false;
  }
}

// ============================================================================
// ICONE PNG E ASSET PWA DINAMICI
// ============================================================================
function generateSolidPng(width, height, r, g, b) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  function crc32(buf) {
    let crc = ~0;
    for (let i = 0; i < buf.length; i++) {
      crc ^= buf[i];
      for (let j = 0; j < 8; j++) {
        crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
      }
    }
    return (~crc) >>> 0;
  }

  function chunk(type, data) {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;

  const border = Math.round(width / 12);
  const rowSize = 1 + width * 3;
  const raw = Buffer.alloc(rowSize * height);
  for (let y = 0; y < height; y++) {
    raw[y * rowSize] = 0;
    for (let x = 0; x < width; x++) {
      const idx = y * rowSize + 1 + x * 3;
      const isBorder = x < border || x >= width - border || y < border || y >= height - border;
      raw[idx] = isBorder ? 52 : r;
      raw[idx + 1] = isBorder ? 211 : g;
      raw[idx + 2] = isBorder ? 153 : b;
    }
  }

  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

const ICON_192_PNG = generateSolidPng(192, 192, 13, 19, 33);
const ICON_512_PNG = generateSolidPng(512, 512, 13, 19, 33);

const MANIFEST_JSON = JSON.stringify({
  name: 'Gemini Bot - Live Dashboard',
  short_name: 'Gemini Bot',
  start_url: '/',
  scope: '/',
  display: 'standalone',
  background_color: '#060911',
  theme_color: '#060911',
  icons: [
    { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
  ]
}, null, 2);

// Service worker minimo (solo installabilita PWA, nessuna cache)
const SERVICE_WORKER_JS = [
  'self.addEventListener(' + SQ + 'install' + SQ + ', function () { self.skipWaiting(); });',
  'self.addEventListener(' + SQ + 'activate' + SQ + ', function (e) { e.waitUntil(self.clients.claim()); });',
  'self.addEventListener(' + SQ + 'fetch' + SQ + ', function () {});'
].join(NL);

// ============================================================================
// SERVER HTTP E API REST
// ============================================================================
function queryParam(url, name) {
  const q = String(url || '').split('?')[1];
  if (!q) return '';
  const parts = q.split('&');
  for (let i = 0; i < parts.length; i++) {
    const kv = parts[i].split('=');
    if (kv[0] === name) {
      try {
        return decodeURIComponent(kv[1] || '');
      } catch (e) {
        return '';
      }
    }
  }
  return '';
}

function checkAuth(req) {
  if (!DASHBOARD_TOKEN) return true;
  const authHeader = String(req.headers['authorization'] || '');
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  return token === DASHBOARD_TOKEN || queryParam(req.url, 'token') === DASHBOARD_TOKEN;
}

function corsHeaders(extra) {
  return Object.assign({
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Cache-Control': 'no-store'
  }, extra || {});
}

function sendJson(res, statusCode, payload, cors) {
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
  res.writeHead(statusCode, cors ? corsHeaders(headers) : headers);
  res.end(JSON.stringify(payload));
}

function buildStateResponse() {
  const equity = calcTotalEquity();
  const unrealizedPnl = calcUnrealizedPnl();
  const pnl = equity - state.startEquity;
  const pnlPct = state.startEquity > 0 ? pnl / state.startEquity * 100 : 0;
  const drawdownPct = state.peakEquity > 0 ? Math.min(0, (equity - state.peakEquity) / state.peakEquity * 100) : 0;
  const winRate = state.stats.closed > 0 ? state.stats.wins / state.stats.closed * 100 : 0;

  return {
    ok: true,
    serverTime: Date.now(),
    instanceId: INSTANCE_ID,
    storage: 'JSON File (data/state.json)',
    status: state.status,
    pauseReason: state.pauseReason,
    equity: round(equity, 4),
    startEquity: state.startEquity,
    availableCash: round(state.availableCash, 4),
    peakEquity: round(state.peakEquity, 4),
    pnl: round(pnl, 4),
    pnlPct: round(pnlPct, 2),
    unrealizedPnl: round(unrealizedPnl, 4),
    drawdownPct: round(drawdownPct, 2),
    feesPaid: round(state.feesPaid, 4),
    slippagePaid: round(state.slippagePaid, 4),
    config: {
      maxPositions: MAX_POSITIONS,
      sizePct: SIZE_PCT,
      ddStopPct: DAILY_DD_PCT,
      hardFloorPct: HARD_FLOOR_PCT,
      feeNetworkUsd: FEE_NETWORK_USD,
      feeSwapPct: FEE_SWAP_PCT,
      monitorIntervalMs: MONITOR_INTERVAL_MS,
      scanIntervalMs: SCAN_INTERVAL_MS
    },
    agents: state.agents,
    openPositions: state.openPositions,
    closedTrades: state.closedTrades,
    equityHistory: sampleHistory(state.equityHistory, 400),
    logs: state.logs.slice(0, 50),
    stats: Object.assign({}, state.stats, {
      winRate: round(winRate, 1),
      uptimeMs: Date.now() - START_TIME
    })
  };
}

function handleRequest(req, res) {
  const urlPath = (req.url || '/').split('?')[0];
  const method = String(req.method || 'GET').toUpperCase();

  if (urlPath === '/health') {
    sendJson(res, 200, { ok: true, instanceId: INSTANCE_ID, status: state.status, openPositions: state.openPositions.length }, false);
    return;
  }

  if (method === 'OPTIONS') {
    res.writeHead(204, urlPath === '/api/state' ? corsHeaders() : { 'Cache-Control': 'no-store' });
    res.end();
    return;
  }

  if ((method === 'GET' || method === 'HEAD') && (urlPath === '/' || urlPath === '/index.html')) {
    fs.readFile(HTML_FILE, 'utf8', function (err, html) {
      if (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Errore: file index.html non trovato nella root del progetto.');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(html);
    });
    return;
  }

  if (method === 'GET' && urlPath === '/manifest.json') {
    res.writeHead(200, { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(MANIFEST_JSON);
    return;
  }

  if (method === 'GET' && urlPath === '/sw.js') {
    res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(SERVICE_WORKER_JS);
    return;
  }

  if (method === 'GET' && (urlPath === '/icon-192.png' || urlPath === '/icon-512.png' || urlPath === '/favicon.ico')) {
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' });
    res.end(urlPath === '/icon-512.png' ? ICON_512_PNG : ICON_192_PNG);
    return;
  }

  if (urlPath.startsWith('/api/')) {
    if (!checkAuth(req)) {
      sendJson(res, 401, { ok: false, error: 'Non autorizzato: token non valido o mancante.' }, urlPath === '/api/state');
      return;
    }

    if (method === 'GET' && urlPath === '/api/state') {
      sendJson(res, 200, buildStateResponse(), true);
      return;
    }

    if (method === 'POST' && urlPath === '/api/reset') {
      const ct = String(req.headers['content-type'] || '').toLowerCase();
      if (ct.indexOf('application/json') !== 0) {
        sendJson(res, 415, { ok: false, error: 'Serve Content-Type application/json.' }, false);
        return;
      }
      let body = '';
      let tooBig = false;
      req.on('data', function (chunk) {
        body += chunk;
        if (body.length > 1e4) {
          tooBig = true;
          req.destroy();
        }
      });
      req.on('end', async function () {
        if (tooBig) return;
        try {
          const parsed = JSON.parse(body || '{}');
          if (parsed.confirm !== 'RESET') {
            sendJson(res, 400, { ok: false, error: 'Conferma RESET mancante.' }, false);
            return;
          }
          const oldEq = calcTotalEquity();
          await sendTelegramMessage(
            'GEMINI BOT - BACKUP PRE-RESET (' + INSTANCE_ID + ')' + NL +
            'Equity finale: ' + usd(oldEq) + NL +
            'Trade chiusi: ' + state.stats.closed + ' (' + state.stats.wins + 'W / ' + state.stats.losses + 'L)' + NL +
            'PnL Realizzato: ' + usd(state.stats.realizedPnl) + NL +
            'Fee pagate: ' + usd(state.feesPaid)
          );
          resetSession('dashboard');
          sendJson(res, 200, { ok: true }, false);
        } catch (err) {
          sendJson(res, 400, { ok: false, error: 'Richiesta JSON non valida.' }, false);
        }
      });
      return;
    }
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('404 Not Found');
}

const server = http.createServer(handleRequest);

// ============================================================================
// AVVIO, SCHEDULER E SPEGNIMENTO PULITO
// ============================================================================
let monitorTimer = null;
let scannerTimer = null;
let tgTimer = null;

function gracefulShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(NL + '[SYSTEM] Ricevuto ' + signal + ', fermo i loop e salvo lo stato...');
  if (monitorTimer) clearInterval(monitorTimer);
  if (scannerTimer) clearInterval(scannerTimer);
  if (tgTimer) clearInterval(tgTimer);
  const killer = setTimeout(function () { process.exit(0); }, 8000);
  const waitLoops = setInterval(function () {
    if (!isMonitorRunning && !isScannerRunning) {
      clearInterval(waitLoops);
      clearTimeout(killer);
      saveState();
      server.close(function () { process.exit(0); });
      setTimeout(function () { process.exit(0); }, 500);
    }
  }, 100);
}

function startup() {
  loadState();

  server.listen(PORT, '0.0.0.0', function () {
    console.log('====================================================');
    console.log(' GEMINI BOT ATTIVO SULLA PORTA ' + PORT + ' (Istanza: ' + INSTANCE_ID + ')');
    console.log(' Auth Token: ' + (DASHBOARD_TOKEN ? 'ATTIVO' : 'DISATTIVO (Accesso libero)'));
    console.log(' Monitor ' + (MONITOR_INTERVAL_MS / 1000) + 's | Scanner ' + (SCAN_INTERVAL_MS / 1000) + 's | Prezzi: Jupiter + DexScreener fallback');
    console.log('====================================================');

    monitorTimer = setInterval(monitorTick, MONITOR_INTERVAL_MS);
    scannerTimer = setInterval(scannerTick, SCAN_INTERVAL_MS);
    monitorTick();
    scannerTick();

    if (TG_BOT_TOKEN && TG_CHAT_ID) {
      dropTelegramPending().then(function () {
        pollTelegramCommands();
        tgTimer = setInterval(pollTelegramCommands, 4000);
      });
    }
  });

  process.on('SIGTERM', function () { gracefulShutdown('SIGTERM'); });
  process.on('SIGINT', function () { gracefulShutdown('SIGINT'); });
  process.on('unhandledRejection', function (r) {
    console.error('[SYSTEM] unhandledRejection:', r && r.message ? r.message : r);
  });
}

if (require.main === module) {
  startup();
} else {
  module.exports = {
    getState: function () { return state; },
    setState: function (s) { state = s; },
    createInitialState: createInitialState,
    monitorTick: monitorTick,
    scannerTick: scannerTick,
    handleRequest: handleRequest,
    pollTelegramCommands: pollTelegramCommands,
    cleanupSeenMints: cleanupSeenMints,
    calcTotalEquity: calcTotalEquity,
    buildStateResponse: buildStateResponse,
    cooldowns: cooldowns,
    saveState: saveState,
    isRunning: function () { return { monitor: isMonitorRunning, scanner: isScannerRunning }; }
  };
}
