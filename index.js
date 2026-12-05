'use strict';

// ============================================================================
// GEMINI BOT v3 - Paper trading ad alta asimmetria su Solana (architettura Execution Adapter)
// Node.js >= 18, zero dipendenze esterne (solo moduli nativi: http, fs, path, crypto, zlib)
//
// MODALITA: 100% PAPER TRADING. Nessuna chiave privata, nessuna transazione reale.
// Tutta la parte decisionale (Scanner, Risk/Rug, Sizer, Exit Engine) parla con un solo
// ExecutionAdapter: oggi PaperExecutionAdapter, domani LiveSolanaExecutionAdapter (interfaccia gia
// definita ma volutamente disattivata: un EXECUTION_MODE diverso da paper viene RIFIUTATO).
//
// PERCHE LA v2 FACEVA 0 TRADE (analisi con stime e ipotesi dichiarate)
//  - Pump.fun -> PumpSwap/Raydium: la pool migrata ha circa 85 SOL lato quote, quindi liquidita
//    DexScreener (due lati) ~ $25-35k e FDV ~ $60-80k, cioe FDV/liq ~ 2-3 alla migrazione. Con
//    prodotto costante la liquidita cresce come la radice del prezzo, quindi il rapporto cresce come
//    la radice del moltiplicatore: x5 => ~5, x25 => ~12. Il tetto fisso a 25 non colpisce le pool
//    appena migrate ma tutte quelle gia pompate o boostate, cioe i token che le liste DexScreener
//    boosts/profiles restituiscono (liste sbilanciate verso token a pagamento).
//  - Le stesse liste contengono molti token piu vecchi di 3 ore: MAX_POOL_AGE_MIN 180 li taglia.
//  - VEL (vol5m > 2.5x la media h1/12) e BUY >= 68% sono due code dello stesso evento (spike di
//    acquisti): coincidono per pochi secondi, un trend organico (1.2-1.8x, buy 55-65%) non passa mai.
//    In piu la media h1/12 contiene il 5m corrente e sottostima la base nei pool giovani.
//  - 11 filtri in AND che lasciano passare il 35-90% dei token danno una probabilita congiunta sotto
//    lo 0.1%: con ~40 token valutati per ciclo si attende meno di 1 candidato ogni 5 ore.
// NUOVA CALIBRAZIONE: la SICUREZZA resta dura (hard gates), la QUALITA diventa punteggio.
//
// COSA CAMBIA RISPETTO ALLA v2
//  1. SCANNER A PUNTEGGIO: Hard Gates inderogabili (coppia/quote, liquidita, eta, volume minimo,
//     honeypot, anti-wash, FDV/liq massimo assoluto, buy ratio minimo, momentum non negativo, volume non
//     in calo) + SCORE 0-100 ponderato (accelerazione volume, buy pressure, momentum 5m, profondita,
//     turnover, FDV/liq, eta, flusso tx, penalita overheating/wash/makers). Si entra solo sopra
//     MIN_ENTRY_SCORE, in ordine di punteggio. Ogni gate che fallisce e contato (funnel).
//  2. DISCOVERY MULTI-FONTE: DexScreener profiles + boosts (latest e top) + GeckoTerminal new e
//     trending pools, ciascuna con la sua cadenza, pool di candidati deduplicato per mint, backoff
//     su HTTP 429 con Retry-After, telemetria per sorgente. GeckoTerminal porta anche i wallet unici
//     (buyers/sellers) usati per l anti-wash.
//  3. RUGCHECK INTELLIGENTE: rischi FATALI (mint/freeze authority, LP non bloccata ne bruciata,
//     holder concentrati, rugged, copycat, mutable ad alto rischio, Token-2022 pericolosi) separati dai
//     WARNING (punti di rischio che riducono la size). Stato PENDING per metadati e lock non ancora
//     indicizzati (non e un ban). Errori API: sempre fail-closed.
//  4. EXECUTION ADAPTER: quote simulata (prodotto costante, price impact, slippage), priority fee e
//     Jito tip configurabili, esito tx (confermata, revert per slippage, scaduta) con retry e fee
//     crescenti, saldo SOL gas SEPARATO dal capitale (riserva per le uscite, rent ATA rimborsabile),
//     riconciliazione esatta di token e USD per ogni fill.
//  5. EXIT ENGINE: decisioni separate dall esecuzione (intenti di vendita), gap di prezzo gestiti in
//     sequenza (TP1+TP2 nello stesso tick), filtro anti-spike rialzista, rug protection a piu livelli
//     (liquidita assoluta, drain di LP via indice k = liq / radice(prezzo), flash crash, no-bid).
//  6. TELEMETRIA: funnel per codice di scarto (API e Telegram /funnel), /status con Win Rate, Profit
//     Factor, Expectancy, drawdown giornaliero residuo; /api/state resta retrocompatibile (solo campi
//     aggiunti, nessuno rimosso).
//  7. RESILIENZA: ogni modifica di stato avviene in blocchi sincroni con revalidazione di sessione
//     dopo ogni await, lock per mint, salvataggio atomico (tmp + rename) con backup, backoff
//     esponenziale con jitter, timeout su ogni chiamata.
//
// NOTA CONTABILE: le fee di rete sono pagate in SOL dal wallet gas (separato) e imputate al PnL in
// USD al prezzo SOL corrente. L equity resta cassa + valore di mercato dei token (formula invariata).
// Identita verificata a ogni fill: variazione equity = -(fee AMM + fee di rete + slippage).
//
// NOTA JUPITER: si usa la Price API v3 (https://api.jup.ag/price/v3). Il parser accetta anche la v2.
// Con una chiave Jupiter imposta JUPITER_API_KEY (inviata come header x-api-key).
//
// VARIABILI AMBIENTE (tutte opzionali, tra parentesi il default)
//  Base:      PORT, DASHBOARD_TOKEN, DATA_DIR, TG_BOT_TOKEN, TG_CHAT_ID (alias TELEGRAM_TOKEN,
//             TELEGRAM_CHAT_ID), MONITOR_INTERVAL_MS (5000), SCAN_INTERVAL_MS (25000),
//             JUPITER_PRICE_URL, JUPITER_API_KEY, EXECUTION_MODE (paper)
//  Capitale:  START_EQUITY (40), MAX_POSITIONS (2), SIZE_PCT (0.15), MIN_TRADE_USD (1.5),
//             DAILY_DD_PCT (20), HARD_FLOOR_PCT (55)
//  Scanner:   MIN_LIQ_USD (12000), MIN_POOL_AGE_MIN (3), MAX_POOL_AGE_MIN (360), MIN_VOL5M_USD (1500),
//             MIN_TURNOVER_5M (0.04), MIN_TX_5M (8), MIN_BUY_RATIO_HARD (52), MIN_VOL_ACCEL_HARD (0.8),
//             MIN_M5_CHANGE_PCT (0.5), MAX_M5_CHANGE_PCT (120), MAX_H1_CHANGE_PCT (500),
//             MAX_FDV_LIQ_HARD (60), MAX_AVG_TX_LIQ_FRAC (0.15), MAX_TURNOVER_5M (6),
//             HONEY_MIN_TX (20), HONEY_MAX_SELL_PCT (2), MIN_ENTRY_SCORE (52), ENABLE_GT_MAKERS (1)
//  RugCheck:  RUG_MAX_TOP1_PCT (30), RUG_MAX_TOP10_PCT (70), RUG_MIN_LP_LOCKED_PCT (50),
//             RUG_MAX_POINTS (60), RUG_MAX_SCORE (4000), RUG_LP_GRACE_MIN (15),
//             RUG_LP_TRUSTED_DEX (pumpswap)
//  Uscite:    STOP_LOSS_MULT (0.75), TP1_MULT (2), TP1_PCT (50), TP2_MULT (4), TP2_PCT (35),
//             TP3_MULT (8), TIME_STOP_MIN (20), TIME_STOP_MULT (1.2)
//  Rug live:  LIQ_DRAIN_RATIO (0.45), FLASH_DROP_PCT (35), INSTANT_CRASH_PCT (50), NO_BID_MS (30000),
//             SPIKE_UP_PCT (100)
//  Esecuzione: BASE_FEE_SOL (0.000005), PRIORITY_FEE_SOL (0.00005), JITO_TIP_SOL (0.0001),
//             URGENT_FEE_MULT (3), RETRY_FEE_ESCALATION (1.5), EXEC_MAX_ATTEMPTS (3),
//             ATA_RENT_SOL (0.00203928), GAS_START_SOL (0.05), GAS_LOW_SOL (0.012),
//             GAS_AUTO_TOPUP (1), GAS_TOPUP_SOL (0.05), SOL_PRICE_FALLBACK_USD (150),
//             FEE_SWAP_PCT (0.25), BASE_SLIPPAGE_PCT (0.8), ENTRY_SLIPPAGE_BPS (400),
//             EXIT_SLIPPAGE_BPS (1500), URGENT_SLIPPAGE_BPS (9000), MAX_ENTRY_IMPACT_PCT (3),
//             ENTRY_MAX_DRIFT_UP_PCT (8), ENTRY_MAX_DRIFT_DOWN_PCT (15),
//             PAPER_FILL_JITTER_PCT (0.35), PAPER_TX_FAIL_PCT (2), PAPER_REVERT_PCT (1),
//             FEE_NETWORK_USD (0 = disattivato; se > 0 sostituisce il modello SOL con una fee fissa)
// ============================================================================

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

const VERSION = '3.0.0';
const NL = String.fromCharCode(10);
const SQ = String.fromCharCode(39);
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const SOL_MINT = 'So11111111111111111111111111111111111111112';
const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const USDT_MINT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';
const QUOTE_OK = {};
QUOTE_OK[SOL_MINT] = 1;
QUOTE_OK[USDC_MINT] = 1;
QUOTE_OK[USDT_MINT] = 1;

function envNum(name, def) {
  const v = parseFloat(process.env[name]);
  return Number.isFinite(v) ? v : def;
}

function envStr(name, alt) {
  return String(process.env[name] || (alt ? process.env[alt] : '') || '').trim();
}

function envBool(name, def) {
  const raw = process.env[name] === undefined ? '' : String(process.env[name]).trim().toLowerCase();
  if (raw === '') return def;
  return raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on';
}

function envList(name, def) {
  const raw = process.env[name] === undefined ? def : String(process.env[name]);
  return raw.split(',').map(function (s) { return s.trim().toLowerCase(); }).filter(function (s) { return s.length > 0; });
}

// ============================================================================
// CONFIGURAZIONE
// ============================================================================

// --- Server, loop, storage ---
const PORT = Math.floor(envNum('PORT', 3000));
const DASHBOARD_TOKEN = envStr('DASHBOARD_TOKEN');
const MONITOR_INTERVAL_MS = Math.max(250, Math.floor(envNum('MONITOR_INTERVAL_MS', 5000)));
const SCAN_INTERVAL_MS = Math.max(1000, Math.floor(envNum('SCAN_INTERVAL_MS', 25000)));
const JUPITER_PRICE_URL = envStr('JUPITER_PRICE_URL') || 'https://api.jup.ag/price/v3';
const JUPITER_API_KEY = envStr('JUPITER_API_KEY');
const TG_BOT_TOKEN = envStr('TG_BOT_TOKEN', 'TELEGRAM_TOKEN');
const TG_CHAT_ID = envStr('TG_CHAT_ID', 'TELEGRAM_CHAT_ID');
const DATA_DIR = envStr('DATA_DIR') || path.join(__dirname, 'data');
const STATE_FILE = path.join(DATA_DIR, 'state.json');
const STATE_BACKUP_FILE = path.join(DATA_DIR, 'state.json.bak');
const HTML_FILE = path.join(__dirname, 'index.html');

// Il bot resta al 100% in paper trading: qualunque modalita diversa da paper viene rifiutata.
const EXECUTION_MODE_REQUESTED = (envStr('EXECUTION_MODE') || 'paper').toLowerCase();
const EXECUTION_MODE = 'paper';

// --- Capitale e rischio ---
const START_EQUITY = envNum('START_EQUITY', 40);
const MAX_POSITIONS = Math.max(1, Math.floor(envNum('MAX_POSITIONS', 2)));
const SIZE_PCT = envNum('SIZE_PCT', 0.15);
const MIN_TRADE_USD = envNum('MIN_TRADE_USD', 1.5);
const MAX_SIZE_LIQ_FRAC = envNum('MAX_SIZE_LIQ_FRAC', 0.01);
const DAILY_DD_PCT = envNum('DAILY_DD_PCT', 20);
const HARD_FLOOR_PCT = envNum('HARD_FLOOR_PCT', 55);
const DAY_MS = 24 * 60 * 60 * 1000;
const CONSEC_LOSS_HALVE = 2;

// --- Scanner: HARD GATES (sicurezza, inderogabili) ---
const MIN_LIQ_USD = envNum('MIN_LIQ_USD', 12000);
const MIN_POOL_AGE_MIN = envNum('MIN_POOL_AGE_MIN', 3);
const MAX_POOL_AGE_MIN = envNum('MAX_POOL_AGE_MIN', 360);
const MIN_VOL5M_USD = envNum('MIN_VOL5M_USD', 1500);
const MIN_TURNOVER_5M = envNum('MIN_TURNOVER_5M', 0.04);
const MIN_TX_5M = envNum('MIN_TX_5M', 8);
const MAX_AVG_TX_LIQ_FRAC = envNum('MAX_AVG_TX_LIQ_FRAC', 0.15);
const MAX_TURNOVER_5M = envNum('MAX_TURNOVER_5M', 6);
const HONEY_MIN_TX = envNum('HONEY_MIN_TX', 20);
const HONEY_MAX_SELL_PCT = envNum('HONEY_MAX_SELL_PCT', 2);
const MIN_UNIQUE_BUYERS_RATIO = envNum('MIN_UNIQUE_BUYERS_RATIO', 0.25);
const MIN_BUYERS_5M = envNum('MIN_BUYERS_5M', 5);
const MAX_FDV_LIQ_HARD = envNum('MAX_FDV_LIQ_HARD', 60);
const MAX_H1_CHANGE_PCT = envNum('MAX_H1_CHANGE_PCT', 500);
const MIN_BUY_RATIO_HARD = envNum('MIN_BUY_RATIO_HARD', 52);
const MIN_VOL_ACCEL_HARD = envNum('MIN_VOL_ACCEL_HARD', 0.8);
const MIN_M5_CHANGE_PCT = envNum('MIN_M5_CHANGE_PCT', 0.5);
const MAX_M5_CHANGE_PCT = envNum('MAX_M5_CHANGE_PCT', 120);

// --- Scanner: punteggio di ingresso e discovery ---
const MIN_ENTRY_SCORE = envNum('MIN_ENTRY_SCORE', 52);
const ENABLE_GT_MAKERS = envBool('ENABLE_GT_MAKERS', true);
const MAX_MINTS_PER_SCAN = 60;
const MAX_RUGCHECKS_PER_SCAN = 4;
const RESCAN_AFTER_MS = 60 * 1000;
const DISCOVERY_POOL_TTL_MS = 20 * 60 * 1000;
const DISCOVERY_POOL_MAX = 400;
const NEAR_MISS_LOGS_PER_SCAN = 3;

// --- RugCheck ---
const RUG_MAX_TOP1_PCT = envNum('RUG_MAX_TOP1_PCT', 30);
const RUG_MAX_TOP10_PCT = envNum('RUG_MAX_TOP10_PCT', 70);
const RUG_MIN_LP_LOCKED_PCT = envNum('RUG_MIN_LP_LOCKED_PCT', 50);
const RUG_MAX_POINTS = envNum('RUG_MAX_POINTS', 60);
const RUG_MAX_SCORE = envNum('RUG_MAX_SCORE', 4000);
const RUG_LP_GRACE_MIN = envNum('RUG_LP_GRACE_MIN', 15);
const RUG_LP_TRUSTED_DEX = envList('RUG_LP_TRUSTED_DEX', 'pumpswap');
const RUG_CACHE_OK_MS = 10 * 60 * 1000;
const RUG_CACHE_BLOCK_MS = 10 * 60 * 1000;
const RUG_CACHE_ERROR_MS = 45 * 1000;
const RUG_CACHE_PENDING_MS = 60 * 1000;

// --- Uscite asimmetriche (parametri strategia invariati rispetto alla v2) ---
const STOP_LOSS_MULT = envNum('STOP_LOSS_MULT', 0.75);
const TP1_MULT = envNum('TP1_MULT', 2.0);
const TP1_PCT = envNum('TP1_PCT', 50);
const TP2_MULT = envNum('TP2_MULT', 4.0);
const TP2_PCT = envNum('TP2_PCT', 35);
const TP3_MULT = envNum('TP3_MULT', 8.0);
const TRAIL1_FRAC = 0.75;
const TRAIL1_FLOOR = 1.45;
const TRAIL2_FRAC = 0.65;
const TRAIL2_FLOOR = 2.50;
const TRAIL3_FRAC = 0.55;
const TRAIL3_FLOOR = 4.50;
const TIME_STOP_MIN = envNum('TIME_STOP_MIN', 20);
const TIME_STOP_MULT = envNum('TIME_STOP_MULT', 1.20);

// --- Rug protection in posizione ---
const LIQ_CRASH_ABS_USD = 2500;
const LIQ_CRASH_DROP = 0.75;
const LIQ_STALE_MS = 120 * 1000;
const LIQ_DRAIN_RATIO = envNum('LIQ_DRAIN_RATIO', 0.45);
const LIQ_DRAIN_STEP = 0.60;
const FLASH_DROP_PCT = envNum('FLASH_DROP_PCT', 35);
const FLASH_EXTREME_PCT = 55;
const FLASH_WINDOW_MS = 30 * 1000;
const INSTANT_CRASH_PCT = envNum('INSTANT_CRASH_PCT', 50);
const NO_BID_MS = envNum('NO_BID_MS', 30000);
const SPIKE_UP_PCT = envNum('SPIKE_UP_PCT', 100);
const ALERT_MODE_MS = 60 * 1000;

// --- Esecuzione simulata ---
const FEE_SWAP_PCT = envNum('FEE_SWAP_PCT', 0.25);
const BASE_SLIPPAGE_PCT = envNum('BASE_SLIPPAGE_PCT', 0.8);
const IMPACT_MULT = 2;
const RUG_EXTRA_SLIPPAGE_PCT = envNum('RUG_EXTRA_SLIPPAGE_PCT', 45);
const ENTRY_SLIPPAGE_BPS = envNum('ENTRY_SLIPPAGE_BPS', 400);
const EXIT_SLIPPAGE_BPS = envNum('EXIT_SLIPPAGE_BPS', 1500);
const URGENT_SLIPPAGE_BPS = envNum('URGENT_SLIPPAGE_BPS', 9000);
const MAX_ENTRY_IMPACT_PCT = envNum('MAX_ENTRY_IMPACT_PCT', 3);
const BASE_FEE_SOL = envNum('BASE_FEE_SOL', 0.000005);
const PRIORITY_FEE_SOL = envNum('PRIORITY_FEE_SOL', 0.00005);
const JITO_TIP_SOL = envNum('JITO_TIP_SOL', 0.0001);
const URGENT_FEE_MULT = envNum('URGENT_FEE_MULT', 3);
const RETRY_FEE_ESCALATION = envNum('RETRY_FEE_ESCALATION', 1.5);
const EXEC_MAX_ATTEMPTS = Math.max(1, Math.floor(envNum('EXEC_MAX_ATTEMPTS', 3)));
const FEE_NETWORK_USD_OVERRIDE = envNum('FEE_NETWORK_USD', 0);
const PAPER_FILL_JITTER_PCT = envNum('PAPER_FILL_JITTER_PCT', 0.35);
const PAPER_TX_FAIL_PCT = envNum('PAPER_TX_FAIL_PCT', 2);
const PAPER_REVERT_PCT = envNum('PAPER_REVERT_PCT', 1);
const DEFAULT_TOKEN_DECIMALS = 6;
const EXIT_RESERVE_TXS = 3;

// --- Wallet gas (SOL), separato dal capitale allocato ---
const ATA_RENT_SOL = envNum('ATA_RENT_SOL', 0.00203928);
const GAS_START_SOL = envNum('GAS_START_SOL', 0.05);
const GAS_LOW_SOL = envNum('GAS_LOW_SOL', 0.012);
const GAS_AUTO_TOPUP = envBool('GAS_AUTO_TOPUP', true);
const GAS_TOPUP_SOL = envNum('GAS_TOPUP_SOL', 0.05);
const SOL_PRICE_FALLBACK_USD = envNum('SOL_PRICE_FALLBACK_USD', 150);
const SOL_PRICE_MAX_AGE_MS = 120 * 1000;

// --- Rete, persistenza, storico ---
const RATE_LIMIT_COOLDOWN_MS = 30 * 1000;
const RATE_LIMIT_MAX_COOLDOWN_MS = 5 * 60 * 1000;
const MAX_QUEUE_WAIT_MS = 4000;
const LIQ_CHECK_INTERVAL_MS = 30 * 1000;
const DS_FALLBACK_MIN_GAP_MS = 4 * 1000;
const DS_FORCE_MIN_GAP_MS = 2500;
const STATE_SAVE_INTERVAL_MS = 30 * 1000;
const STATE_BACKUP_EVERY_MS = 5 * 60 * 1000;
const SEEN_MAX_AGE_MS = 12 * 60 * 60 * 1000;
const SEEN_MAX_ENTRIES = 3000;
const HIST_MAX = 1200;
const HIST_MIN_GAP_MS = 60 * 1000;
const CLOSED_MAX = 300;
const REJECTS_MAX = 40;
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

function spct(x, d) {
  const n = num(x);
  return (n >= 0 ? '+' : '') + n.toFixed(d === undefined ? 1 : d) + '%';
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

function clamp(x, lo, hi) {
  return Math.min(hi, Math.max(lo, x));
}

// Rampa lineare 0..1 tra x0 e x1 (0 sotto x0, 1 sopra x1)
function ramp(x, x0, x1) {
  if (x1 === x0) return x >= x1 ? 1 : 0;
  return clamp((x - x0) / (x1 - x0), 0, 1);
}

function sleep(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

function has(text, part) {
  return String(text).indexOf(part) >= 0;
}

function bump(obj, key, n) {
  obj[key] = (obj[key] || 0) + (n === undefined ? 1 : n);
}

// Arrotonda per difetto ai decimali del token (nessun token creato dal nulla)
function floorDec(x, d) {
  const k = Math.pow(10, d);
  return Math.floor(num(x) * k) / k;
}

// Prima percentuale presente in un testo (es. 42.5% -> 42.5), senza espressioni regolari
function parsePctText(s) {
  const str = String(s === undefined || s === null ? '' : s);
  const at = str.indexOf('%');
  if (at <= 0) return null;
  let i = at - 1;
  while (i >= 0 && str.charAt(i) === ' ') i--;
  const end = i + 1;
  while (i >= 0) {
    const c = str.charAt(i);
    if ((c >= '0' && c <= '9') || c === '.') i--;
    else break;
  }
  const v = parseFloat(str.slice(i + 1, end));
  return Number.isFinite(v) ? v : null;
}

function topEntries(obj, n) {
  const keys = Object.keys(obj || {});
  keys.sort(function (a, b) { return num(obj[b]) - num(obj[a]); });
  return keys.slice(0, n).map(function (k) { return [k, obj[k]]; });
}

function joinTop(obj, n) {
  const t = topEntries(obj, n);
  if (t.length === 0) return 'nessuno';
  return t.map(function (e) { return e[0] + ' ' + e[1]; }).join(', ');
}

// ============================================================================
// STATO E PERSISTENZA
// ============================================================================
// Regola anti-race: ogni modifica a state avviene in blocchi SINCRONI (nessun await nel mezzo) e,
// dopo ogni await, il codice rivalida sessione e posizione. saveState e sincrono e atomico, quindi
// non puo mai fotografare uno stato a meta.

function emptyFunnel(now) {
  return {
    since: now,
    scans: 0,
    discovered: 0,
    evaluated: 0,
    noPair: 0,
    passedGates: 0,
    passedScore: 0,
    rugChecked: 0,
    rugPass: 0,
    rugBlock: 0,
    rugPending: 0,
    rugError: 0,
    entries: 0,
    execReject: 0,
    reasons: {},
    also: {},
    rugReasons: {},
    rugWarns: {},
    sources: {},
    last: { at: 0, found: 0, fresh: 0, evaluated: 0, noPair: 0, candidates: 0, bestScore: 0, reasons: {}, near: [] }
  };
}

function createInitialState() {
  const now = Date.now();
  return {
    schema: 3,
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
      { t: now, m: 'SYSTEM Avvio istanza ' + INSTANCE_ID + ' (PAPER, v' + VERSION + ') con equity iniziale ' + usd(START_EQUITY) }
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
      cycles: 0,
      grossProfit: 0,
      grossLoss: 0,
      sumPct: 0,
      maxConsecutiveLosses: 0,
      failedTx: 0,
      orphanFeesUsd: 0,
      reconcileMismatch: 0
    },
    agents: {
      scanner: 'In attesa del primo ciclo...',
      rug: 'Pronto (Fail-closed)',
      sizer: 'Base ' + Math.round(SIZE_PCT * 100) + '% equity',
      executor: 'Monitor attivo solo con posizioni aperte',
      logger: 'Audit trail attivo',
      equity: 'Start ' + usd(START_EQUITY)
    },
    seenMints: {},
    gas: {
      sol: GAS_START_SOL,
      reservedSol: 0,
      rentLockedSol: 0,
      spentSol: 0,
      tipsSol: 0,
      topupSol: 0,
      topups: 0,
      lowAlerted: false
    },
    funnel: emptyFunnel(now),
    recentRejects: []
  };
}

let state = createInitialState();
let lastSaveAt = 0;
let lastBackupAt = 0;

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

// Scrittura immediata e atomica (tmp + rename). Copia di sicurezza state.json.bak al massimo
// ogni STATE_BACKUP_EVERY_MS: se il file principale si corrompe si riparte dall ultima copia buona.
function saveState() {
  ensureDataDir();
  try {
    const tmpFile = STATE_FILE + '.tmp';
    fs.writeFileSync(tmpFile, JSON.stringify(state), 'utf8');
    const now = Date.now();
    if (now - lastBackupAt >= STATE_BACKUP_EVERY_MS && fs.existsSync(STATE_FILE)) {
      try {
        fs.copyFileSync(STATE_FILE, STATE_BACKUP_FILE);
        lastBackupAt = now;
      } catch (e) {
        // il backup e best effort: non deve mai bloccare il salvataggio principale
      }
    }
    fs.renameSync(tmpFile, STATE_FILE);
    lastSaveAt = now;
  } catch (err) {
    console.error('[STORAGE] Errore salvataggio stato:', err.message);
  }
}

// Scrittura periodica: al massimo una volta ogni STATE_SAVE_INTERVAL_MS
function saveStateIfDue() {
  if (Date.now() - lastSaveAt >= STATE_SAVE_INTERVAL_MS) saveState();
}

// Riallinea i valori derivati di una posizione dopo ogni nuovo prezzo o vendita
function revalue(pos) {
  pos.mult = pos.entryPrice > 0 ? pos.currentPrice / pos.entryPrice : 1;
  if (pos.mult > num(pos.peakMult)) pos.peakMult = pos.mult;
  pos.currentValueUsd = pos.tokens * pos.currentPrice;
  // PnL live = incassi parziali netti + valore di mercato residuo - esborso totale (size + fee di rete)
  pos.pnlUsd = pos.realizedPartialUsd + pos.currentValueUsd - pos.outlayUsd;
  pos.pnlPct = pos.sizeUsd > 0 ? pos.pnlUsd / pos.sizeUsd * 100 : 0;
}

// Porta le posizioni salvate (anche da versioni precedenti) al formato corrente.
// Le quantita DERIVATE (remainingPct, costBasisRemaining) si ricalcolano SEMPRE dai token residui:
// nessuna deriva possibile dopo un riavvio.
function normalizePosition(p) {
  const pos = Object.assign({}, p);
  pos.entryPrice = num(pos.entryPrice);
  pos.entryMid = num(pos.entryMid) || pos.entryPrice;
  pos.currentPrice = num(pos.currentPrice) || pos.entryPrice;
  pos.sizeUsd = num(pos.sizeUsd);
  pos.decimals = Number.isFinite(Number(pos.decimals)) ? clamp(Math.floor(Number(pos.decimals)), 0, 12) : DEFAULT_TOKEN_DECIMALS;
  pos.realizedPartialUsd = num(pos.realizedPartialUsd);
  pos.outlayUsd = num(pos.outlayUsd) || pos.sizeUsd;
  const legacyPct = pos.remainingPct === undefined ? 100 : num(pos.remainingPct);
  const legacyBasis = num(pos.costBasisRemaining) || pos.sizeUsd * legacyPct / 100;
  if (!(num(pos.tokens) > 0)) pos.tokens = pos.entryPrice > 0 ? legacyBasis / pos.entryPrice : 0;
  pos.tokens = num(pos.tokens);
  pos.tokensBought = num(pos.tokensBought) || pos.tokens;
  if (pos.tokens > pos.tokensBought) pos.tokensBought = pos.tokens;
  const frac = pos.tokensBought > 0 ? pos.tokens / pos.tokensBought : 0;
  pos.remainingPct = round(frac * 100, 4);
  pos.costBasisRemaining = pos.outlayUsd * frac;
  pos.feesUsd = num(pos.feesUsd);
  pos.slippageUsd = num(pos.slippageUsd);
  pos.entryLiqUsd = num(pos.entryLiqUsd);
  pos.liqUsd = num(pos.liqUsd) || pos.entryLiqUsd;
  pos.lastLiqAt = num(pos.lastLiqAt);
  pos.lastPriceAt = num(pos.lastPriceAt);
  pos.openedAt = num(pos.openedAt) || Date.now();
  pos.entryScore = num(pos.entryScore);
  pos.rentSol = num(pos.rentSol);
  pos.gasReserveSol = num(pos.gasReserveSol);
  pos.tp3 = !!pos.tp3;
  pos.tp2 = !!pos.tp2 || pos.tp3;
  pos.tp1 = !!pos.tp1 || pos.tp2;
  pos.peakMult = num(pos.peakMult);
  revalue(pos);
  return pos;
}

// Controlli di coerenza di una posizione: ritorna l elenco dei problemi (vuoto = tutto ok)
function auditPosition(pos) {
  const issues = [];
  const eps = 1e-6;
  if (!(pos.tokens >= 0)) issues.push('tokens negativi');
  if (pos.tokens > pos.tokensBought * (1 + eps) + eps) issues.push('tokens > tokensBought');
  if (pos.remainingPct < -eps || pos.remainingPct > 100 + 1e-3) issues.push('remainingPct fuori range');
  if (pos.costBasisRemaining < -eps) issues.push('costBasisRemaining negativo');
  const expectBasis = pos.tokensBought > 0 ? pos.outlayUsd * pos.tokens / pos.tokensBought : 0;
  if (Math.abs(pos.costBasisRemaining - expectBasis) > 1e-4 + Math.abs(expectBasis) * 1e-6) issues.push('costBasisRemaining incoerente');
  if (pos.peakMult + 1e-9 < pos.mult) issues.push('peakMult < mult');
  if (pos.tp3 && !pos.tp2) issues.push('tp3 senza tp2');
  if (pos.tp2 && !pos.tp1) issues.push('tp2 senza tp1');
  return issues;
}

// Riconciliazione della cassa: la cassa attesa si ricostruisce SOLO dai registri per trade.
// cassa = start + PnL realizzato dei trade chiusi + sum(incassi parziali - esborso) delle aperte
//         - costi non attribuibili a una posizione (ordini falliti senza ingresso)
function reconcileBooks() {
  let expected = num(state.startEquity) + num(state.stats.realizedPnl) - num(state.stats.orphanFeesUsd);
  for (let i = 0; i < state.openPositions.length; i++) {
    const p = state.openPositions[i];
    expected += num(p.realizedPartialUsd) - num(p.outlayUsd);
  }
  const drift = num(state.availableCash) - expected;
  return {
    cash: round(state.availableCash, 6),
    expectedCash: round(expected, 6),
    drift: round(drift, 6),
    ok: Math.abs(drift) < 0.01
  };
}

function mergeFunnel(base, p) {
  if (!p || typeof p !== 'object') return base;
  const out = Object.assign({}, base, p);
  out.reasons = Object.assign({}, p.reasons || {});
  out.also = Object.assign({}, p.also || {});
  out.rugReasons = Object.assign({}, p.rugReasons || {});
  out.rugWarns = Object.assign({}, p.rugWarns || {});
  out.sources = Object.assign({}, p.sources || {});
  out.last = Object.assign({}, base.last, p.last || {});
  return out;
}

function readStateFile(file) {
  try {
    if (!fs.existsSync(file)) return null;
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (parsed && typeof parsed.availableCash === 'number') return parsed;
  } catch (err) {
    console.error('[STORAGE] File ' + path.basename(file) + ' non leggibile:', err.message);
  }
  return null;
}

function loadState() {
  ensureDataDir();
  let parsed = readStateFile(STATE_FILE);
  let fromBackup = false;
  if (!parsed) {
    parsed = readStateFile(STATE_BACKUP_FILE);
    fromBackup = !!parsed;
  }
  if (!parsed) {
    if (fs.existsSync(STATE_FILE)) {
      // file presente ma inutilizzabile: lo conservo per analisi invece di sovrascriverlo
      try {
        fs.renameSync(STATE_FILE, STATE_FILE + '.corrupt-' + Date.now());
      } catch (e) {
        console.error('[STORAGE] Impossibile archiviare il file corrotto:', e.message);
      }
    }
    state = createInitialState();
    saveState();
    return;
  }

  const base = createInitialState();
  const savedStats = parsed.stats || {};
  state = Object.assign({}, base, parsed, {
    schema: 3,
    stats: Object.assign({}, base.stats, savedStats),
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
    slippagePaid: num(parsed.slippagePaid),
    gas: Object.assign({}, base.gas, parsed.gas || {}),
    funnel: mergeFunnel(base.funnel, parsed.funnel),
    recentRejects: Array.isArray(parsed.recentRejects) ? parsed.recentRejects.slice(0, REJECTS_MAX) : []
  });

  // Riserva gas e rent ATA sono quantita derivate dalle posizioni aperte: si ricalcolano sempre
  let reserved = 0;
  let rent = 0;
  for (let i = 0; i < state.openPositions.length; i++) {
    reserved += num(state.openPositions[i].gasReserveSol);
    rent += num(state.openPositions[i].rentSol);
  }
  state.gas.reservedSol = reserved;
  state.gas.rentLockedSol = rent;
  state.gas.sol = num(state.gas.sol);

  // Stato salvato da una versione senza Profit Factor: ricostruzione approssimata dai trade chiusi
  if (typeof savedStats.grossProfit !== 'number') {
    let gp = 0;
    let gl = 0;
    let sp = 0;
    for (let k = 0; k < state.closedTrades.length; k++) {
      const n = num(state.closedTrades[k].net);
      if (n >= 0) gp += n;
      else gl += -n;
      sp += num(state.closedTrades[k].pnlPct);
    }
    state.stats.grossProfit = gp;
    state.stats.grossLoss = gl;
    state.stats.sumPct = sp;
    addLog('SYSTEM Profit Factor e Expectancy ricostruiti dagli ultimi ' + state.closedTrades.length + ' trade (stima)');
  }

  if (!(num(parsed.dayStartEquity) > 0)) {
    state.dayStartEquity = calcTotalEquity();
    state.dayStartAt = Date.now();
  }
  addLog('SYSTEM Ripristinato stato da ' + (fromBackup ? 'BACKUP' : 'disco') + ' (' + state.openPositions.length + ' posizioni aperte)');

  const books = reconcileBooks();
  if (!books.ok) {
    addLog('SYSTEM RECONCILE deriva cassa ' + usd(books.drift, 4) + ' (attesa ' + usd(books.expectedCash, 4) + ', reale ' + usd(books.cash, 4) + ')');
  }
  for (let j = 0; j < state.openPositions.length; j++) {
    const issues = auditPosition(state.openPositions[j]);
    if (issues.length > 0) addLog('SYSTEM AUDIT ' + state.openPositions[j].ticker + ': ' + issues.join(', '));
  }
}

// ============================================================================
// RETE: fetch con timeout, spaziatura per endpoint, backoff su HTTP 429 e retry
// ============================================================================
// - Ogni endpoint ha uno stato (cooldown, errori consecutivi, contatori) e una cadenza minima.
// - HTTP 429: cooldown con Retry-After (se presente) oppure backoff esponenziale 30s, 60s, 120s... max 5m.
// - Errori di rete, timeout e HTTP 5xx/401/403: dopo 4 errori consecutivi cooldown 2s, 4s, 8s... max 60s.
// - 404 e altri 4xx NON fermano l endpoint (sono errori della singola richiesta, es. token non indicizzato).
// - Retry opzionale (opts.retries) solo per errori transitori, con jitter.
const cooldowns = {};
const errorLogAt = {};
const netStats = {};
const ENDPOINT_GAP_MS = {
  'jupiter': 2000,
  'ds-profiles': 1200,
  'ds-boosts': 1200,
  'ds-tokens': 350,
  'rugcheck': 700,
  'gecko': 2200
};

function netState(key) {
  if (!netStats[key]) {
    netStats[key] = { until: 0, fails: 0, rlStreak: 0, nextSlot: 0, calls: 0, ok: 0, err: 0, rl: 0, lastOkAt: 0 };
  }
  return netStats[key];
}

function endpointKey(url) {
  if (url.indexOf(JUPITER_PRICE_URL) === 0 || url.indexOf('jup.ag') >= 0) return 'jupiter';
  if (url.indexOf('token-boosts') >= 0) return 'ds-boosts';
  if (url.indexOf('token-profiles') >= 0) return 'ds-profiles';
  if (url.indexOf('/latest/dex/tokens/') >= 0 || url.indexOf('/tokens/v1/') >= 0) return 'ds-tokens';
  if (url.indexOf('rugcheck.xyz') >= 0) return 'rugcheck';
  if (url.indexOf('api.telegram.org') >= 0) return 'telegram';
  if (url.indexOf('geckoterminal.com') >= 0) return 'gecko';
  return 'other';
}

function setCooldown(key, ms) {
  const until = Date.now() + ms;
  netState(key).until = until;
  cooldowns[key] = until;
}

function makeNetError(message, props) {
  const e = new Error(message);
  if (props) Object.assign(e, props);
  return e;
}

function isRateLimited(err) {
  return !!err && (err.code === 'COOLDOWN' || err.status === 429);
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

function noteRateLimit(key, waitMs) {
  const now = Date.now();
  if (now - (errorLogAt['rl-' + key] || 0) < 60000) return;
  errorLogAt['rl-' + key] = now;
  addLog('SYSTEM HTTP 429 su ' + key + ': backoff ' + Math.round(waitMs / 1000) + 's, il bot continua');
}

// Header Retry-After in secondi oppure come data HTTP (max 5 minuti)
function retryAfterMs(res) {
  let h = null;
  try {
    h = res.headers && res.headers.get ? res.headers.get('retry-after') : null;
  } catch (e) {
    h = null;
  }
  if (!h) return 0;
  const secs = parseFloat(h);
  if (Number.isFinite(secs)) return clamp(secs * 1000, 0, RATE_LIMIT_MAX_COOLDOWN_MS);
  const when = Date.parse(h);
  return Number.isFinite(when) ? clamp(when - Date.now(), 0, RATE_LIMIT_MAX_COOLDOWN_MS) : 0;
}

function backoff429(streak) {
  const ms = Math.min(RATE_LIMIT_MAX_COOLDOWN_MS, RATE_LIMIT_COOLDOWN_MS * Math.pow(2, Math.max(0, streak - 1)));
  return Math.round(ms * (0.85 + Math.random() * 0.3));
}

// Spaziatura tra chiamate allo stesso endpoint (le chiamate concorrenti si mettono in coda)
async function waitSlot(key, st) {
  const gap = ENDPOINT_GAP_MS[key] || 0;
  if (gap <= 0) return;
  const now = Date.now();
  const slot = Math.max(now, st.nextSlot || 0);
  if (slot - now > MAX_QUEUE_WAIT_MS) {
    throw makeNetError('coda ' + key + ' piena', { code: 'COOLDOWN', endpoint: key });
  }
  st.nextSlot = slot + gap;
  if (slot > now) await sleep(slot - now);
}

function cooldownError(key, until) {
  return makeNetError('cooldown ' + key + ' ancora ' + Math.ceil((until - Date.now()) / 1000) + 's', { code: 'COOLDOWN', endpoint: key });
}

async function fetchJson(url, timeoutMs, extraHeaders, opts) {
  const key = endpointKey(url);
  const st = netState(key);
  const o = opts || {};
  const maxRetries = Math.max(0, Math.floor(num(o.retries)));
  for (let attempt = 0; ; attempt++) {
    if ((st.until || 0) > Date.now()) throw cooldownError(key, st.until);
    await waitSlot(key, st);
    if ((st.until || 0) > Date.now()) throw cooldownError(key, st.until);
    st.calls++;
    const controller = new AbortController();
    const timer = setTimeout(function () { controller.abort(); }, timeoutMs || 8000);
    try {
      const headers = Object.assign({ 'Accept': 'application/json', 'User-Agent': 'GeminiBot/' + VERSION }, extraHeaders || {});
      const res = await fetch(url, { signal: controller.signal, headers: headers });
      if (res.status === 429) {
        st.rl++;
        st.rlStreak++;
        const wait = retryAfterMs(res) || backoff429(st.rlStreak);
        setCooldown(key, wait);
        noteRateLimit(key, wait);
        throw makeNetError('HTTP 429 ' + key, { status: 429, endpoint: key });
      }
      if (!res.ok) throw makeNetError('HTTP ' + res.status + ' ' + key, { status: res.status, endpoint: key });
      const data = await res.json();
      st.ok++;
      st.fails = 0;
      st.rlStreak = 0;
      st.lastOkAt = Date.now();
      return data;
    } catch (err) {
      if (err && (err.code === 'COOLDOWN' || err.status === 429)) throw err;
      st.err++;
      const status = err && err.status !== undefined ? err.status : undefined;
      const endpointFault = status === undefined || status >= 500 || status === 401 || status === 403;
      if (endpointFault) st.fails++;
      const retryable = status === undefined || status >= 500;
      if (retryable && attempt < maxRetries) {
        await sleep(Math.round(250 * Math.pow(2, attempt) * (0.7 + Math.random() * 0.6)));
        continue;
      }
      if (endpointFault && st.fails >= 4) setCooldown(key, Math.min(60000, 2000 * Math.pow(2, st.fails - 4)));
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
}

// ============================================================================
// SORGENTI DI MERCATO: DexScreener, Jupiter, GeckoTerminal
// ============================================================================
function pairLiq(p) {
  return num(p && p.liquidity && p.liquidity.usd);
}

// Mappa mint -> miglior coppia Solana (maggiore liquidita) da DexScreener.
// Endpoint principale /latest/dex/tokens, fallback automatico su /tokens/v1/solana.
async function dsTokens(mints) {
  const best = new Map();
  for (let i = 0; i < mints.length; i += 30) {
    const chunk = mints.slice(i, i + 30);
    const urls = [
      'https://api.dexscreener.com/latest/dex/tokens/' + chunk.join(','),
      'https://api.dexscreener.com/tokens/v1/solana/' + chunk.join(',')
    ];
    let pairs = null;
    let lastErr = null;
    for (let u = 0; u < urls.length && pairs === null; u++) {
      try {
        const data = await fetchJson(urls[u], 9000, null, { retries: u === 0 ? 1 : 0 });
        if (Array.isArray(data)) pairs = data;
        else if (data && Array.isArray(data.pairs)) pairs = data.pairs;
        else pairs = [];
      } catch (err) {
        lastErr = err;
        if (isRateLimited(err)) break;
      }
    }
    if (pairs === null) throw lastErr || new Error('DexScreener non raggiungibile');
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
  if (mints.length === 0) return out;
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

// Prezzo SOL/USD: serve a convertire le fee di rete (SOL) in USD. Ultimo valore noto, poi fallback.
let solPriceUsd = 0;
let solPriceAt = 0;

function setSolPrice(p) {
  const v = num(p);
  if (v > 5 && v < 5000) {
    solPriceUsd = v;
    solPriceAt = Date.now();
  }
}

function getSolUsd() {
  return solPriceUsd > 0 ? solPriceUsd : SOL_PRICE_FALLBACK_USD;
}

async function refreshSolPriceIfStale() {
  if (Date.now() - solPriceAt < SOL_PRICE_MAX_AGE_MS) return;
  try {
    const m = await dsTokens([SOL_MINT]);
    const p = m.get(SOL_MINT);
    if (p) setSolPrice(parseFloat(p.priceUsd));
  } catch (err) {
    noteSourceError('dexscreener', err);
  }
}

// Statistiche wallet unici (5m) da GeckoTerminal per un gruppo di pool: Map pool -> {buyers, sellers, ...}
async function gtPoolStats(poolAddrs) {
  const out = new Map();
  if (poolAddrs.length === 0) return out;
  const data = await fetchJson('https://api.geckoterminal.com/api/v2/networks/solana/pools/multi/' + poolAddrs.join(','), 8000,
    { 'Accept': 'application/json;version=20230302' });
  const list = data && Array.isArray(data.data) ? data.data : [];
  for (let i = 0; i < list.length; i++) {
    const attrs = list[i] && list[i].attributes ? list[i].attributes : {};
    const tx = attrs.transactions && attrs.transactions.m5 ? attrs.transactions.m5 : null;
    if (!attrs.address || !tx) continue;
    out.set(String(attrs.address), {
      buyers: num(tx.buyers),
      sellers: num(tx.sellers),
      buys: num(tx.buys),
      sells: num(tx.sells),
      src: 'gt-multi'
    });
  }
  return out;
}

let lastLiqCheckAt = 0;
let lastDsFallbackAt = 0;
let lastDsForceAt = 0;

// Dati del monitor: Jupiter come fonte primaria dei prezzi; DexScreener solo per i token che
// Jupiter non quota e, a bassa frequenza, per la liquidita. In ALERT MODE (forceLiq) la liquidita
// si rilegge a ogni tick (con distanza minima DS_FORCE_MIN_GAP_MS). Ritorna Map mint -> {price, source, liq}
async function fetchMonitorData(mints, forceLiq) {
  const now = Date.now();
  const result = new Map();
  let jup = new Map();
  const ids = mints.slice();
  if (now - solPriceAt >= SOL_PRICE_MAX_AGE_MS && ids.indexOf(SOL_MINT) < 0) ids.push(SOL_MINT);
  try {
    jup = await jupiterPrices(ids);
  } catch (err) {
    noteSourceError('jupiter', err);
  }
  if (jup.has(SOL_MINT)) setSolPrice(jup.get(SOL_MINT));
  jup.forEach(function (price, mint) {
    if (mint !== SOL_MINT) result.set(mint, { price: price, source: 'jupiter', liq: null });
  });

  const missing = mints.filter(function (m) { return !jup.has(m); });
  const liqDue = now - lastLiqCheckAt >= LIQ_CHECK_INTERVAL_MS || (!!forceLiq && now - lastDsForceAt >= DS_FORCE_MIN_GAP_MS);
  const fallbackDue = missing.length > 0 && now - lastDsFallbackAt >= DS_FALLBACK_MIN_GAP_MS;
  if (fallbackDue || liqDue) {
    if (fallbackDue) lastDsFallbackAt = now;
    if (forceLiq) lastDsForceAt = now;
    try {
      const ds = await dsTokens(mints);
      lastLiqCheckAt = now;
      for (let i = 0; i < mints.length; i++) {
        const p = ds.get(mints[i]);
        if (!p) continue;
        const price = parseFloat(p.priceUsd);
        // liquidita assente nel dato = sconosciuta (null): un valore 0 reale indica invece pool svuotata
        const liqKnown = !!p.liquidity && p.liquidity.usd !== undefined && p.liquidity.usd !== null;
        const liq = liqKnown ? pairLiq(p) : null;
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
// TELEMETRIA: funnel degli scarti, scarti recenti, metriche da quant
// ============================================================================
const CODE_INFO = {
  PRICE: 'prezzo mancante o non valido',
  QUOTE: 'quote token non ammesso',
  LIQ: 'liquidita sotto la soglia di sicurezza',
  AGE: 'eta pool fuori range',
  VOL: 'volume o turnover 5m troppo bassi',
  TX: 'poche transazioni in 5m',
  HONEY: 'sospetto honeypot (quasi nessuna vendita)',
  WASH: 'anti-wash (size media, turnover, wallet unici)',
  FDV: 'FDV assente o FDV/liquidita troppo alto',
  FOMO: 'gia salito troppo nell ultima ora',
  BUY: 'buy ratio sotto il minimo',
  MOM: 'momentum 5m fuori range',
  VEL: 'volume in calo rispetto alla base',
  SCORE: 'punteggio sotto MIN_ENTRY_SCORE',
  RUG: 'bloccato da RugCheck',
  GAS: 'saldo SOL gas insufficiente',
  SIZE: 'cassa o size insufficiente',
  EXEC: 'esecuzione rifiutata o fallita'
};

function pushReject(ticker, mint, code, reason) {
  state.recentRejects.unshift({ t: Date.now(), ticker: ticker, mint: mint, code: code, reason: String(reason).slice(0, 160) });
  if (state.recentRejects.length > REJECTS_MAX) state.recentRejects.length = REJECTS_MAX;
}

function computeAnalytics() {
  const s = state.stats;
  const eq = calcTotalEquity();
  const closed = num(s.closed);
  const gp = num(s.grossProfit);
  const gl = num(s.grossLoss);
  const winRate = closed > 0 ? num(s.wins) / closed * 100 : 0;
  const profitFactor = gl > 0 ? gp / gl : null;
  let pfText = 'n/d';
  if (closed > 0) pfText = gl > 0 ? (gp / gl).toFixed(2) : (gp > 0 ? 'inf (nessuna perdita)' : 'n/d');
  const expectancyUsd = closed > 0 ? num(s.realizedPnl) / closed : 0;
  const expectancyPct = closed > 0 ? num(s.sumPct) / closed : 0;
  const avgWin = num(s.wins) > 0 ? gp / s.wins : 0;
  const avgLoss = num(s.losses) > 0 ? gl / s.losses : 0;
  const payoff = avgLoss > 0 ? avgWin / avgLoss : 0;
  const dayBase = num(state.dayStartEquity);
  const dayDdPct = dayBase > 0 ? (eq - dayBase) / dayBase * 100 : 0;
  const dayLimitUsd = dayBase * (1 - DAILY_DD_PCT / 100);
  const dayResidualUsd = Math.max(0, eq - dayLimitUsd);
  const dayResidualPct = dayBase > 0 ? dayResidualUsd / dayBase * 100 : 0;
  const floorUsd = num(state.startEquity) * HARD_FLOOR_PCT / 100;
  const ddFromPeakPct = state.peakEquity > 0 ? Math.min(0, (eq - state.peakEquity) / state.peakEquity * 100) : 0;
  return {
    closed: closed,
    winRate: round(winRate, 1),
    profitFactor: profitFactor === null ? null : round(profitFactor, 3),
    profitFactorText: pfText,
    expectancyUsd: round(expectancyUsd, 4),
    expectancyPct: round(expectancyPct, 2),
    avgWin: round(avgWin, 4),
    avgLoss: round(avgLoss, 4),
    payoff: round(payoff, 3),
    grossProfit: round(gp, 4),
    grossLoss: round(gl, 4),
    maxConsecutiveLosses: num(s.maxConsecutiveLosses),
    dayDdPct: round(dayDdPct, 2),
    dayLimitPct: -DAILY_DD_PCT,
    dayLimitUsd: round(dayLimitUsd, 4),
    dayResidualUsd: round(dayResidualUsd, 4),
    dayResidualPct: round(dayResidualPct, 2),
    floorUsd: round(floorUsd, 4),
    floorMarginUsd: round(eq - floorUsd, 4),
    ddFromPeakPct: round(ddFromPeakPct, 2)
  };
}

function buildFunnelText() {
  const f = state.funnel;
  const lines = [];
  lines.push('FUNNEL SCANNER (da ' + new Date(f.since).toISOString().slice(0, 16).replace('T', ' ') + ' UTC)');
  lines.push('Valutati ' + f.evaluated + ' | senza coppia ' + f.noPair + ' | gate ok ' + f.passedGates +
    ' | score ok ' + f.passedScore + ' | ingressi ' + f.entries);
  lines.push('Scarto principale (primo gate fallito):');
  const top = topEntries(f.reasons, 8);
  if (top.length === 0) lines.push(' nessuno scarto registrato');
  for (let i = 0; i < top.length; i++) {
    lines.push(' ' + top[i][0] + ' ' + top[i][1] + ' - ' + (CODE_INFO[top[i][0]] || ''));
  }
  lines.push('Gate falliti anche in concorso: ' + joinTop(f.also, 8));
  lines.push('RugCheck: controlli ' + f.rugChecked + ' | pass ' + f.rugPass + ' | blocchi ' + f.rugBlock +
    ' | pending ' + f.rugPending + ' | errori ' + f.rugError);
  lines.push('Motivi fatali RugCheck: ' + joinTop(f.rugReasons, 6));
  lines.push('Warning RugCheck: ' + joinTop(f.rugWarns, 6));
  const srcKeys = Object.keys(f.sources);
  if (srcKeys.length > 0) {
    lines.push('Sorgenti discovery:');
    for (let k = 0; k < srcKeys.length; k++) {
      const s = f.sources[srcKeys[k]];
      lines.push(' ' + srcKeys[k] + ' ok ' + num(s.ok) + ' err ' + num(s.err) + ' 429 ' + num(s.rl) + ' ultimo ' + num(s.last) + ' nuovi ' + num(s.fresh));
    }
  }
  const l = f.last;
  if (l && l.at > 0) {
    lines.push('Ultimo ciclo: pool ' + l.found + ', da valutare ' + l.fresh + ', valutati ' + l.evaluated +
      ', candidati ' + l.candidates + ', miglior score ' + num(l.bestScore).toFixed(0));
    if (l.near && l.near.length > 0) {
      lines.push('Quasi-ingressi:');
      for (let n = 0; n < l.near.length && n < 5; n++) {
        lines.push(' ' + l.near[n]);
      }
    }
  }
  return lines.join(NL);
}

function buildStatusText() {
  const eq = calcTotalEquity();
  const pnl = eq - state.startEquity;
  const pnlPct = state.startEquity > 0 ? pnl / state.startEquity * 100 : 0;
  const a = computeAnalytics();
  const f = state.funnel;
  const g = state.gas;
  const lines = [];
  lines.push('STATO GEMINI BOT v' + VERSION + ' (' + INSTANCE_ID + ') [' + EXECUTION_MODE.toUpperCase() + ']');
  lines.push('Stato: ' + state.status + (state.pauseReason ? ' (' + state.pauseReason + ')' : ''));
  lines.push('Equity: ' + usd(eq) + ' (' + susd(pnl) + ' / ' + pnlPct.toFixed(1) + '%)');
  lines.push('Cassa: ' + usd(state.availableCash) + ' | Picco: ' + usd(state.peakEquity) + ' | DD da picco: ' + a.ddFromPeakPct.toFixed(1) + '%');
  lines.push('DD giornaliero: ' + spct(a.dayDdPct) + ' (limite -' + DAILY_DD_PCT + '%)');
  lines.push('DD residuo prima del blocco: ' + usd(a.dayResidualUsd) + ' (' + a.dayResidualPct.toFixed(1) + '% della base ' + usd(state.dayStartEquity) + ')');
  lines.push('Hard floor ' + usd(a.floorUsd) + ' (margine ' + usd(a.floorMarginUsd) + ')');
  lines.push('Posizioni: ' + state.openPositions.length + '/' + MAX_POSITIONS + ' | Gas SOL: ' + num(g.sol).toFixed(4) +
    ' (libero ' + gasFreeSol().toFixed(4) + ')');
  lines.push('Fee: ' + usd(state.feesPaid) + ' | Slippage: ' + usd(state.slippagePaid));
  lines.push('--- Performance (' + a.closed + ' trade chiusi) ---');
  lines.push('Win Rate: ' + a.winRate.toFixed(1) + '% (' + state.stats.wins + 'W / ' + state.stats.losses + 'L)');
  lines.push('Profit Factor: ' + a.profitFactorText);
  lines.push('Expectancy: ' + susd(a.expectancyUsd) + ' per trade (' + spct(a.expectancyPct) + ' sulla size)');
  lines.push('Avg win ' + susd(a.avgWin) + ' | Avg loss -' + usd(a.avgLoss) + ' | Payoff ' + a.payoff.toFixed(2));
  lines.push('PnL realizzato: ' + susd(state.stats.realizedPnl) + ' | Perdite di fila: ' + state.stats.consecutiveLosses + ' (max ' + a.maxConsecutiveLosses + ')');
  lines.push('--- Scanner ---');
  lines.push('Cicli ' + state.stats.cycles + ' | valutati ' + f.evaluated + ' | score ok ' + f.passedScore + ' | ingressi ' + f.entries);
  lines.push('Scarti principali: ' + joinTop(f.reasons, 5));
  lines.push('RugCheck: pass ' + f.rugPass + ' | blocchi ' + f.rugBlock + ' | pending ' + f.rugPending + ' | errori ' + f.rugError);
  lines.push('Dettaglio completo: /funnel');
  return lines.join(NL);
}

// ============================================================================
// TELEGRAM (NOTIFICHE E COMANDI) - coda con distanza minima tra i messaggi
// ============================================================================
const tgQueue = [];
let tgSending = false;

function sendTelegramMessage(text, targetChatId) {
  const chatId = targetChatId || TG_CHAT_ID;
  if (!TG_BOT_TOKEN || !chatId) return Promise.resolve();
  return new Promise(function (resolve) {
    if (tgQueue.length >= 40) tgQueue.shift().resolve();
    tgQueue.push({ text: String(text).slice(0, 4000), chatId: chatId, resolve: resolve, tries: 0 });
    drainTelegram();
  });
}

async function tgSendOne(item) {
  const controller = new AbortController();
  const timer = setTimeout(function () { controller.abort(); }, 15000);
  try {
    const res = await fetch('https://api.telegram.org/bot' + TG_BOT_TOKEN + '/sendMessage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: item.chatId, text: item.text }),
      signal: controller.signal
    });
    if (res.status === 429) {
      let wait = 5000;
      try {
        const j = await res.json();
        const ra = num(j && j.parameters && j.parameters.retry_after) * 1000;
        if (ra > 0) wait = clamp(ra, 1000, 30000);
      } catch (e) {
        wait = 5000;
      }
      return { retry: true, wait: wait };
    }
    return { retry: false, wait: 0 };
  } catch (err) {
    console.error('[TELEGRAM] Errore invio messaggio:', err.message);
    return { retry: false, wait: 0 };
  } finally {
    clearTimeout(timer);
  }
}

async function drainTelegram() {
  if (tgSending) return;
  tgSending = true;
  try {
    while (tgQueue.length > 0) {
      const item = tgQueue.shift();
      let r = await tgSendOne(item);
      if (r.retry && item.tries < 1) {
        item.tries++;
        await sleep(r.wait);
        r = await tgSendOne(item);
      }
      item.resolve();
      if (tgQueue.length > 0) await sleep(1100);
    }
  } finally {
    tgSending = false;
  }
}

// Scarta gli aggiornamenti arretrati all avvio: niente comandi vecchi rieseguiti (es. /reset)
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

      const parts = msg.text.trim().split(' ');
      const cmd = parts[0].toLowerCase().split('@')[0];

      if (cmd === '/start' || cmd === '/help') {
        await sendTelegramMessage(
          'GEMINI BOT v' + VERSION + ' (' + INSTANCE_ID + ') [PAPER]' + NL +
          'Comandi disponibili:' + NL +
          '/status - Equity, performance (Win Rate, Profit Factor, Expectancy), drawdown' + NL +
          '/funnel - Funnel scanner: quanti token scartati per ogni filtro' + NL +
          '/posizioni - Dettaglio posizioni aperte' + NL +
          '/gas [sol] - Saldo SOL gas (con numero: ricarica paper)' + NL +
          '/pausa - Sospende nuovi ingressi' + NL +
          '/riprendi - Riattiva lo scanner' + NL +
          '/reset - Azzera la sessione a ' + usd(START_EQUITY),
          senderId
        );
      } else if (cmd === '/status') {
        await sendTelegramMessage(buildStatusText(), senderId);
      } else if (cmd === '/funnel' || cmd === '/scarti') {
        await sendTelegramMessage(buildFunnelText(), senderId);
      } else if (cmd === '/gas') {
        const add = parts.length > 1 ? parseFloat(parts[1]) : 0;
        if (add > 0 && add <= 5) gasTopup(add, 'manuale da Telegram');
        await sendTelegramMessage(
          'GAS (wallet SOL separato dal capitale)' + NL +
          'Saldo: ' + num(state.gas.sol).toFixed(5) + ' SOL | Libero: ' + gasFreeSol().toFixed(5) + ' SOL' + NL +
          'Riserva uscite: ' + num(state.gas.reservedSol).toFixed(5) + ' | Rent ATA: ' + num(state.gas.rentLockedSol).toFixed(5) + NL +
          'Speso in fee: ' + num(state.gas.spentSol).toFixed(5) + ' SOL (di cui tip Jito ' + num(state.gas.tipsSol).toFixed(5) + ')' + NL +
          'Ricariche: ' + state.gas.topups + ' (' + num(state.gas.topupSol).toFixed(4) + ' SOL) | SOL/USD: ' + getSolUsd().toFixed(2),
          senderId
        );
      } else if (cmd === '/posizioni') {
        if (state.openPositions.length === 0) {
          await sendTelegramMessage('Nessuna posizione aperta al momento.', senderId);
        } else {
          const lines = state.openPositions.map(function (p) {
            return '- ' + p.ticker + ' (' + num(p.mult).toFixed(2) + 'x, picco ' + num(p.peakMult).toFixed(2) + 'x): ' +
              susd(p.pnlUsd) + ' (' + num(p.pnlPct).toFixed(1) + '%), residuo ' + num(p.remainingPct).toFixed(1) + '%';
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
  rescanGap.clear();
  posRt.clear();
  addLog('SYSTEM Sessione resettata da ' + source);
  saveState();
}

// ============================================================================
// AGENTE 1: SCANNER (discovery multi-fonte, HARD GATES di sicurezza + SCORE ponderato)
// ============================================================================
const lastReasons = new Map();
const rescanGap = new Map();
const discoveryPool = new Map();
const discoverySrc = {};
let discoveryNote = '';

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
  rescanGap.forEach(function (v, k) {
    if (!Object.prototype.hasOwnProperty.call(state.seenMints, k)) rescanGap.delete(k);
  });
  rugCache.forEach(function (v, k) {
    if (v.until < cdNow - 60 * 60 * 1000) rugCache.delete(k);
  });
  // pool di discovery: scadenza e dimensione massima
  discoveryPool.forEach(function (e, k) {
    if (cdNow - e.lastSeen > DISCOVERY_POOL_TTL_MS) discoveryPool.delete(k);
  });
  if (discoveryPool.size > DISCOVERY_POOL_MAX) {
    const arr = Array.from(discoveryPool.values());
    arr.sort(function (a, b) { return a.lastSeen - b.lastSeen; });
    for (let d = 0; d < arr.length - DISCOVERY_POOL_MAX; d++) discoveryPool.delete(arr[d].mint);
  }
}

// ---------------------------------------------------------------------------
// DISCOVERY: piu fonti gratuite, ognuna con la sua cadenza, pool unico deduplicato per mint
// ---------------------------------------------------------------------------
// Ogni sorgente viene interrogata solo quando e dovuta (every) e quando non e in cooldown 429.
// I mint si accumulano in discoveryPool (TTL 20 minuti): un token visto da piu sorgenti ha priorita.
const DISCOVERY_SOURCES = [
  { key: 'ds-profiles', url: 'https://api.dexscreener.com/token-profiles/latest/v1', every: 25000, kind: 'ds' },
  { key: 'ds-boosts', url: 'https://api.dexscreener.com/token-boosts/latest/v1', every: 30000, kind: 'ds' },
  { key: 'ds-boosts-top', url: 'https://api.dexscreener.com/token-boosts/top/v1', every: 120000, kind: 'ds' },
  { key: 'gt-new', url: 'https://api.geckoterminal.com/api/v2/networks/solana/new_pools?page=1', every: 45000, kind: 'gt' },
  { key: 'gt-trending', url: 'https://api.geckoterminal.com/api/v2/networks/solana/trending_pools?page=1', every: 60000, kind: 'gt' }
];

// Lista DexScreener (profiles/boosts): elementi {chainId, tokenAddress}
function parseDsList(list) {
  const out = [];
  if (!Array.isArray(list)) return out;
  for (let i = 0; i < list.length; i++) {
    const it = list[i];
    if (it && it.chainId === 'solana' && isMint(it.tokenAddress)) out.push({ mint: it.tokenAddress, hint: null });
  }
  return out;
}

// Lista pool GeckoTerminal: mint dal base_token e wallet unici 5m (buyers/sellers) come suggerimento anti-wash
function parseGtPools(data) {
  const out = [];
  const list = data && Array.isArray(data.data) ? data.data : [];
  for (let i = 0; i < list.length; i++) {
    const it = list[i] || {};
    const rel = it.relationships;
    const id = rel && rel.base_token && rel.base_token.data ? String(rel.base_token.data.id || '') : '';
    const addr = id.indexOf('_') >= 0 ? id.slice(id.indexOf('_') + 1) : id;
    if (!isMint(addr)) continue;
    const attrs = it.attributes || {};
    const tx = attrs.transactions && attrs.transactions.m5 ? attrs.transactions.m5 : null;
    let hint = null;
    if (tx && (num(tx.buyers) > 0 || num(tx.sellers) > 0)) {
      hint = { buyers: num(tx.buyers), sellers: num(tx.sellers), buys: num(tx.buys), sells: num(tx.sells), src: 'gt-list', at: Date.now() };
    }
    out.push({ mint: addr, hint: hint });
  }
  return out;
}

function funnelSource(key) {
  const s = state.funnel.sources;
  if (!s[key]) s[key] = { calls: 0, ok: 0, err: 0, rl: 0, last: 0, fresh: 0 };
  return s[key];
}

// Ritorna { mints: [mint ordinati per priorita], note }. Non lancia errori: le sorgenti in errore sono
// contate in telemetria e il pool gia raccolto resta utilizzabile.
async function discoverMints() {
  discoveryNote = '';
  const now = Date.now();
  const due = DISCOVERY_SOURCES.filter(function (s) {
    if (!discoverySrc[s.key]) discoverySrc[s.key] = { lastTry: 0 };
    return now - discoverySrc[s.key].lastTry >= s.every;
  });
  let limited = 0;
  let okCount = 0;
  let newTotal = 0;
  if (due.length > 0) {
    const results = await Promise.allSettled(due.map(function (s) {
      discoverySrc[s.key].lastTry = now;
      const headers = s.kind === 'gt' ? { 'Accept': 'application/json;version=20230302' } : null;
      return fetchJson(s.url, 8000, headers);
    }));
    for (let i = 0; i < results.length; i++) {
      const src = due[i];
      const fs0 = funnelSource(src.key);
      fs0.calls++;
      if (results[i].status !== 'fulfilled') {
        const err = results[i].reason;
        if (isRateLimited(err)) {
          limited++;
          fs0.rl++;
        } else {
          fs0.err++;
        }
        noteSourceError(src.key, err);
        continue;
      }
      okCount++;
      fs0.ok++;
      const items = src.kind === 'gt' ? parseGtPools(results[i].value) : parseDsList(results[i].value);
      fs0.last = items.length;
      let fresh = 0;
      for (let k = 0; k < items.length; k++) {
        const it = items[k];
        let e = discoveryPool.get(it.mint);
        if (!e) {
          e = { mint: it.mint, sources: {}, firstSeen: now, lastSeen: now, hint: null };
          discoveryPool.set(it.mint, e);
          if (!Object.prototype.hasOwnProperty.call(state.seenMints, it.mint)) fresh++;
        }
        e.sources[src.key] = 1;
        e.lastSeen = now;
        if (it.hint) e.hint = it.hint;
      }
      fs0.fresh = fresh;
      newTotal += fresh;
    }
    state.funnel.discovered += newTotal;
  }

  if (discoveryPool.size === 0 && due.length > 0 && okCount === 0) {
    if (limited === due.length) {
      discoveryNote = 'In cooldown rate-limit (attesa 30s)...';
    } else {
      discoveryNote = 'Sorgenti discovery non raggiungibili';
    }
  }

  const arr = Array.from(discoveryPool.values());
  arr.sort(function (a, b) {
    const aNew = Object.prototype.hasOwnProperty.call(state.seenMints, a.mint) ? 1 : 0;
    const bNew = Object.prototype.hasOwnProperty.call(state.seenMints, b.mint) ? 1 : 0;
    if (aNew !== bNew) return aNew - bNew;
    const sa = Object.keys(a.sources).length;
    const sb = Object.keys(b.sources).length;
    if (sa !== sb) return sb - sa;
    return b.lastSeen - a.lastSeen;
  });
  return { mints: arr.map(function (e) { return e.mint; }), note: discoveryNote };
}

// ---------------------------------------------------------------------------
// METRICHE, HARD GATES E PUNTEGGIO
// ---------------------------------------------------------------------------
function pairMetrics(p, now) {
  const tx = (p.txns && p.txns.m5) ? p.txns.m5 : {};
  const buys = num(tx.buys);
  const sells = num(tx.sells);
  const totalTx = buys + sells;
  const liqUsd = pairLiq(p);
  const vol5m = num(p.volume && p.volume.m5);
  const vol1h = num(p.volume && p.volume.h1);
  const created = num(p.pairCreatedAt);
  const ageMin = created > 0 ? (now - created) / 60000 : -1;
  const fdv = num(p.fdv) || num(p.marketCap);

  // ACCELERAZIONE: volume 5m contro la media 5m dei blocchi PRECEDENTI (esclude il 5m corrente) su una
  // finestra effettiva = min(1h, eta pool). Per pool sotto i 10 minuti non e misurabile (null = neutra).
  let accel = null;
  if (ageMin >= 10 && vol1h >= vol5m) {
    const windows = Math.min(12, ageMin / 5);
    const baseline = Math.max(0, vol1h - vol5m) / Math.max(1, windows - 1);
    accel = baseline > 0 ? Math.min(10, vol5m / baseline) : (vol5m > 0 ? 10 : 0);
  }
  return {
    priceUsd: parseFloat(p.priceUsd || '0'),
    liqUsd: liqUsd,
    vol5m: vol5m,
    vol1h: vol1h,
    buys: buys,
    sells: sells,
    totalTx: totalTx,
    buyRatio: totalTx > 0 ? buys / totalTx * 100 : 0,
    sellPct: totalTx > 0 ? sells / totalTx * 100 : 0,
    ch5: num(p.priceChange && p.priceChange.m5),
    ch1h: num(p.priceChange && p.priceChange.h1),
    ageMin: ageMin,
    fdv: fdv,
    fdvLiq: liqUsd > 0 && fdv > 0 ? fdv / liqUsd : 0,
    turnover: liqUsd > 0 ? vol5m / liqUsd : 0,
    avgTxUsd: totalTx > 0 ? vol5m / totalTx : 0,
    accel: accel
  };
}

function momShape(ch5) {
  if (ch5 <= MIN_M5_CHANGE_PCT) return 0;
  if (ch5 < 3) return ramp(ch5, MIN_M5_CHANGE_PCT, 3);
  if (ch5 <= 25) return 1;
  if (ch5 <= 60) return 1 - 0.7 * ramp(ch5, 25, 60);
  return 0.3 * (1 - ramp(ch5, 60, 120));
}

function turnShape(t) {
  if (t < 0.12) return ramp(t, MIN_TURNOVER_5M, 0.12);
  if (t <= 1.5) return 1;
  return 1 - ramp(t, 1.5, MAX_TURNOVER_5M);
}

function ageShape(a) {
  if (a < 10) return ramp(a, MIN_POOL_AGE_MIN, 10);
  if (a <= 120) return 1;
  return 1 - 0.8 * ramp(a, 120, MAX_POOL_AGE_MIN);
}

// Punteggio 0-100 (pesi: accelerazione 22, buy 20, momentum 14, profondita 12, turnover 10, FDV 8,
// flusso tx 8, eta 6) meno penalita (overheating 1h, wash, wallet unici bassi).
function scorePair(m, hint) {
  const parts = {};
  parts.acc = 22 * (m.accel === null ? 0.35 : ramp(m.accel, 1.0, 3.0));
  parts.buy = 20 * ramp(m.buyRatio, MIN_BUY_RATIO_HARD, 75);
  parts.mom = 14 * momShape(m.ch5);
  parts.liq = 12 * ramp(Math.log(Math.max(m.liqUsd, 1) / MIN_LIQ_USD) / Math.log(8), 0, 1);
  parts.turn = 10 * turnShape(m.turnover);
  parts.fdv = 8 * (1 - ramp(m.fdvLiq, 8, 40));
  parts.flow = 8 * ramp(Math.log(Math.max(m.totalTx, 1) / MIN_TX_5M) / Math.log(60 / MIN_TX_5M), 0, 1);
  parts.age = 6 * ageShape(m.ageMin);
  parts.heat = -Math.min(15, Math.max(0, m.ch1h - 120) / 10);
  parts.wash = -Math.min(10, Math.max(0, m.avgTxUsd / Math.max(m.liqUsd, 1) - 0.03) / 0.012);
  parts.makers = 0;
  if (hint && m.buys > 0) {
    const uniq = hint.buyers / Math.max(1, m.buys);
    if (uniq < 0.5) parts.makers = -Math.min(10, (0.5 - uniq) * 40);
  }
  let total = 0;
  const keys = Object.keys(parts);
  for (let i = 0; i < keys.length; i++) total += parts[keys[i]];
  total = clamp(total, 0, 100);
  const text = 'acc ' + parts.acc.toFixed(0) + ' buy ' + parts.buy.toFixed(0) + ' mom ' + parts.mom.toFixed(0) +
    ' liq ' + parts.liq.toFixed(0) + ' turn ' + parts.turn.toFixed(0) + ' fdv ' + parts.fdv.toFixed(0) +
    ' flow ' + parts.flow.toFixed(0) + ' eta ' + parts.age.toFixed(0) +
    ' pen ' + (parts.heat + parts.wash + parts.makers).toFixed(0);
  return { score: total, parts: parts, text: text };
}

// Valuta una coppia DexScreener. TUTTI i gate vengono verificati (non si ferma al primo) cosi la
// telemetria sa quali filtri sono davvero limitanti; il motivo primario e il primo gate fallito.
// Ritorna { ok, gatesPassed, code, reason, all, ticker, score, retryMs, cand }.
function evaluatePair(mint, p, now, hint) {
  const ticker = String((p.baseToken && p.baseToken.symbol) || 'UNKNOWN').slice(0, 20);
  const m = pairMetrics(p, now);
  const fails = [];
  let retryMs = RESCAN_AFTER_MS;

  function fail(code, reason, retry) {
    fails.push({ code: code, reason: reason });
    if (retry && retry > retryMs) retryMs = retry;
  }

  if (!(m.priceUsd > 0)) {
    return { ok: false, gatesPassed: false, code: 'PRICE', reason: 'prezzo USD mancante o non valido', all: ['PRICE'], ticker: ticker, score: 0, retryMs: 120000 };
  }

  // --- HARD GATES DI SICUREZZA (inderogabili) ---
  const quoteAddr = p.quoteToken && p.quoteToken.address ? String(p.quoteToken.address) : '';
  if (!QUOTE_OK[quoteAddr]) {
    fail('QUOTE', 'quote token non ammesso (' + String((p.quoteToken && p.quoteToken.symbol) || '?') + ')', 600000);
  }
  if (m.liqUsd < MIN_LIQ_USD) {
    fail('LIQ', 'liquidita ' + usd(m.liqUsd, 0) + ' < ' + usd(MIN_LIQ_USD, 0), 120000);
  }
  if (m.ageMin < 0) {
    fail('AGE', 'eta pool non disponibile', 300000);
  } else if (m.ageMin < MIN_POOL_AGE_MIN) {
    fail('AGE', 'pool troppo giovane (' + m.ageMin.toFixed(1) + 'm < ' + MIN_POOL_AGE_MIN + 'm)', 45000);
  } else if (m.ageMin > MAX_POOL_AGE_MIN) {
    fail('AGE', 'pool troppo vecchia (' + Math.round(m.ageMin) + 'm > ' + MAX_POOL_AGE_MIN + 'm)', 1800000);
  }
  if (m.vol5m < MIN_VOL5M_USD || m.turnover < MIN_TURNOVER_5M) {
    fail('VOL', 'volume 5m ' + usd(m.vol5m, 0) + ' = ' + (m.turnover * 100).toFixed(1) + '% della liquidita (servono >= ' +
      usd(MIN_VOL5M_USD, 0) + ' e >= ' + (MIN_TURNOVER_5M * 100).toFixed(0) + '%)');
  }
  if (m.totalTx < MIN_TX_5M) {
    fail('TX', 'solo ' + m.totalTx + ' transazioni in 5m (< ' + MIN_TX_5M + ')');
  }
  // HONEYPOT: molte transazioni ma quasi nessuna vendita (le vendite potrebbero essere bloccate)
  if (m.totalTx >= HONEY_MIN_TX && (m.sells === 0 || (m.totalTx >= HONEY_MIN_TX * 2 && m.sellPct < HONEY_MAX_SELL_PCT))) {
    fail('HONEY', 'sospetto honeypot: ' + m.buys + 'B/' + m.sells + 'S in 5m (vendite ' + m.sellPct.toFixed(1) + '%)', 600000);
  }
  // ANTI-WASH: size media per tx, turnover eccessivo, pochi wallet unici (se noti)
  if (m.totalTx > 0 && m.avgTxUsd > m.liqUsd * MAX_AVG_TX_LIQ_FRAC) {
    fail('WASH', 'size media tx ' + usd(m.avgTxUsd, 0) + ' > ' + Math.round(MAX_AVG_TX_LIQ_FRAC * 100) + '% della liquidita (' +
      usd(m.liqUsd * MAX_AVG_TX_LIQ_FRAC, 0) + ')', 300000);
  } else if (m.turnover > MAX_TURNOVER_5M) {
    fail('WASH', 'turnover 5m ' + m.turnover.toFixed(1) + 'x > ' + MAX_TURNOVER_5M + 'x (volume gonfiato)', 300000);
  }
  if (hint && m.buys > 0) {
    const uniq = hint.buyers / Math.max(1, m.buys);
    if (m.totalTx >= 20 && uniq < MIN_UNIQUE_BUYERS_RATIO) {
      fail('WASH', 'wallet unici ' + hint.buyers + ' su ' + m.buys + ' acquisti (' + (uniq * 100).toFixed(0) + '% < ' +
        (MIN_UNIQUE_BUYERS_RATIO * 100).toFixed(0) + '%)', 300000);
    } else if (hint.buyers < MIN_BUYERS_5M) {
      fail('WASH', 'solo ' + hint.buyers + ' compratori unici in 5m (< ' + MIN_BUYERS_5M + ')');
    }
  }
  // FDV: assente = scarto (fail-closed); sopra il tetto assoluto = pool troppo sottile per la supply
  if (!(m.fdv > 0)) {
    fail('FDV', 'FDV non disponibile (fail-closed)', 180000);
  } else if (m.fdvLiq > MAX_FDV_LIQ_HARD) {
    fail('FDV', 'FDV/liq ' + m.fdvLiq.toFixed(1) + ' > ' + MAX_FDV_LIQ_HARD + ' (FDV ' + usd(m.fdv, 0) + ')', 180000);
  }

  // --- GATES DI QUALITA MINIMA (soglie larghe: la selezione fine e nel punteggio) ---
  if (m.ch1h > MAX_H1_CHANGE_PCT) {
    fail('FOMO', 'gia +' + m.ch1h.toFixed(0) + '% in 1h (> ' + MAX_H1_CHANGE_PCT + '%)', 120000);
  }
  if (m.buyRatio < MIN_BUY_RATIO_HARD) {
    fail('BUY', 'buy ratio ' + m.buyRatio.toFixed(0) + '% < ' + MIN_BUY_RATIO_HARD + '% (' + m.buys + 'B/' + m.sells + 'S)');
  }
  if (m.ch5 <= MIN_M5_CHANGE_PCT) {
    fail('MOM', 'variazione 5m ' + m.ch5.toFixed(1) + '% <= +' + MIN_M5_CHANGE_PCT + '%');
  } else if (m.ch5 > MAX_M5_CHANGE_PCT) {
    fail('MOM', 'candela verticale +' + m.ch5.toFixed(0) + '% in 5m (> ' + MAX_M5_CHANGE_PCT + '%)');
  }
  if (m.accel !== null && m.accel < MIN_VOL_ACCEL_HARD) {
    fail('VEL', 'volume 5m in calo: ' + m.accel.toFixed(2) + 'x la base (< ' + MIN_VOL_ACCEL_HARD + 'x)');
  }

  if (fails.length > 0) {
    return {
      ok: false,
      gatesPassed: false,
      code: fails[0].code,
      reason: fails[0].reason + (fails.length > 1 ? ' (+' + (fails.length - 1) + ' gate)' : ''),
      all: fails.map(function (f) { return f.code; }),
      ticker: ticker,
      score: 0,
      retryMs: retryMs
    };
  }

  // --- PUNTEGGIO ---
  const sc = scorePair(m, hint);
  if (sc.score < MIN_ENTRY_SCORE) {
    return {
      ok: false,
      gatesPassed: true,
      code: 'SCORE',
      reason: 'punteggio ' + sc.score.toFixed(0) + ' < ' + MIN_ENTRY_SCORE + ' (' + sc.text + ')',
      all: ['SCORE'],
      ticker: ticker,
      score: sc.score,
      retryMs: RESCAN_AFTER_MS
    };
  }
  return {
    ok: true,
    gatesPassed: true,
    ticker: ticker,
    score: sc.score,
    cand: {
      mint: mint,
      ticker: ticker,
      dex: p.dexId || 'solana',
      pairAddress: p.pairAddress ? String(p.pairAddress) : '',
      priceUsd: m.priceUsd,
      liqUsd: m.liqUsd,
      vol5m: m.vol5m,
      volLiq: m.turnover,
      buyRatio: m.buyRatio,
      ch5: m.ch5,
      ch1h: m.ch1h,
      ageMin: m.ageMin,
      fdv: m.fdv,
      fdvLiq: m.fdvLiq,
      accel: m.accel,
      tx5m: m.totalTx,
      score: sc.score,
      scoreText: sc.text,
      makers: hint || null
    }
  };
}

// Registra l esito di una valutazione nel funnel e nei log (con tetto ai log per ciclo)
function recordEvaluation(mint, ev, scan, isRecheck) {
  const f = state.funnel;
  rescanGap.set(mint, ev.retryMs || RESCAN_AFTER_MS);
  if (ev.gatesPassed && !isRecheck) f.passedGates++;
  if (ev.ok) {
    lastReasons.delete(mint);
    return;
  }
  bump(f.reasons, ev.code);
  bump(scan.reasons, ev.code);
  for (let i = 0; i < ev.all.length; i++) bump(f.also, ev.all[i]);
  pushReject(ev.ticker, mint, ev.code, ev.reason);
  if (lastReasons.get(mint) !== ev.code) {
    lastReasons.set(mint, ev.code);
    state.stats.filtered++;
    // log solo per i quasi-ingressi: punteggio vicino alla soglia oppure un solo gate fallito
    const near = ev.code === 'SCORE' ? ev.score >= MIN_ENTRY_SCORE - 12 : ev.all.length === 1;
    if (near) {
      const line = ev.ticker + ' [' + ev.code + '] ' + ev.reason;
      scan.near.push(line);
      if (scan.nearLogged < NEAR_MISS_LOGS_PER_SCAN) {
        scan.nearLogged++;
        addLog('FILTERED ' + line);
      }
    }
  }
}

async function runScannerAgent() {
  state.stats.cycles++;
  cleanupSeenMints();
  const f = state.funnel;
  const cycle = state.stats.cycles;
  const scan = { at: Date.now(), found: 0, fresh: 0, evaluated: 0, noPair: 0, candidates: [], bestScore: 0, reasons: {}, near: [], nearLogged: 0, note: '' };
  state.agents.scanner = 'Ciclo #' + cycle + ' - Discovery multi-fonte...';
  try {
    const disc = await discoverMints();
    scan.found = disc.mints.length;
    if (disc.mints.length === 0) {
      scan.note = disc.note || 'nessun mint scoperto';
      state.agents.scanner = disc.note ? disc.note : 'Ciclo #' + cycle + ': nessun mint scoperto';
      return scan;
    }
    const now = Date.now();
    const fresh = [];
    for (let i = 0; i < disc.mints.length; i++) {
      const m = disc.mints[i];
      if (state.openPositions.some(function (p) { return p.mint === m; })) continue;
      if (now - num(state.seenMints[m]) < (rescanGap.get(m) || RESCAN_AFTER_MS)) continue;
      if (isMintBanned(m, now)) continue;
      fresh.push(m);
      if (fresh.length >= MAX_MINTS_PER_SCAN) break;
    }
    scan.fresh = fresh.length;
    if (fresh.length === 0) {
      state.agents.scanner = 'Ciclo #' + cycle + ': nessun token da rivalutare (' + disc.mints.length + ' nel pool)';
      return scan;
    }

    const best = await dsTokens(fresh);
    const pairs = new Map();
    const passed = [];
    for (let i = 0; i < fresh.length; i++) {
      const mint = fresh[i];
      if (!Object.prototype.hasOwnProperty.call(state.seenMints, mint)) state.stats.scanned++;
      state.seenMints[mint] = now;
      const p = best.get(mint);
      if (!p) {
        scan.noPair++;
        f.noPair++;
        rescanGap.set(mint, 300000);
        continue;
      }
      scan.evaluated++;
      f.evaluated++;
      const entry = discoveryPool.get(mint);
      const hint = entry ? entry.hint : null;
      const ev = evaluatePair(mint, p, now, hint);
      if (ev.gatesPassed && ev.score > scan.bestScore) scan.bestScore = ev.score;
      recordEvaluation(mint, ev, scan);
      if (ev.ok) {
        pairs.set(mint, p);
        passed.push(ev.cand);
      }
    }

    // Arricchimento wallet unici (GeckoTerminal) per i migliori candidati che non hanno il dato
    let candidates = passed;
    if (ENABLE_GT_MAKERS && passed.length > 0) {
      passed.sort(function (a, b) { return b.score - a.score; });
      const need = passed.filter(function (c) { return !c.makers && c.pairAddress; }).slice(0, 5);
      if (need.length > 0) {
        try {
          const stats = await gtPoolStats(need.map(function (c) { return c.pairAddress; }));
          candidates = [];
          for (let i = 0; i < passed.length; i++) {
            const c = passed[i];
            const st = stats.get(c.pairAddress);
            if (st && !c.makers) {
              const ev2 = evaluatePair(c.mint, pairs.get(c.mint), now, st);
              if (!ev2.ok) {
                recordEvaluation(c.mint, ev2, scan, true);
                continue;
              }
              candidates.push(ev2.cand);
            } else {
              candidates.push(c);
            }
          }
        } catch (err) {
          if (!isRateLimited(err)) noteSourceError('gecko', err);
          candidates = passed;
        }
      }
    }
    candidates.sort(function (a, b) { return b.score - a.score; });
    f.passedScore += candidates.length;
    scan.candidates = candidates;

    f.scans++;
    f.last = {
      at: scan.at,
      found: scan.found,
      fresh: scan.fresh,
      evaluated: scan.evaluated,
      noPair: scan.noPair,
      candidates: candidates.length,
      bestScore: round(scan.bestScore, 1),
      reasons: scan.reasons,
      near: scan.near.slice(0, 6)
    };
    state.agents.scanner = 'Ciclo #' + cycle + ': ' + candidates.length + ' candidati su ' + scan.evaluated + ' pool valutate' +
      ' (scarti: ' + joinTop(scan.reasons, 3) + ')';
    if (candidates.length > 0 || cycle % 6 === 0) {
      addLog('SCAN #' + cycle + ' pool ' + scan.found + ', valutati ' + scan.evaluated + ', candidati ' + candidates.length +
        ', miglior score ' + scan.bestScore.toFixed(0) + ', scarti: ' + joinTop(scan.reasons, 4));
    }
    return scan;
  } catch (err) {
    if (!isRateLimited(err)) noteSourceError('scanner', err);
    state.agents.scanner = isRateLimited(err) ? 'In cooldown rate-limit (attesa 30s)...' : 'Errore API: ' + err.message;
    return scan;
  }
}

// ============================================================================
// AGENTE 2: RUG CHECK INTELLIGENTE (fatali vs warning, PENDING, fail-closed sugli errori API)
// ============================================================================
// Il vecchio blocco secco (qualunque level danger oppure score > 800) scartava anche pool legittime
// con metadati non ancora indicizzati o LP lock di piattaforme recenti. Ora ogni rischio e classificato:
//  - FATALE: mint authority, freeze authority, rugged/creator rugger, copycat, honeypot e estensioni
//    Token-2022 pericolose (permanent delegate, transfer hook, non-transferable), transfer fee > 3%,
//    LP non bloccata ne bruciata, holder concentrati (top1 / top10 oltre soglia), mutable metadata ad
//    alto rischio (level danger oppure combinato con LP o holder sospetti).
//  - WARNING: tutto il resto. Ogni warning vale punti di rischio; i punti riducono la size
//    (>= 20 punti: x0.75, >= 40: x0.5) e superata RUG_MAX_POINTS bloccano.
//  - PENDING: LP al 0% su pool molto giovane o token non ancora indicizzato (HTTP 404): niente ingresso
//    ora, nessun ban, nuova verifica dopo 60 secondi.
//  - ERROR: timeout, HTTP 5xx, risposta non valida: FAIL-CLOSED (niente ingresso al buio).
const rugCache = new Map();
const rugUnknownSeen = {};

const RUG_FATAL_NAMES = [
  ['mint authority', 'MINT_AUTH'],
  ['freeze authority', 'FREEZE_AUTH'],
  ['copycat', 'COPYCAT'],
  ['honeypot', 'HONEYPOT'],
  ['permanent delegate', 'PERM_DELEGATE'],
  ['transfer hook', 'TRANSFER_HOOK'],
  ['non-transferable', 'NON_TRANSFERABLE'],
  ['non transferable', 'NON_TRANSFERABLE']
];

function riskLabel(name) {
  return String(name).trim().slice(0, 32).split(' ').join('_').toUpperCase();
}

// Classificazione pura di un report summary di RugCheck (testabile senza rete).
// ctx = { ageMin, dex }. Ritorna { verdict: PASS|BLOCK|PENDING, fatal[], warns[], points, ... }
function classifyRugReport(report, ctx) {
  const c = ctx || {};
  const out = { verdict: 'PASS', fatal: [], warns: [], points: 0, residualScore: 0, lockedPct: null, pendingWhy: '', sizeFactor: 1, unknown: [] };
  const risks = report && Array.isArray(report.risks) ? report.risks : [];
  const dex = String(c.dex || '').toLowerCase();
  const ageMin = num(c.ageMin);
  const young = c.ageMin !== undefined && ageMin >= 0 && ageMin < RUG_LP_GRACE_MIN;
  const lockedRaw = report ? parseFloat(report.lpLockedPct) : NaN;
  const lockedKnown = Number.isFinite(lockedRaw);
  let lpFlag = false;
  let lpLevel = '';
  let lpUnlockedPct = null;
  let mutableLevel = '';
  let holderRisk = false;
  let unknownDanger = 0;

  function fatal(code) {
    if (out.fatal.indexOf(code) < 0) out.fatal.push(code);
  }
  function warn(label, pts) {
    if (out.warns.indexOf(label) < 0) out.warns.push(label);
    out.points += pts;
  }

  for (let i = 0; i < risks.length; i++) {
    const r = risks[i] || {};
    const rawName = String(r.name || '');
    const name = rawName.toLowerCase();
    const level = String(r.level || '').toLowerCase();
    const rscore = num(r.score);
    const pct = parsePctText(r.value);
    if (name === '') continue;
    // voci informative o positive: nessun impatto
    if (level === 'info' || level === 'good' || level === 'ok' || level === 'none' || level === 'safe') continue;
    if (has(name, 'revoked') || has(name, 'renounced') || has(name, 'disabled')) continue;

    let matched = false;
    for (let k = 0; k < RUG_FATAL_NAMES.length; k++) {
      if (has(name, RUG_FATAL_NAMES[k][0])) {
        fatal(RUG_FATAL_NAMES[k][1]);
        matched = true;
        break;
      }
    }
    if (matched) continue;

    if (has(name, 'rug')) {
      fatal(has(name, 'creator') ? 'CREATOR_RUG' : 'RUGGED');
      continue;
    }
    if (has(name, 'transfer fee')) {
      if ((pct !== null && pct > 3) || (pct === null && level === 'danger')) fatal('TRANSFER_FEE');
      else warn('TRANSFER_FEE_LOW', 10);
      continue;
    }
    const lpName = has(name, 'lp unlocked') || has(name, 'lp not') || has(name, 'unlocked lp') ||
      (has(name, 'liquidity') && (has(name, 'unlocked') || has(name, 'not locked') || has(name, 'not burned')));
    if (lpName && !has(name, 'provider')) {
      lpFlag = true;
      lpLevel = level;
      if (pct !== null) lpUnlockedPct = pct;
      continue;
    }
    if (has(name, 'single holder') || has(name, 'largest holder') || has(name, 'one user')) {
      holderRisk = true;
      if ((pct !== null && pct >= RUG_MAX_TOP1_PCT) || (pct === null && level === 'danger')) fatal('TOP1_HOLDER');
      else warn('TOP1_HOLDER_WARN', 8);
      continue;
    }
    if (has(name, 'creator') && (has(name, 'balance') || has(name, 'holds') || has(name, 'owns') || has(name, 'supply'))) {
      holderRisk = true;
      if ((pct !== null && pct >= RUG_MAX_TOP1_PCT) || (pct === null && level === 'danger')) fatal('CREATOR_HOLDS');
      else warn('CREATOR_HOLDS_WARN', 8);
      continue;
    }
    if (has(name, 'insider')) {
      if (pct !== null && pct >= 40) fatal('INSIDERS');
      else warn('INSIDERS_WARN', 12);
      continue;
    }
    if (has(name, 'top 10') || has(name, 'top holders') || (has(name, 'holders') && has(name, 'ownership'))) {
      holderRisk = true;
      if ((pct !== null && pct >= RUG_MAX_TOP10_PCT) || (pct === null && level === 'danger')) fatal('TOP10_HOLDERS');
      else warn('TOP10_HOLDERS_WARN', 8);
      continue;
    }
    if (has(name, 'mutable')) {
      mutableLevel = level || 'warn';
      continue;
    }
    if (has(name, 'provider')) {
      warn('LP_PROVIDERS_FEW', 4);
      continue;
    }
    if (has(name, 'low liquidity')) {
      warn('LOW_LIQUIDITY', 12);
      continue;
    }
    if (has(name, 'metadata') || has(name, 'social') || has(name, 'website') || has(name, 'twitter') || has(name, 'image')) {
      warn('METADATA_MISSING', 3);
      continue;
    }
    // rischio non classificato: warn = 6 punti, danger = 25 punti (due danger sconosciuti bloccano)
    if (level === 'danger') {
      unknownDanger++;
      warn(riskLabel(rawName), 25);
      out.residualScore += rscore;
      out.unknown.push(rawName + ' (' + level + ')');
    } else if (level === 'warn') {
      warn(riskLabel(rawName), 6);
      out.residualScore += rscore;
      out.unknown.push(rawName + ' (' + level + ')');
    }
  }

  // --- LP: bloccata/bruciata? ---
  const lpTrusted = RUG_LP_TRUSTED_DEX.indexOf(dex) >= 0;
  let locked = null;
  if (lockedKnown) locked = lockedRaw;
  else if (lpUnlockedPct !== null) locked = 100 - lpUnlockedPct;
  out.lockedPct = locked;
  let lpConcern = false;
  if (lpFlag || (lockedKnown && lockedRaw < RUG_MIN_LP_LOCKED_PCT)) {
    if (locked !== null && locked >= RUG_MIN_LP_LOCKED_PCT) {
      warn('LP_PARTIAL', 6);
    } else if (lpTrusted) {
      warn('LP_TRUSTED_PLATFORM', 5);
    } else if (locked !== null && locked <= 0.0001 && young) {
      out.pendingWhy = 'LP_NOT_INDEXED';
      lpConcern = true;
    } else if (locked === null && lpLevel !== 'danger') {
      warn('LP_UNKNOWN', 10);
      lpConcern = true;
    } else if (locked === null && young) {
      out.pendingWhy = 'LP_NOT_INDEXED';
      lpConcern = true;
    } else {
      fatal('LP_UNLOCKED');
      lpConcern = true;
    }
  }

  // --- Metadata mutabili: fatali solo ad alto rischio ---
  if (mutableLevel) {
    if (mutableLevel === 'danger') fatal('MUTABLE_HIGH');
    else if (lpConcern || holderRisk || out.points >= 30) fatal('MUTABLE_RISK');
    else warn('MUTABLE_METADATA', 5);
  }

  if (unknownDanger >= 2) fatal('MULTI_DANGER');
  if (out.points >= RUG_MAX_POINTS) fatal('RISK_POINTS');
  if (out.residualScore > RUG_MAX_SCORE) fatal('RESIDUAL_SCORE');

  out.verdict = out.fatal.length > 0 ? 'BLOCK' : (out.pendingWhy ? 'PENDING' : 'PASS');
  out.sizeFactor = out.points >= 40 ? 0.5 : (out.points >= 20 ? 0.75 : 1);
  return out;
}

function rugResult(base, extra) {
  const res = Object.assign({ verdict: 'ERROR', fatal: [], warns: [], points: 0, sizeFactor: 1, pendingWhy: '', lockedPct: null, unknown: [] }, base, extra || {});
  res.pass = res.verdict === 'PASS';
  return res;
}

async function runRugCheckAgent(candidate) {
  const now = Date.now();
  const hit = rugCache.get(candidate.mint);
  if (hit && hit.until > now) {
    state.agents.rug = hit.res.verdict + ' ' + candidate.ticker + ' (cache)';
    return hit.res;
  }
  const f = state.funnel;
  f.rugChecked++;
  state.agents.rug = 'Analisi ' + candidate.ticker + '...';
  let res;
  let ttl = RUG_CACHE_ERROR_MS;
  try {
    const report = await fetchJson('https://api.rugcheck.xyz/v1/tokens/' + candidate.mint + '/report/summary', 7000, null, { retries: 1 });
    if (!report || typeof report !== 'object' || !Array.isArray(report.risks)) throw new Error('risposta non valida');
    res = rugResult(classifyRugReport(report, { ageMin: candidate.ageMin, dex: candidate.dex }), { score: num(report.score) });
    ttl = res.verdict === 'PASS' ? RUG_CACHE_OK_MS : (res.verdict === 'BLOCK' ? RUG_CACHE_BLOCK_MS : RUG_CACHE_PENDING_MS);
  } catch (err) {
    if (err && err.status === 404) {
      res = rugResult({ verdict: 'PENDING', pendingWhy: 'NOT_INDEXED', warns: ['NOT_INDEXED'] });
      ttl = RUG_CACHE_PENDING_MS;
    } else {
      res = rugResult({ verdict: 'ERROR' }, { error: err && err.name === 'AbortError' ? 'timeout' : (err && err.message ? err.message : 'errore') });
      ttl = RUG_CACHE_ERROR_MS;
    }
  }

  for (let u = 0; u < res.unknown.length; u++) {
    if (!rugUnknownSeen[res.unknown[u]]) {
      rugUnknownSeen[res.unknown[u]] = 1;
      addLog('RUGCHECK rischio non classificato (per taratura): ' + res.unknown[u]);
    }
  }
  for (let w = 0; w < res.warns.length; w++) bump(f.rugWarns, res.warns[w]);

  if (res.verdict === 'PASS') {
    f.rugPass++;
    state.agents.rug = 'PASS ' + candidate.ticker + ' (score ' + num(res.score) + ', ' + res.warns.length + ' warn, ' + res.points + ' pt)';
  } else if (res.verdict === 'BLOCK') {
    f.rugBlock++;
    state.stats.rugBlocks++;
    for (let k = 0; k < res.fatal.length; k++) bump(f.rugReasons, res.fatal[k]);
    state.agents.rug = 'BLOCKED ' + candidate.ticker + ' [' + res.fatal.join(',') + ']';
    addLog('SKIP ' + candidate.ticker + ' bloccato da RugCheck [' + res.fatal.join(',') + '] warn: ' +
      (res.warns.length > 0 ? res.warns.join(',') : 'nessuno') + ' (punti ' + res.points + ')');
    pushReject(candidate.ticker, candidate.mint, 'RUG', 'RugCheck ' + res.fatal.join(','));
  } else if (res.verdict === 'PENDING') {
    f.rugPending++;
    state.agents.rug = 'PENDING ' + candidate.ticker + ' (' + res.pendingWhy + ')';
    addLog('WAIT ' + candidate.ticker + ' RugCheck in attesa di indicizzazione (' + res.pendingWhy + '), riprovo tra 60s');
  } else {
    f.rugError++;
    state.stats.rugBlocks++;
    state.agents.rug = 'FAIL-CLOSED su ' + candidate.ticker;
    addLog('SKIP ' + candidate.ticker + ' RugCheck non raggiungibile (' + res.error + '), niente ingresso al buio');
  }
  rugCache.set(candidate.mint, { until: Date.now() + ttl, res: res });
  return res;
}

// ============================================================================
// AGENTE 3: SIZER (capitale, serie di perdite, qualita del segnale, rischio RugCheck, liquidita)
// ============================================================================
// size = equity x SIZE_PCT x (dimezzamento dopo 2 perdite di fila) x fattore punteggio (0.70-1.00)
//        x fattore rug (1 / 0.75 / 0.5), con tetto all 1% della liquidita e alla cassa disponibile
//        meno la riserva per le fee di rete nel caso peggiore (tutti i retry).
function runSizerAgent(cand, rug) {
  const eq = calcTotalEquity();
  let pct = SIZE_PCT;
  if (state.stats.consecutiveLosses >= CONSEC_LOSS_HALVE) pct = pct / 2;
  const scoreFactor = 0.7 + 0.3 * ramp(cand.score, MIN_ENTRY_SCORE, 85);
  const rugFactor = rug && rug.sizeFactor ? rug.sizeFactor : 1;
  let target = eq * pct * scoreFactor * rugFactor;
  const liqCap = cand.liqUsd * MAX_SIZE_LIQ_FRAC;
  if (target > liqCap) target = liqCap;
  const feeReserveUsd = worstCaseSol(false) * getSolUsd();
  const maxAffordable = state.availableCash - feeReserveUsd;
  if (target > maxAffordable) target = maxAffordable;

  if (target < MIN_TRADE_USD) {
    state.agents.sizer = 'Cassa insufficiente (< ' + usd(MIN_TRADE_USD) + ')';
    return 0;
  }
  state.agents.sizer = 'Size ' + usd(target) + ' (' + Math.round(pct * 100) + '% eq x score ' + scoreFactor.toFixed(2) + ' x rug ' + rugFactor.toFixed(2) + ')';
  return round(target, 2);
}

// ============================================================================
// ESECUZIONE: fee model, wallet gas SOL, Execution Adapter e motore ordini
// ============================================================================
// SEPARAZIONE DEI LIVELLI
//   Decisione: Scanner -> Rug/Risk -> Sizer -> Exit Engine (producono intenti: compra X, vendi Y%)
//   Esecuzione: ExecutionAdapter.getQuote() + execute() (producono un FILL: quantita, prezzi, fee, esito)
//   Contabilita: applyBuyFill / applySellFill sono gli UNICI punti che modificano cassa, token, fee e gas.
// Per passare al live basta implementare LiveSolanaExecutionAdapter con lo stesso contratto: il resto
// del bot non cambia.
const ENTRY_MAX_DRIFT_UP_PCT = envNum('ENTRY_MAX_DRIFT_UP_PCT', 8);
const ENTRY_MAX_DRIFT_DOWN_PCT = envNum('ENTRY_MAX_DRIFT_DOWN_PCT', 15);

// Costo di rete di UN tentativo in SOL: fee base + priority fee + Jito tip. Gli sblocchi urgenti
// (rug) moltiplicano priority e tip; ogni retry li aumenta ancora (RETRY_FEE_ESCALATION).
function txFeeSol(urgent, attempt) {
  if (FEE_NETWORK_USD_OVERRIDE > 0) {
    return { base: 0, priority: FEE_NETWORK_USD_OVERRIDE / getSolUsd(), tip: 0 };
  }
  const mult = (urgent ? URGENT_FEE_MULT : 1) * Math.pow(RETRY_FEE_ESCALATION, attempt || 0);
  return { base: BASE_FEE_SOL, priority: PRIORITY_FEE_SOL * mult, tip: JITO_TIP_SOL * mult };
}

function txFeeTotalSol(urgent, attempt) {
  const f = txFeeSol(urgent, attempt);
  return f.base + f.priority + f.tip;
}

// Costo massimo di un ordine se tutti i tentativi vengono usati
function worstCaseSol(urgent) {
  let s = 0;
  for (let a = 0; a < EXEC_MAX_ATTEMPTS; a++) s += txFeeTotalSol(urgent, a);
  return s;
}

// SOL vincolati per ogni posizione aperta: garantiscono che le uscite siano sempre pagabili
function exitReserveSol() {
  return EXIT_RESERVE_TXS * txFeeTotalSol(true, 0) * 1.5;
}

// ---------------------------------------------------------------------------
// WALLET GAS (SOL): separato dal capitale allocato (cassa USD)
// ---------------------------------------------------------------------------
// - Le fee di rete si pagano dal saldo SOL e si imputano al PnL in USD al prezzo SOL del momento.
// - Il rent degli ATA (token account) e un deposito rimborsato alla chiusura completa.
// - Per ogni posizione aperta una parte del saldo e VINCOLATA per pagare le uscite.
// - La ricarica paper e automatica (GAS_AUTO_TOPUP) o manuale con /gas; non tocca l equity.
function gasFreeSol() {
  return num(state.gas.sol) - num(state.gas.reservedSol);
}

function gasTopup(sol, why) {
  state.gas.sol = num(state.gas.sol) + sol;
  state.gas.topupSol = num(state.gas.topupSol) + sol;
  state.gas.topups = num(state.gas.topups) + 1;
  state.gas.lowAlerted = false;
  addLog('GAS Ricarica paper +' + sol.toFixed(4) + ' SOL (' + why + '), saldo ' + num(state.gas.sol).toFixed(4) + ' SOL');
}

function ensureGasFor(neededSol, critical) {
  if (gasFreeSol() >= neededSol) return true;
  if (GAS_AUTO_TOPUP || critical) {
    const missing = neededSol - gasFreeSol();
    gasTopup(Math.max(GAS_TOPUP_SOL, missing + GAS_LOW_SOL), critical ? 'forzata per una uscita' : 'automatica');
    return gasFreeSol() >= neededSol;
  }
  return false;
}

function gasCheckLow() {
  const g = state.gas;
  if (!GAS_AUTO_TOPUP && num(g.sol) < GAS_LOW_SOL && !g.lowAlerted) {
    g.lowAlerted = true;
    addLog('GAS Saldo SOL basso: ' + num(g.sol).toFixed(4) + ' SOL');
    sendTelegramMessage('GAS BASSO' + NL + 'Saldo SOL gas: ' + num(g.sol).toFixed(4) + ' (libero ' + gasFreeSol().toFixed(4) + ')' + NL +
      'Ricarica paper con /gas 0.05 (ricarica automatica disattivata).');
  }
}

// Addebita le fee di rete al wallet gas e ritorna il loro valore in USD
function chargeGas(feeSol, tipSol) {
  const total = n