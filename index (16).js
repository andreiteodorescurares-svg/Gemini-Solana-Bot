'use strict';

// ============================================================================
// GEMINI BOT v4.0.0 APEX PROTECT - Paper trading ad alta asimmetria su Solana
// Node.js >= 18, zero dipendenze esterne (solo moduli nativi: http, fs, path, crypto, zlib)
//
// MODALITA: 100% PAPER TRADING. Nessuna chiave privata, nessuna transazione reale.
// Tutta la parte decisionale (Scanner, Risk/Rug, Sizer, Exit Engine) parla con un solo
// ExecutionAdapter: oggi PaperExecutionAdapter, domani LiveSolanaExecutionAdapter (interfaccia gia
// definita ma volutamente disattivata: un EXECUTION_MODE diverso da paper viene RIFIUTATO).
//
// NOVITA v4.0.0 APEX PROTECT (retrocompatibile: /api/state e /api/reset invariati, solo campi aggiunti)
//  Il libro free-roll (TP1 1.75x / TP2 3.5x / moonbag) NON cambia: e quello che cattura i runner.
//  Cambia il default di protezione, misurato su 12.000 percorsi sintetici calibrati sul paper reale
//  (win rate ~19%, nessun TP1, i pop che arrivano a +25/+60% e poi muoiono tornavano allo stop):
//   1. EARLY_PROTECT_MODE=fixed di default. Dopo un picco di +25% lo stop sale al pareggio NETTO
//      (fee AMM, impatto, slippage, gas). Un ritracciamento chiude in piccolo attivo, non a -20%.
//      EARLY_PROTECT_MODE=off ripristina il comportamento v3.4.
//   2. Time stop 45 minuti (prima 60): i chop che non vanno da nessuna parte liberano lo slot prima.
//      Resta spento se il prezzo e sopra il pareggio o se il picco e fresco (< 10 min).
//  Non si anticipa l ingresso di una scansione: un ritardo fisso di 25s, nello stesso test, distruggeva
//  l expectancy. La conferma cieca non entra nel libro.
//
// NOVITA v3.4.0 (retrocompatibile: /api/state e /api/reset invariati, solo campi aggiunti)
//  1. Housekeeping anche in pausa e senza posizioni: la baseline giornaliera si rinnova comunque
//     (prima, bot in pausa e flat non chiamava mai checkDrawdown: /riprendi restava bloccato per sempre).
//  2. Corpi HTTP letti con tetto e sempre consumati (niente risposte 429 o enormi lasciate aperte).
//  3. Stato caricato dal disco: chiavi __proto__/constructor/prototype scartate, array capped.
//  4. Liquidita di ingresso mancante resta null (non diventa 0). Punteggio finito anche con metriche sporche.
//  5. Audit log con fsync. Dashboard: backoff sul polling in errore, liquidita n/d, banner se auth assente.
//  La strategia (gate, score, uscite, capitale iniziale) NON cambia: non c'e un dataset storico su cui misurarla.
//
// NOVITA v3.3.0 (retrocompatibile: /api/state e /api/reset invariati, solo campi aggiunti; dettagli in CHANGELOG.md)
//  1. RugCheck: la cache e il PASS valgono solo per chain+mint+pool; il report completo con la pool esatta e obbligatorio.
//  2. Il nome di un rischio (revoked, renounced, disabled) non lo declassa piu: conta solo il livello strutturato.
//  3. Un rifiuto del sizer riguarda solo quel candidato; il blocco globale del sizer e visibile; il limite RugCheck per
//     scansione ferma solo le verifiche nuove.
//  4. Dati mancanti mai trattati come zero: market cap e FDV separati, h1/m5/volumi/transazioni mancanti = attesa (DATA),
//     accelerazione ignota = 0 punti.
//  5. Ingresso solo con liquidita riletta sulla stessa pool al momento dell ordine.
//  6. Passaporto Operativo: ingresso e uscita di ogni trade in audit.log (riepilogo in /api/state e dashboard).
//
// NOVITA v3.2.0 AUDIT E HARDENING (retrocompatibile: /api/state, /api/reset e index.html originali continuano a funzionare;
// i campi nuovi sono solo AGGIUNTE). Dettagli, cause e test: CHANGELOG.md, docs/TECNICO.md, docs/REPORT_FINALE.md.
//  P0  1. Liquidita ZERO = dato reale: mai piu sostituita con la liquidita d ingresso (nemmeno dopo un riavvio); null/negativa = non valida.
//      2. Blackout GLOBALE dei provider distinto dall assenza di quotazione di un token: ingressi bloccati, allarme, prezzo marcato non
//         aggiornato, NO-BID non vende a prezzi inesistenti.
//      3. Ingresso solo con prezzo FRESCO e VERIFICATO (Jupiter e/o pool DexScreener esatta, coerenza, deriva, slippage atteso).
//      4. Vendita impossibile: NO_LIQUIDITY / NO_ROUTE / INSUFFICIENT_LIQUIDITY / RETRYABLE_FAILURE; posizione NON LIQUIDABILE valutata a 0,
//         write-off contabile senza fill; perdite da write-off distinte da quelle di mercato.
//      5. RugCheck fail-closed: tabella alias, rischio danger sconosciuto = BLOCK, schema validato, ERROR/PENDING mai PASS.
//      6. Sicurezza LP della POOL specifica (report completo), il nome del DEX non certifica piu nulla.
//      7. Protezioni persistenti (hist, kHist, kPrev, drainHits, missSince, lastPeakAt, spike) dopo un riavvio.
//  P1  Paper execution con modello AMM a prodotto costante (profondita ridotta per CLMM), latenza, quote con scadenza, MEV prudenziale, fee sui
//      tentativi falliti; sizer a budget di rischio; baseline giornaliera tracciata (/riprendi non la azzera); kill switch; break-even NETTO
//      nel trailing; invarianti contabili; scritture atomiche con fsync; lock di istanza anti-doppio-processo; guardie di sessione.
//  P2  Funnel con contatori disgiunti, per sorgente e per tipo di token senza coppia; PENDING con retry progressivo; rate limit con
//      telemetria per causa e concorrenza per host; scoring con spiegazione e affidabilita; dashboard e backtester (backtest/).
//  Sicurezza API: fail-closed senza DASHBOARD_TOKEN, solo header Authorization, CORS ristretto, rate limit, allowlist utenti Telegram,
//  conferma a due passi per /reset, audit log append-only.
//
// NOVITA v3.1.1 HARDENING (architettura, /api/state, /api/reset, /health, comandi Telegram e index.html invariati)
// Diagnosi dopo 2h47m di paper trading della v3.1.0 (1110 valutazioni, 2 ingressi, 2 perdite: MINT stop loss, GULFCAM rug):
//  1. RUGCHECK: la whitelist RUG_LP_TRUSTED_DEX (pumpswap) scavalcava il dato esplicito di RugCheck "LP non bloccata".
//     PumpSwap e permissionless: solo il pool canonico di migrazione da pump.fun ha la LP bruciata, un pool creato da un
//     wallet qualsiasi no. Ora il dato RugCheck vince; la fiducia nella piattaforma vale solo se RugCheck non conosce la
//     percentuale di LP bloccata E non segnala pochi LP provider. LP non bloccata + pochi provider = FATALE (LP_FEW_UNLOCKED).
//     RUG_TRUST_OVERRIDES_LP=1 ripristina la vecchia fiducia, ma solo per mint pump.fun (suffisso pump) con piu LP provider.
//  2. USCITA RUG REALISTICA: con liquidita misurata a 0 (pool svuotata) la vendita usava la liquidita d ingresso come
//     riferimento e simulava un recupero ottimistico (circa -47% invece di -100%). Ora usa la liquidita reale misurata.
//     Le perdite da rug sono contabilizzate a parte (rugLossPaid) e non gonfiano piu lo "slippage totale".
//  3. DISCOVERY: i token valutati erano quasi tutti morti (84% scartato per liquidita) e ogni token veniva rivalutato circa 8
//     volte. Nuove sorgenti gratuite Jupiter Tokens API v2 (recent e toptrending 5m, con pre-filtro sulla liquidita), liste
//     DexScreener boosts/profiles rallentate (cambiano di rado), GeckoTerminal ridotto a 1 chiamata ogni 5 minuti (senza chiave
//     condivide un limite di circa 5 chiamate al minuto per IP); con CG_DEMO_API_KEY (chiave Demo gratuita CoinGecko) usa
//     l endpoint con chiave. Token con liquidita molto sotto soglia non si rivalutano per 5 o 20 minuti. Il funnel mostra
//     anche i token unici valutati e separa i 429 reali dalle attese di cooldown.
//  4. RETE: il monitor delle posizioni ha un canale DexScreener proprio (ds-monitor) con cooldown 429 breve, cosi i 429 dello
//     scanner non spengono la protezione rug; cooldown 429 piu corti su ds-tokens (DexScreener ammette 300 richieste al minuto,
//     il bot ne fa circa 2: i 429 sono transitori); lettura liquidita ogni 15s (prima 30s). Il prezzo SOL si legge da Jupiter
//     (DexScreener solo come ripiego). Telegram usa il long polling (circa 500 chiamate invece di 2500). Il token della
//     dashboard si confronta a tempo costante.
//
// NOVITA v3.1.0 PURE ASYMMETRIC & EARLY MOMENTUM (architettura, API e comandi Telegram invariati)
// Diagnosi dopo 5,5 ore di paper trading della v3.0.0: win rate 18.2%, payoff 0.44, nessun TP1 toccato,
// 7 trade su 11 chiusi dal time stop a 20m, ingressi su candele gia esplose, 3 rientri sullo stesso token,
// fee + slippage oltre il 20% del drawdown e 105 errori HTTP 429 su 131 chiamate GeckoTerminal.
//  1. USCITE FREE-ROLL + RUNNER: TP1 a 1.75x vende il 60% (0.60 x 1.75 = 1.05 volte l esborso, lordo di
//     fee e slippage di uscita: il 40% residuo corre a rischio quasi zero), TP2 a 3.5x vende il 25%, il
//     15% resta moonbag fino a TP3 (8x) senza tetto. Trailing T1 72% del picco con floor 1.05x, T2 65%
//     con floor 2.20x, T3 55% con floor 4.50x. Stop loss a 0.80 (-20% nominale: con impact, slippage
//     urgente e fee la perdita netta reale resta intorno a -25%/-27%).
//  2. TIME STOP INTELLIGENTE: 60 minuti e mult < 1.03, ma NON scatta se il prezzo e in pareggio o sopra
//     (mult >= 1.0) oppure se il token ha aggiornato il picco negli ultimi 10 minuti (rt.lastPeakAt).
//  3. SCANNER ANTI-FOMO: gate piu stretti (liquidita >= $15.000, eta pool <= 180m, candela 5m <= +35%,
//     1h <= +160%), punteggio ricalibrato (acc 25, buy 20, liq 15, mom 10, turn 8, fdv 8, flow 8, eta 6),
//     buy ratio premiato nella fascia 58%-78% con penalita overbuy (fino a -10) sopra l 85%, soglia 55,
//     drift massimo d ingresso +12% per non scartare i breakout genuini durante la latenza della quote.
//  4. ANTI-REENTRY E SIZER: cooldown di 2 ore dopo TP, trailing e time stop, size base 18% con floor di
//     $2.50 (se la cassa lo consente) per ridurre il peso percentuale delle fee fisse di rete.
//  5. GECKOTERMINAL: gt-new ogni 90s, gt-trending ogni 120s, spaziatura minima di 4s tra le chiamate,
//     statistiche wallet unici solo per i 2 migliori candidati gia sopra gate e punteggio minimo.
//  6. AUDIT: log e notifica Telegram di EXIT riportano picco, durata in minuti e score d ingresso.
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
//  Fonti:     CG_DEMO_API_KEY (alias COINGECKO_API_KEY, chiave Demo gratuita CoinGecko), ENABLE_JUP_DISCOVERY (1),
//             ENABLE_GT_DISCOVERY (1), ENABLE_GT_TRENDING (0), LIQ_CHECK_MS (15000)
//  Capitale:  START_EQUITY (40), MAX_POSITIONS (2), SIZE_PCT (0.18), MIN_TRADE_USD (2.5),
//             DAILY_DD_PCT (20), HARD_FLOOR_PCT (55)
//  Scanner:   MIN_LIQ_USD (15000), MIN_POOL_AGE_MIN (3), MAX_POOL_AGE_MIN (180), MIN_VOL5M_USD (1500),
//             MIN_TURNOVER_5M (0.04), MIN_TX_5M (8), MIN_BUY_RATIO_HARD (52), MIN_VOL_ACCEL_HARD (0.8),
//             MIN_M5_CHANGE_PCT (0.5), MAX_M5_CHANGE_PCT (35), MAX_H1_CHANGE_PCT (160),
//             MAX_FDV_LIQ_HARD (60), MAX_AVG_TX_LIQ_FRAC (0.15), MAX_TURNOVER_5M (6),
//             HONEY_MIN_TX (20), HONEY_MAX_SELL_PCT (2), MIN_ENTRY_SCORE (55), ENABLE_GT_MAKERS (1),
//             BUY_HEALTHY_LO_PCT (58), BUY_HEALTHY_HI_PCT (78), BUY_OVERBUY_START_PCT (85)
//  RugCheck:  RUG_MAX_TOP1_PCT (30), RUG_MAX_TOP10_PCT (70), RUG_MIN_LP_LOCKED_PCT (50),
//             RUG_MAX_POINTS (60), RUG_MAX_SCORE (4000), RUG_LP_GRACE_MIN (15),
//             RUG_LP_TRUSTED_DEX (pumpswap), RUG_TRUST_OVERRIDES_LP (0)
//  Uscite:    STOP_LOSS_MULT (0.80), TP1_MULT (1.75), TP1_PCT (60), TP2_MULT (3.5), TP2_PCT (25),
//             TP3_MULT (8), TIME_STOP_MIN (60), TIME_STOP_MULT (1.03), TIME_STOP_HOLD_MULT (1.0),
//             TIME_STOP_PEAK_FRESH_MIN (10)
//  Rug live:  LIQ_DRAIN_RATIO (0.45), FLASH_DROP_PCT (35), INSTANT_CRASH_PCT (50), NO_BID_MS (30000),
//             SPIKE_UP_PCT (100)
//  Esecuzione: BASE_FEE_SOL (0.000005), PRIORITY_FEE_SOL (0.00005), JITO_TIP_SOL (0.0001),
//             URGENT_FEE_MULT (3), RETRY_FEE_ESCALATION (1.5), EXEC_MAX_ATTEMPTS (3),
//             ATA_RENT_SOL (0.00203928), GAS_START_SOL (0.05), GAS_LOW_SOL (0.012),
//             GAS_AUTO_TOPUP (1), GAS_TOPUP_SOL (0.05), SOL_PRICE_FALLBACK_USD (150),
//             FEE_SWAP_PCT (0.25), BASE_SLIPPAGE_PCT (0.8), ENTRY_SLIPPAGE_BPS (400),
//             EXIT_SLIPPAGE_BPS (1500), URGENT_SLIPPAGE_BPS (9000), MAX_ENTRY_IMPACT_PCT (3),
//             ENTRY_MAX_DRIFT_UP_PCT (12), ENTRY_MAX_DRIFT_DOWN_PCT (15),
//             PAPER_FILL_JITTER_PCT (0.35), PAPER_TX_FAIL_PCT (2), PAPER_REVERT_PCT (1),
//             FEE_NETWORK_USD (0 = disattivato; se > 0 sostituisce il modello SOL con una fee fissa)
// ============================================================================

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

// ---- v3.2.0: orologio iniettabile (test e replay) e helper numerici che distinguono ZERO da DATO MANCANTE ----
let clockFn = Date.now;
function nowMs() {
  return clockFn();
}
function setClock(fn) {
  clockFn = typeof fn === 'function' ? fn : Date.now;
}
// numOrNull: numero finito oppure null. Mai 0 per un dato mancante o non valido (null, undefined, '', booleani, oggetti, NaN).
function numOrNull(x) {
  if (x === null || x === undefined || typeof x === 'boolean' || typeof x === 'object') return null;
  if (typeof x === 'string' && x.trim() === '') return null;
  const n = Number(x);
  return Number.isFinite(n) ? n : null;
}
function nonNegOrNull(x) {
  const n = numOrNull(x);
  return n !== null && n >= 0 ? n : null;
}
function posOrNull(x) {
  const n = numOrNull(x);
  return n !== null && n > 0 ? n : null;
}

const VERSION = '4.0.0';
const SCHEMA_VERSION = 4;
const CHAIN = 'solana';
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

// GeckoTerminal: senza chiave l endpoint pubblico condivide circa 5 chiamate al minuto per IP (da qui i 429 su Render).
// Con la chiave Demo gratuita CoinGecko si usa lo stesso dato dall endpoint con chiave.
const CG_API_KEY = envStr('CG_DEMO_API_KEY', 'COINGECKO_API_KEY');
const GT_NEW_URL = CG_API_KEY
  ? 'https://api.coingecko.com/api/v3/onchain/networks/solana/new_pools?page=1'
  : 'https://api.geckoterminal.com/api/v2/networks/solana/new_pools?page=1';
const GT_TRENDING_URL = CG_API_KEY
  ? 'https://api.coingecko.com/api/v3/onchain/networks/solana/trending_pools?page=1'
  : 'https://api.geckoterminal.com/api/v2/networks/solana/trending_pools?page=1';
const GT_MULTI_URL = CG_API_KEY
  ? 'https://api.coingecko.com/api/v3/onchain/networks/solana/pools/multi/'
  : 'https://api.geckoterminal.com/api/v2/networks/solana/pools/multi/';
const ENABLE_JUP_DISCOVERY = envBool('ENABLE_JUP_DISCOVERY', true);
const ENABLE_GT_DISCOVERY = envBool('ENABLE_GT_DISCOVERY', true);
const ENABLE_GT_TRENDING = envBool('ENABLE_GT_TRENDING', false);
const DATA_DIR = envStr('DATA_DIR') || path.join(__dirname, 'data');
const STATE_FILE = path.join(DATA_DIR, 'state.json');
const STATE_BACKUP_FILE = path.join(DATA_DIR, 'state.json.bak');
const HTML_FILE = path.join(__dirname, 'index.html');

// Il bot resta al 100% in paper trading: qualunque modalita diversa da paper viene rifiutata.
const EXECUTION_MODE_REQUESTED = (envStr('EXECUTION_MODE') || 'paper').toLowerCase();
const EXECUTION_MODE = 'paper';
const KILL_SWITCH_ENV = envBool('KILL_SWITCH', false);
const TG_ALLOWED_USER_IDS = envStr('TG_ALLOWED_USER_IDS').split(',').map(function (x) { return x.trim(); }).filter(function (x) { return x.length > 0; });
const TG_CONFIRM_TTL_MS = 60000;

// --- Capitale e rischio ---
const START_EQUITY = envNum('START_EQUITY', 40);
const MAX_POSITIONS = Math.max(1, Math.floor(envNum('MAX_POSITIONS', 2)));
const SIZE_PCT = envNum('SIZE_PCT', 0.18);
const MIN_TRADE_USD = envNum('MIN_TRADE_USD', 2.5);
const MAX_SIZE_LIQ_FRAC = envNum('MAX_SIZE_LIQ_FRAC', 0.01);
const DAILY_DD_PCT = envNum('DAILY_DD_PCT', 20);
const HARD_FLOOR_PCT = envNum('HARD_FLOOR_PCT', 55);
const DAY_MS = 24 * 60 * 60 * 1000;
const CONSEC_LOSS_HALVE = 2;

// --- Scanner: HARD GATES (sicurezza, inderogabili) ---
const MIN_LIQ_USD = envNum('MIN_LIQ_USD', 15000);
const MIN_POOL_AGE_MIN = envNum('MIN_POOL_AGE_MIN', 3);
const MAX_POOL_AGE_MIN = envNum('MAX_POOL_AGE_MIN', 180);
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
const MAX_H1_CHANGE_PCT = envNum('MAX_H1_CHANGE_PCT', 160);
const MIN_BUY_RATIO_HARD = envNum('MIN_BUY_RATIO_HARD', 52);
const MIN_VOL_ACCEL_HARD = envNum('MIN_VOL_ACCEL_HARD', 0.8);
const MIN_M5_CHANGE_PCT = envNum('MIN_M5_CHANGE_PCT', 0.5);
const MAX_M5_CHANGE_PCT = envNum('MAX_M5_CHANGE_PCT', 35);

// --- Scanner: punteggio di ingresso e discovery ---
const MIN_ENTRY_SCORE = envNum('MIN_ENTRY_SCORE', 55);
// Buy ratio: il punteggio premia la fascia sana (0 punti a LO, punti pieni a HI); sopra OVERBUY_START scatta una
// penalita separata (da 0 fino a -BUY_OVERBUY_MAX_PEN, raggiunta a START + SPAN): un buy ratio estremo e spesso
// wash o bundle che precede un dump.
const BUY_HEALTHY_LO_PCT = envNum('BUY_HEALTHY_LO_PCT', 58);
const BUY_HEALTHY_HI_PCT = envNum('BUY_HEALTHY_HI_PCT', 78);
const BUY_OVERBUY_START_PCT = envNum('BUY_OVERBUY_START_PCT', 85);
const BUY_OVERBUY_SPAN_PCT = 10;
const BUY_OVERBUY_MAX_PEN = 10;
const ENABLE_GT_MAKERS = envBool('ENABLE_GT_MAKERS', true);
const MAX_MINTS_PER_SCAN = 60;
const MAX_RUGCHECKS_PER_SCAN = 4;
const GT_STATS_MAX_PER_SCAN = 2;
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
// 0 (default): se RugCheck riporta LP non bloccata il dato vince sulla whitelist. 1: vecchio comportamento, solo mint pump.fun.
const RUG_TRUST_OVERRIDES_LP = envBool('RUG_TRUST_OVERRIDES_LP', false);
// v3.2.0: un PASS non resta valido a lungo (le proprieta del token e della pool possono cambiare)
const RUG_CACHE_OK_MS = Math.max(30, envNum('RUG_CACHE_OK_S', 180)) * 1000;
const RUG_CACHE_BLOCK_MS = 10 * 60 * 1000;
const RUG_CACHE_ERROR_MS = 45 * 1000;
const RUG_CACHE_PENDING_MS = 60 * 1000;
// v3.2.0: politica fail-closed e verifiche aggiuntive
//  - rischio 'danger' NON riconosciuto: 'block' (default, fatale) oppure 'pending'
//  - report completo RugCheck: verifica la POOL specifica (LP bloccata/bruciata, scadenza dei lock, coerenza pool/token)
//  - controllo on-chain indipendente di mint/freeze authority ed estensioni Token-2022 (solo se SOLANA_RPC_URL e impostato)
//  - Token-2022: 'verify' (default: serve il controllo on-chain, altrimenti PENDING), 'block' oppure 'allow'
const RUG_UNKNOWN_DANGER_POLICY = envStr('RUG_UNKNOWN_DANGER_POLICY').toLowerCase() === 'pending' ? 'pending' : 'block';
// v3.3.0: il report completo e obbligatorio (senza, la pool non e verificabile): RUG_FULL_REPORT=0 viene ignorato
const RUG_MIN_LOCK_REMAINING_H = Math.max(0, envNum('RUG_MIN_LOCK_REMAINING_H', 24));
const RUG_MAX_NORMALISED = Math.max(0, envNum('RUG_MAX_NORMALISED', 0));
const SOLANA_RPC_URL = envStr('SOLANA_RPC_URL');
const RUG_REQUIRE_ONCHAIN = envBool('RUG_REQUIRE_ONCHAIN', false);
const RUG_TOKEN2022_POLICY = ['block', 'allow'].indexOf(envStr('RUG_TOKEN2022_POLICY').toLowerCase()) >= 0 ? envStr('RUG_TOKEN2022_POLICY').toLowerCase() : 'verify';
const RUG_PENDING_SCHEDULE_S = [30, 60, 120, 240, 480];
const RUG_PENDING_MAX_MIN = Math.max(2, envNum('RUG_PENDING_MAX_MIN', 30));
const RUG_PENDING_EXPIRED_BAN_MS = 30 * 60 * 1000;
const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

// --- Uscite asimmetriche v3.1.0: free-roll + runner ---
// TP1 vende il 60% a 1.75x: 0.60 x 1.75 = 1.05 volte l esborso (lordo di fee e slippage di uscita), quindi il 40%
// residuo corre a rischio quasi zero. TP2 vende il 25% a 3.5x; il 15% resta moonbag fino a TP3 (nessuna vendita).
const STOP_LOSS_MULT = envNum('STOP_LOSS_MULT', 0.80);
const TP1_MULT = envNum('TP1_MULT', 1.75);
const TP1_PCT = envNum('TP1_PCT', 60);
const TP2_MULT = envNum('TP2_MULT', 3.5);
const TP2_PCT = envNum('TP2_PCT', 25);
const TP3_MULT = envNum('TP3_MULT', 8.0);
const TRAIL1_FRAC = 0.72;
const TRAIL1_FLOOR = 1.05;
const TRAIL2_FRAC = 0.65;
const TRAIL2_FLOOR = 2.20;
const TRAIL3_FRAC = 0.55;
const TRAIL3_FLOOR = 4.50;
// Time stop intelligente: scatta solo dopo TIME_STOP_MIN minuti, sotto TIME_STOP_MULT, senza TP1, MA viene bloccato
// se il prezzo e in pareggio o sopra (mult >= TIME_STOP_HOLD_MULT) oppure se il picco e stato aggiornato di recente
// (meno di TIME_STOP_PEAK_FRESH_MS fa: il token sta ancora facendo massimi relativi). Con HOLD a 1.0 la soglia
// efficace e quindi 1.0x; TIME_STOP_MULT resta il tetto massimo se si alza TIME_STOP_HOLD_MULT.
const TIME_STOP_MIN = envNum('TIME_STOP_MIN', 45);
const TIME_STOP_MULT = envNum('TIME_STOP_MULT', 1.03);
const TIME_STOP_HOLD_MULT = envNum('TIME_STOP_HOLD_MULT', 1.0);
// v4.0.0: trailing coerente con il recupero NETTO. Protezione anticipata ATTIVA di default (fixed):
// dopo +25% lo stop sale al break-even netto. EARLY_PROTECT_MODE=off ripristina la v3.4.
const TRAIL_NET_BE_FLOOR = envBool('TRAIL_NET_BE_FLOOR', true);
function resolveEarlyMode() {
  const raw = envStr('EARLY_PROTECT_MODE').toLowerCase();
  if (raw === 'off' || raw === '0' || raw === 'false' || raw === 'no') return 'off';
  if (raw === 'fixed' || raw === 'dynamic_be' || raw === 'vol_trail') return raw;
  return 'fixed';
}
const EARLY_PROTECT_MODE = resolveEarlyMode();
const EARLY_PROTECT_TRIGGER_PCT = Math.max(5, envNum('EARLY_PROTECT_TRIGGER_PCT', 25));
const EARLY_PROTECT_MARGIN_PCT = Math.max(0, envNum('EARLY_PROTECT_MARGIN_PCT', 2));
const EARLY_VOL_K = Math.max(0.5, envNum('EARLY_VOL_K', 2));
// gestione del rischio: size = budget di rischio / perdita percentuale stimata (costi, impatto, slippage e stress inclusi)
const RISK_PER_TRADE_PCT = clamp(envNum('RISK_PER_TRADE_PCT', 4), 0.1, 25);
const MAX_OPEN_RISK_PCT = clamp(envNum('MAX_OPEN_RISK_PCT', 8), 0.5, 60);
const MAX_EXPOSURE_PCT = clamp(envNum('MAX_EXPOSURE_PCT', 50), 5, 100);
const STRESS_EXTRA_LOSS_PCT = Math.max(0, envNum('STRESS_EXTRA_LOSS_PCT', 8));
const MAX_FEE_RATIO_PCT = Math.max(0.5, envNum('MAX_FEE_RATIO_PCT', 4));
const MAX_FEE_DRAG_PCT = Math.max(0, envNum('MAX_FEE_DRAG_PCT', 12));
const CONSEC_LOSS_PAUSE = Math.max(0, Math.floor(envNum('CONSEC_LOSS_PAUSE', 5)));
const LOSS_STREAK_COOLDOWN_MS = Math.max(0, envNum('LOSS_STREAK_COOLDOWN_MIN', 30)) * 60000;
// parametri di uscita modificabili a runtime SOLO per backtest e confronto tra varianti (default = costanti ambientali)
const EX = {
  stopLoss: STOP_LOSS_MULT, tp1Mult: TP1_MULT, tp1Pct: TP1_PCT, tp2Mult: TP2_MULT, tp2Pct: TP2_PCT, tp3Mult: TP3_MULT,
  timeStopMin: TIME_STOP_MIN, timeStopMult: TIME_STOP_MULT, timeStopHoldMult: TIME_STOP_HOLD_MULT,
  netBeFloor: TRAIL_NET_BE_FLOOR, earlyMode: EARLY_PROTECT_MODE, earlyTriggerPct: EARLY_PROTECT_TRIGGER_PCT,
  earlyMarginPct: EARLY_PROTECT_MARGIN_PCT, earlyVolK: EARLY_VOL_K
};
function setExitConfig(partial) {
  if (partial && typeof partial === 'object') Object.assign(EX, partial);
  return Object.assign({}, EX);
}
const TIME_STOP_PEAK_FRESH_MS = Math.max(0, envNum('TIME_STOP_PEAK_FRESH_MIN', 10)) * 60 * 1000;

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
const MAX_RESPONSE_BYTES = Math.max(256 * 1024, Math.floor(envNum('MAX_RESPONSE_BYTES', 5 * 1024 * 1024)));
const LIQ_CHECK_INTERVAL_MS = Math.max(5000, Math.floor(envNum('LIQ_CHECK_MS', 15000)));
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
const COOLDOWN_WIN_MS = 2 * 60 * 60 * 1000;

// v3.2.0: freschezza dei prezzi e persistenza del runtime di protezione
const PRICE_STALE_MS = Math.max(5000, envNum('PRICE_STALE_MS', 60000));
const RT_PERSIST_HIST = 20;
// modello di esecuzione paper: latenza, MEV prudenziale, profondita dei pool non a prodotto costante
const PAPER_LATENCY_MS = Math.max(0, envNum('PAPER_LATENCY_MS', 600));
const PAPER_VOL_PCT_PER_SQRT_S = Math.max(0, envNum('PAPER_VOL_PCT_PER_SQRT_S', 0.3));
const QUOTE_TTL_MS = Math.max(500, envNum('QUOTE_TTL_MS', 8000));
const MEV_SANDWICH_PROB_PCT = clamp(envNum('MEV_SANDWICH_PROB_PCT', 3), 0, 100);
const MEV_SANDWICH_TOLERANCE_FRAC = clamp(envNum('MEV_SANDWICH_TOLERANCE_FRAC', 0.5), 0, 1);
const MEV_MAX_EXTRA_PCT = Math.max(0, envNum('MEV_MAX_EXTRA_PCT', 3));
const CLMM_DEPTH_FACTOR = clamp(envNum('CLMM_DEPTH_FACTOR', 0.4), 0.05, 1);
// liquidabilita
const MIN_SELLABLE_LIQ_USD = Math.max(0, envNum('MIN_SELLABLE_LIQ_USD', 50));
const MIN_SELL_RECOVERY = clamp(envNum('MIN_SELL_RECOVERY', 0.05), 0, 1);
const SELL_MAX_PRICE_AGE_MS = Math.max(PRICE_STALE_MS, envNum('SELL_MAX_PRICE_AGE_MS', 120000));
const UNSELLABLE_AFTER_FAILS = Math.max(1, Math.floor(envNum('UNSELLABLE_AFTER_FAILS', 3)));
const UNSELLABLE_WRITEOFF_MIN = Math.max(0, envNum('UNSELLABLE_WRITEOFF_MIN', 60));
// ingresso: prezzo fresco verificato
const ENTRY_MAX_SIGNAL_AGE_MS = Math.max(5000, envNum('ENTRY_MAX_SIGNAL_AGE_MS', 120000));
const ENTRY_MAX_SOURCE_DIVERGENCE_PCT = Math.max(0.5, envNum('ENTRY_MAX_SOURCE_DIVERGENCE_PCT', 8));
const ENTRY_REQUIRE_TWO_SOURCES = envBool('ENTRY_REQUIRE_TWO_SOURCES', false);
const MAX_ENTRY_SLIPPAGE_PCT = Math.max(0.5, envNum('MAX_ENTRY_SLIPPAGE_PCT', 6));
// salute dei dati di mercato
const MARKET_RECOVERY_MS = Math.max(0, envNum('MARKET_RECOVERY_MS', 60000));
const OUTAGE_REALERT_MS = 15 * 60 * 1000;
const MONITOR_MAX_DIVERGENCE_PCT = Math.max(1, envNum('MONITOR_MAX_DIVERGENCE_PCT', 15));
// scoring: dal v3.3.0 un dato sconosciuto vale 0 punti (ACCEL_UNKNOWN_CREDIT e ignorato), statistiche USD solo come penalita
const USE_JUP_STATS = envBool('USE_JUP_STATS', true);
const JUP_STATS_MAX_AGE_MS = 180000;
const SCORE_VOLUME_FAMILY_CAP = Math.max(0, envNum('SCORE_VOLUME_FAMILY_CAP', 0));
const REQUIRE_WALLET_DATA = envBool('REQUIRE_WALLET_DATA', false);
const UNVERIFIED_WALLETS_SIZE_FACTOR = clamp(envNum('UNVERIFIED_WALLETS_SIZE_FACTOR', 0.7), 0.1, 1);
// rivalutazione dei token senza coppia (secondi): schedule diversificata per tipo
const NOPAIR_SCHEDULE_S = { EXPECTED_POOL: [45, 90, 180, 300, 600], PRE_MIGRATION: [300, 600, 900, 1800], UNKNOWN: [300, 600, 1200] };
const AUDIT_FILE = path.join(DATA_DIR, 'audit.log');
const AUDIT_MAX_BYTES = 1024 * 1024;
const INSTANCE_ID = crypto.randomBytes(3).toString('hex').toUpperCase();
const START_TIME = nowMs();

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
// sleep iniettabile: i test e il replay azzerano le attese simulate (latenza paper)
let sleepFn = sleep;
function setSleep(fn) {
  sleepFn = typeof fn === 'function' ? fn : sleep;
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
    uniqueEvaluated: 0,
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
    rugPendingWhy: {},
    rugErrKinds: {},
    rugPendingUnique: 0,
    rugPendingExpired: 0,
    rugPendingResolved: 0,
    rugPendingWaitMs: 0,
    rugDeferred: 0,
    sizeReasons: {},
    checked: 0,
    sightings: 0,
    reevaluations: 0,
    noPairKinds: {},
    noPairSkipped: 0,
    bySource: {},
    sources: {},
    last: { at: 0, found: 0, fresh: 0, evaluated: 0, noPair: 0, candidates: 0, bestScore: 0, reasons: {}, near: [] }
  };
}

function createInitialState() {
  const now = nowMs();
  return {
    schema: SCHEMA_VERSION,
    sessionId: crypto.randomBytes(4).toString('hex'),
    status: 'ACTIVE',
    pauseReason: '',
    startEquity: START_EQUITY,
    availableCash: START_EQUITY,
    peakEquity: START_EQUITY,
    dayStartEquity: START_EQUITY,
    dayStartAt: now,
    hardHalt: false,
    pauseCode: '',
    killSwitch: false,
    lossStreakBase: 0,
    pausedAt: 0,
    rugWatch: {},
    baselineLog: [],
    marketHealth: { state: 'OK', since: now, reason: '', lastOkAt: now },
    mintCooldowns: {},
    feesPaid: 0,
    slippagePaid: 0,
    rugLossPaid: 0,
    writeOffLossPaid: 0,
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
      reconcileMismatch: 0,
      writeOffs: 0,
      unsellableEvents: 0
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
    recentRejects: [],
    sizerBlockCode: '',
    lastSizerReject: null
  };
}

let state = createInitialState();
let lastSaveAt = 0;
let lastBackupAt = 0;

// Maschera i segreti configurati in qualunque testo che finisce in log, API o console
function redact(text) {
  let out = String(text);
  const secrets = [TG_BOT_TOKEN, DASHBOARD_TOKEN, CG_API_KEY, JUPITER_API_KEY, SOLANA_RPC_URL];
  for (let i = 0; i < secrets.length; i++) {
    const sec = secrets[i];
    if (sec && sec.length >= 6 && out.indexOf(sec) >= 0) out = out.split(sec).join('***');
  }
  return out;
}

// Audit trail append-only (JSON per riga): sopravvive ai reset di sessione. Rotazione a 1 MB.
// fsync dopo ogni riga: un crash non deve perdere l ultimo evento gia accettato.
function auditLog(event, data) {
  try {
    ensureDataDir();
    try {
      if (fs.existsSync(AUDIT_FILE) && fs.statSync(AUDIT_FILE).size > AUDIT_MAX_BYTES) fs.renameSync(AUDIT_FILE, AUDIT_FILE + '.1');
    } catch (e) {
      // la rotazione e best effort
    }
    const t = nowMs();
    const line = redact(JSON.stringify({ t: t, iso: new Date(t).toISOString(), instance: INSTANCE_ID, event: event, data: data || {} })) + NL;
    const fd = fs.openSync(AUDIT_FILE, 'a');
    try {
      fs.writeSync(fd, line);
      try { fs.fsyncSync(fd); } catch (e2) { /* alcuni filesystem non supportano fsync */ }
    } finally {
      fs.closeSync(fd);
    }
  } catch (err) {
    console.error('[AUDIT] scrittura non riuscita:', err.message);
  }
}

function addLog(message) {
  const now = nowMs();
  const text = redact(String(message)).slice(0, 300);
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

// Eta del prezzo di una posizione (Infinity = mai osservato) e stato di obsolescenza
function priceAgeMs(pos, now) {
  const t = num(pos && pos.lastPriceAt);
  return t > 0 ? Math.max(0, (now === undefined ? nowMs() : now) - t) : Infinity;
}
function isPriceStale(pos, now) {
  return priceAgeMs(pos, now) > PRICE_STALE_MS;
}

// Valore di marcatura PRUDENTE di una posizione (alimenta equity e limiti di rischio):
//  - non liquidabile, o liquidita misurata pari a 0 -> 0 (nessun valore inventato)
//  - prezzo non aggiornato -> mai oltre il costo residuo (le perdite si riconoscono, i profitti no)
//  - altrimenti token x prezzo mid
function positionMarkUsd(pos, now) {
  const t = now === undefined ? nowMs() : now;
  const tokens = num(pos.tokens);
  if (!(tokens > 0)) return 0;
  if (pos.sellState === 'UNSELLABLE') return 0;
  if (pos.liqUsd === 0 && num(pos.lastLiqAt) > 0) return 0;
  const raw = tokens * num(pos.currentPrice);
  if (isPriceStale(pos, t)) return Math.min(raw, Math.max(0, num(pos.costBasisRemaining)));
  return raw;
}

function calcOpenPositionsValue() {
  let sum = 0;
  const now = nowMs();
  for (let i = 0; i < state.openPositions.length; i++) {
    sum += positionMarkUsd(state.openPositions[i], now);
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
  const now = nowMs();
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
// Scrittura atomica: file temporaneo + fsync + rename (+ fsync della directory, best effort)
function writeFileAtomic(file, data) {
  const tmp = file + '.tmp';
  const buf = Buffer.from(data, 'utf8');
  const fd = fs.openSync(tmp, 'w');
  try {
    let off = 0;
    while (off < buf.length) off += fs.writeSync(fd, buf, off, buf.length - off);
    try {
      fs.fsyncSync(fd);
    } catch (e) {
      // alcuni filesystem non supportano fsync
    }
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
  try {
    const dfd = fs.openSync(path.dirname(file), 'r');
    try {
      fs.fsyncSync(dfd);
    } catch (e) {
      // best effort
    }
    fs.closeSync(dfd);
  } catch (e) {
    // su alcune piattaforme la directory non si apre
  }
}

function saveState() {
  // un istanza in STANDBY non scrive MAI lo stato: il file appartiene all istanza che detiene il lock
  if (instanceStandby) return false;
  ensureDataDir();
  try {
    snapshotAllRuntimes();
    state.schema = SCHEMA_VERSION;
    const now = nowMs();
    if (now - lastBackupAt >= STATE_BACKUP_EVERY_MS && fs.existsSync(STATE_FILE)) {
      try {
        // in backup entra SOLO un file principale valido: un file danneggiato non sovrascrive mai la copia buona
        const prev = fs.readFileSync(STATE_FILE, 'utf8');
        const chk = JSON.parse(prev);
        if (chk && typeof chk.availableCash === 'number') {
          writeFileAtomic(STATE_BACKUP_FILE, prev);
          lastBackupAt = now;
        }
      } catch (e) {
        // il backup e best effort: non deve mai bloccare il salvataggio principale
      }
    }
    writeFileAtomic(STATE_FILE, JSON.stringify(state));
    lastSaveAt = now;
    return true;
  } catch (err) {
    console.error('[STORAGE] Errore salvataggio stato:', err.message);
    return false;
  }
}

// Scrittura periodica: al massimo una volta ogni STATE_SAVE_INTERVAL_MS
function saveStateIfDue() {
  if (nowMs() - lastSaveAt >= STATE_SAVE_INTERVAL_MS) saveState();
}

// Riallinea i valori derivati di una posizione dopo ogni nuovo prezzo o vendita
function revalue(pos) {
  pos.mult = pos.entryPrice > 0 ? pos.currentPrice / pos.entryPrice : 1;
  if (pos.mult > num(pos.peakMult)) pos.peakMult = pos.mult;
  // valore grezzo al mid (invariato per compatibilita) e valore di marcatura prudente
  pos.currentValueUsd = pos.tokens * pos.currentPrice;
  pos.markUsd = positionMarkUsd(pos, nowMs());
  // PnL = incassi parziali netti + valore di marcatura residuo - esborso totale (size + fee di rete)
  pos.pnlUsd = pos.realizedPartialUsd + pos.markUsd - pos.outlayUsd;
  pos.pnlPct = pos.sizeUsd > 0 ? pos.pnlUsd / pos.sizeUsd * 100 : 0;
}

// Porta le posizioni salvate (anche da versioni precedenti) al formato corrente.
// Le quantita DERIVATE (remainingPct, costBasisRemaining) si ricalcolano SEMPRE dai token residui:
// nessuna deriva possibile dopo un riavvio.
function normalizePosition(p) {
  const pos = Object.assign({}, p);
  pos.entryPrice = num(pos.entryPrice);
  pos.entryMid = num(pos.entryMid) || pos.entryPrice;
  // prezzo corrente non valido: si riparte dall ingresso ma il prezzo risulta NON osservato (lastPriceAt = 0),
  // quindi la marcatura resta prudente fino al primo tick reale
  const cp = posOrNull(pos.currentPrice);
  pos.currentPrice = cp !== null ? cp : pos.entryPrice;
  pos.lastPriceAt = cp !== null ? num(pos.lastPriceAt) : 0;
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
  // 0 misurato resta 0; null/assente resta null. Mai convertire un dato mancante in zero.
  pos.entryLiqUsd = nonNegOrNull(pos.entryLiqUsd);
  // LIQUIDITA: 0 e un dato reale (pool svuotata) e resta 0; null = mai misurata o non valida. Mai sostituita con quella d ingresso.
  pos.liqUsd = nonNegOrNull(pos.liqUsd);
  pos.liqKnown = pos.liqUsd !== null;
  pos.lastLiqAt = pos.liqKnown ? num(pos.lastLiqAt) : 0;
  pos.openedAt = num(pos.openedAt) || nowMs();
  pos.entryScore = num(pos.entryScore);
  pos.rentSol = num(pos.rentSol);
  pos.gasReserveSol = num(pos.gasReserveSol);
  pos.tp3 = !!pos.tp3;
  pos.tp2 = !!pos.tp2 || pos.tp3;
  pos.tp1 = !!pos.tp1 || pos.tp2;
  pos.peakMult = num(pos.peakMult);
  // identita della pool usata all ingresso (il monitor deve guardare QUELLA pool)
  pos.pairAddress = typeof pos.pairAddress === 'string' ? pos.pairAddress : '';
  pos.quoteMint = typeof pos.quoteMint === 'string' ? pos.quoteMint : '';
  pos.poolKind = typeof pos.poolKind === 'string' && pos.poolKind ? pos.poolKind : 'CPMM';
  pos.sellState = pos.sellState === 'UNSELLABLE' ? 'UNSELLABLE' : 'OK';
  pos.unsellableSince = num(pos.unsellableSince);
  pos.sellFailures = Math.max(0, Math.floor(num(pos.sellFailures)));
  pos.lastSellError = typeof pos.lastSellError === 'string' ? pos.lastSellError : '';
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

function ownKeysSafe(obj) {
  if (!obj || typeof obj !== 'object') return [];
  return Object.keys(obj).filter(function (k) {
    return k !== '__proto__' && k !== 'constructor' && k !== 'prototype';
  });
}

// Object.assign copierebbe la chiave __proto__ e sostituirebbe il prototipo dell oggetto di stato.
function safeAssign(target, src) {
  const keys = ownKeysSafe(src);
  for (let i = 0; i < keys.length; i++) target[keys[i]] = src[keys[i]];
  return target;
}

function capArray(a, n) {
  if (!Array.isArray(a)) return [];
  return a.length > n ? a.slice(0, n) : a;
}

function mergeFunnel(base, p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return base;
  const out = safeAssign(safeAssign({}, base), p);
  out.reasons = safeAssign({}, p.reasons || {});
  out.also = safeAssign({}, p.also || {});
  out.rugReasons = safeAssign({}, p.rugReasons || {});
  out.rugWarns = safeAssign({}, p.rugWarns || {});
  out.rugPendingWhy = safeAssign({}, p.rugPendingWhy || {});
  out.rugErrKinds = safeAssign({}, p.rugErrKinds || {});
  out.noPairKinds = safeAssign({}, p.noPairKinds || {});
  out.sizeReasons = safeAssign({}, p.sizeReasons || {});
  out.bySource = {};
  const src = p.bySource && typeof p.bySource === 'object' && !Array.isArray(p.bySource) ? p.bySource : {};
  ownKeysSafe(src).forEach(function (k) {
    out.bySource[k] = src[k] && typeof src[k] === 'object' ? safeAssign({}, src[k]) : {};
  });
  out.sources = safeAssign({}, p.sources || {});
  out.last = safeAssign(safeAssign({}, base.last), p.last || {});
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
        fs.renameSync(STATE_FILE, STATE_FILE + '.corrupt-' + nowMs());
      } catch (e) {
        console.error('[STORAGE] Impossibile archiviare il file corrotto:', e.message);
      }
    }
    state = createInitialState();
    saveState();
    return 'fresh';
  }

  const base = createInitialState();
  const savedStats = parsed.stats && typeof parsed.stats === 'object' && !Array.isArray(parsed.stats) ? parsed.stats : {};
  state = safeAssign(safeAssign({}, base), parsed);
  state.schema = SCHEMA_VERSION;
  state.stats = safeAssign(safeAssign({}, base.stats), savedStats);
  state.agents = safeAssign(safeAssign({}, base.agents), parsed.agents && typeof parsed.agents === 'object' ? parsed.agents : {});
  const rawPos = Array.isArray(parsed.openPositions) ? parsed.openPositions : [];
  if (rawPos.length > 50) addLog('SYSTEM Stato: troppe posizioni aperte (' + rawPos.length + '), ne tengo 50');
  state.openPositions = rawPos.slice(0, 50).map(normalizePosition);
  state.closedTrades = capArray(parsed.closedTrades, CLOSED_MAX);
  state.equityHistory = Array.isArray(parsed.equityHistory) && parsed.equityHistory.length > 0
    ? parsed.equityHistory.slice(-HIST_MAX)
    : base.equityHistory;
  state.logs = Array.isArray(parsed.logs) && parsed.logs.length > 0 ? parsed.logs.slice(0, 100) : base.logs;
  state.seenMints = parsed.seenMints && typeof parsed.seenMints === 'object' && !Array.isArray(parsed.seenMints) ? safeAssign({}, parsed.seenMints) : {};
  state.mintCooldowns = parsed.mintCooldowns && typeof parsed.mintCooldowns === 'object' && !Array.isArray(parsed.mintCooldowns) ? safeAssign({}, parsed.mintCooldowns) : {};
  state.feesPaid = num(parsed.feesPaid);
  state.slippagePaid = num(parsed.slippagePaid);
  state.rugLossPaid = num(parsed.rugLossPaid);
  state.writeOffLossPaid = num(parsed.writeOffLossPaid);
  state.hardHalt = !!parsed.hardHalt;
  state.killSwitch = !!parsed.killSwitch;
  state.lossStreakBase = num(parsed.lossStreakBase);
  state.pausedAt = num(parsed.pausedAt);
  state.rugWatch = parsed.rugWatch && typeof parsed.rugWatch === 'object' && !Array.isArray(parsed.rugWatch) ? safeAssign({}, parsed.rugWatch) : {};
  state.pauseCode = typeof parsed.pauseCode === 'string' ? parsed.pauseCode : '';
  state.baselineLog = capArray(parsed.baselineLog, 50);
  state.marketHealth = safeAssign(safeAssign({}, base.marketHealth), parsed.marketHealth && typeof parsed.marketHealth === 'object' ? parsed.marketHealth : {});
  state.gas = safeAssign(safeAssign({}, base.gas), parsed.gas && typeof parsed.gas === 'object' ? parsed.gas : {});
  state.funnel = mergeFunnel(base.funnel, parsed.funnel);
  state.recentRejects = capArray(parsed.recentRejects, REJECTS_MAX);
  state.sessionId = typeof parsed.sessionId === 'string' && parsed.sessionId ? parsed.sessionId : base.sessionId;
  state.status = parsed.status === 'PAUSED' ? 'PAUSED' : 'ACTIVE';
  state.pauseReason = typeof parsed.pauseReason === 'string' ? parsed.pauseReason : '';
  state.startEquity = num(parsed.startEquity) > 0 ? num(parsed.startEquity) : base.startEquity;
  state.availableCash = num(parsed.availableCash);
  state.peakEquity = num(parsed.peakEquity) > 0 ? num(parsed.peakEquity) : state.startEquity;
  state.dayStartEquity = num(parsed.dayStartEquity);
  state.dayStartAt = num(parsed.dayStartAt);
  state.sizerBlockCode = typeof parsed.sizerBlockCode === 'string' ? parsed.sizerBlockCode : '';
  state.lastSizerReject = parsed.lastSizerReject && typeof parsed.lastSizerReject === 'object' ? parsed.lastSizerReject : null;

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
    state.dayStartAt = nowMs();
  }
  if (num(parsed.schema) < SCHEMA_VERSION) {
    addLog('SYSTEM MIGRAZIONE stato schema ' + num(parsed.schema) + ' -> ' + SCHEMA_VERSION + ' (nuovi campi con valori prudenti)');
    auditLog('state-migration', { from: num(parsed.schema), to: SCHEMA_VERSION });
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
  return fromBackup ? 'backup' : 'loaded';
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
  'gecko': 4000,
  'jup-tokens': 2500,
  'ds-monitor': 400,
  'ds-entry': 1200,
  'solana-rpc': 250
};

function netState(key) {
  if (!netStats[key]) {
    netStats[key] = {
      until: 0, fails: 0, rlStreak: 0, nextSlot: 0, calls: 0, ok: 0, err: 0, rl: 0, lastOkAt: 0,
      // v3.2.0: telemetria che distingue le cause (429 reali, attese locali, 5xx, timeout, auth) e il ritmo locale delle richieste
      skipped: 0, s4xx: 0, s5xx: 0, timeouts: 0, auth: 0, lastStatus: 0, lastRetryAfterMs: 0, retryAfterSeen: 0,
      stamps: [], rlRpm: [], lastRlAt: 0
    };
  }
  return netStats[key];
}

// Limiti DOCUMENTATI (richieste/minuto) degli endpoint usati. Fonti ufficiali consultate il 2026-12-06:
//  - DexScreener (docs.dexscreener.com/api/reference): profili/boost 60 rpm; pairs/tokens/search 300 rpm
//  - GeckoTerminal keyless (docs.coingecko.com, Keyless Public API): circa 10 chiamate/min, pool IP condiviso e dinamico
// Jupiter e RugCheck: limiti non verificati con una fonte ufficiale (campo assente).
const DOC_LIMITS_RPM = { 'ds-profiles': 60, 'ds-boosts': 60, 'ds-boosts-top': 60, 'ds-tokens': 300, 'ds-pairs': 300, 'ds-monitor': 300, 'ds-entry': 300, 'gecko': 10 };
const HOST_OF_KEY = {
  'ds-profiles': 'dexscreener', 'ds-boosts': 'dexscreener', 'ds-tokens': 'dexscreener', 'ds-pairs': 'dexscreener', 'ds-monitor': 'dexscreener', 'ds-entry': 'dexscreener',
  'gecko': 'geckoterminal', 'jupiter': 'jupiter', 'jup-tokens': 'jupiter', 'rugcheck': 'rugcheck', 'solana-rpc': 'solana-rpc', 'telegram': 'telegram'
};
// richieste contemporanee massime per HOST (isolamento dei guasti e rispetto dei limiti condivisi)
const HOST_MAX_CONCURRENT = { dexscreener: 3, geckoterminal: 1, jupiter: 2, rugcheck: 2, 'solana-rpc': 2, telegram: 2 };
const hostState = {};

function hostSlot(host) {
  if (!hostState[host]) hostState[host] = { active: 0 };
  return hostState[host];
}

// Attende uno slot di concorrenza sull host; a coda piena (attesa eccessiva) rinuncia come un cooldown locale
async function acquireHost(host, key) {
  const hs = hostSlot(host);
  const max = HOST_MAX_CONCURRENT[host] || 4;
  let waited = 0;
  while (hs.active >= max) {
    if (waited >= 6000) throw makeNetError('coda host ' + host + ' piena', { code: 'COOLDOWN', endpoint: key });
    await sleepFn(50);
    waited += 50;
  }
  hs.active++;
}

function releaseHost(host) {
  const hs = hostSlot(host);
  hs.active = Math.max(0, hs.active - 1);
}

// richieste inviate nell ultimo minuto (ritmo LOCALE) e aggiornamento della finestra
function localRpm(st, now) {
  const cutoff = now - 60000;
  while (st.stamps.length > 0 && st.stamps[0] < cutoff) st.stamps.shift();
  return st.stamps.length;
}

function endpointKey(url) {
  if (url.indexOf('/tokens/v2/') >= 0) return 'jup-tokens';
  if (url.indexOf(JUPITER_PRICE_URL) === 0 || url.indexOf('jup.ag') >= 0) return 'jupiter';
  if (url.indexOf('token-boosts') >= 0) return 'ds-boosts';
  if (url.indexOf('token-profiles') >= 0) return 'ds-profiles';
  if (url.indexOf('/latest/dex/tokens/') >= 0 || url.indexOf('/tokens/v1/') >= 0) return 'ds-tokens';
  if (url.indexOf('/latest/dex/pairs/') >= 0) return 'ds-pairs';
  if (url.indexOf('rugcheck.xyz') >= 0) return 'rugcheck';
  if (url.indexOf('api.telegram.org') >= 0) return 'telegram';
  if (url.indexOf('geckoterminal.com') >= 0 || url.indexOf('api.coingecko.com') >= 0) return 'gecko';
  return 'other';
}

function setCooldown(key, ms) {
  const until = nowMs() + ms;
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
  const now = nowMs();
  if (now - (errorLogAt[key] || 0) < 60000) return;
  errorLogAt[key] = now;
  const why = err && err.name === 'AbortError' ? 'timeout' : (err && err.message ? err.message : 'errore');
  addLog('SYSTEM Sorgente ' + key + ' non disponibile (' + why + ')');
}

function noteRateLimit(key, waitMs) {
  const now = nowMs();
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
  return Number.isFinite(when) ? clamp(when - nowMs(), 0, RATE_LIMIT_MAX_COOLDOWN_MS) : 0;
}

// Cooldown 429 per endpoint. DexScreener ammette 300 richieste al minuto sugli endpoint dei token e il bot ne fa circa 2:
// i 429 sono transitori (egress condiviso), quindi blackout lunghi fanno solo danni; il monitor ha un canale a parte.
const RL_BASE_BY_KEY = { 'ds-tokens': 8000, 'ds-monitor': 5000 };
const RL_MAX_BY_KEY = { 'ds-tokens': 60000, 'ds-monitor': 20000 };

function backoff429(streak, key) {
  const base = RL_BASE_BY_KEY[key] || RATE_LIMIT_COOLDOWN_MS;
  const cap = RL_MAX_BY_KEY[key] || RATE_LIMIT_MAX_COOLDOWN_MS;
  const ms = Math.min(cap, base * Math.pow(2, Math.max(0, streak - 1)));
  return Math.round(ms * (0.85 + Math.random() * 0.3));
}

// Spaziatura tra chiamate allo stesso endpoint (le chiamate concorrenti si mettono in coda)
async function waitSlot(key, st) {
  const gap = ENDPOINT_GAP_MS[key] || 0;
  if (gap <= 0) return;
  const now = nowMs();
  const slot = Math.max(now, st.nextSlot || 0);
  // la coda massima scala con la cadenza: con gap lunghi (gecko 4s) devono poter attendere almeno 2 chiamate
  const maxWait = Math.max(MAX_QUEUE_WAIT_MS, gap * 2);
  if (slot - now > maxWait) {
    throw makeNetError('coda ' + key + ' piena', { code: 'COOLDOWN', endpoint: key });
  }
  st.nextSlot = slot + gap;
  if (slot > now) await sleepFn(slot - now);
}

function cooldownError(key, until) {
  return makeNetError('cooldown ' + key + ' ancora ' + Math.ceil((until - nowMs()) / 1000) + 's', { code: 'COOLDOWN', endpoint: key });
}

// Legge il corpo con un tetto e lo consuma sempre (anche gli errori). Una risposta enorme o un 429
// non deve lasciare lo stream aperto ne far crescere la memoria senza limite.
async function readBodyLimited(res, maxBytes) {
  const cap = maxBytes || MAX_RESPONSE_BYTES;
  let declared = null;
  try {
    declared = numOrNull(res.headers && res.headers.get ? res.headers.get('content-length') : null);
  } catch (e) {
    declared = null;
  }
  if (declared !== null && declared > cap) {
    try { if (res.body && typeof res.body.cancel === 'function') await res.body.cancel(); } catch (e2) { /* best effort */ }
    throw makeNetError('risposta troppo grande', { code: 'TOO_BIG' });
  }
  if (!res.body || typeof res.body.getReader !== 'function') {
    const text = await res.text();
    if (text.length > cap) throw makeNetError('risposta troppo grande', { code: 'TOO_BIG' });
    return text;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const step = await reader.read();
      if (step.done) break;
      const n = step.value ? step.value.byteLength : 0;
      total += n;
      if (total > cap) throw makeNetError('risposta troppo grande', { code: 'TOO_BIG' });
      if (n) chunks.push(Buffer.from(step.value));
    }
  } finally {
    try { reader.releaseLock(); } catch (e3) { /* gia rilasciato */ }
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function fetchJson(url, timeoutMs, extraHeaders, opts) {
  const o = opts || {};
  const key = o.key || endpointKey(url);
  const st = netState(key);
  const host = HOST_OF_KEY[key] || 'other';
  const maxRetries = Math.max(0, Math.floor(num(o.retries)));
  for (let attempt = 0; ; attempt++) {
    if ((st.until || 0) > nowMs()) {
      st.skipped++;
      throw cooldownError(key, st.until);
    }
    await waitSlot(key, st);
    if ((st.until || 0) > nowMs()) {
      st.skipped++;
      throw cooldownError(key, st.until);
    }
    await acquireHost(host, key);
    st.calls++;
    const sentAt = nowMs();
    st.stamps.push(sentAt);
    const controller = new AbortController();
    const timer = setTimeout(function () { controller.abort(); }, timeoutMs || 8000);
    try {
      const headers = Object.assign({ 'Accept': 'application/json', 'User-Agent': 'GeminiBot/' + VERSION }, extraHeaders || {});
      const init = { signal: controller.signal, headers: headers };
      if (o.method === 'POST') {
        init.method = 'POST';
        init.body = typeof o.body === 'string' ? o.body : JSON.stringify(o.body || {});
        init.headers = Object.assign({ 'Content-Type': 'application/json' }, headers);
      }
      const res = await fetch(url, init);
      st.lastStatus = res.status;
      const raw = await readBodyLimited(res, MAX_RESPONSE_BYTES);
      if (res.status === 429) {
        st.rl++;
        st.rlStreak++;
        // ritmo LOCALE al momento del 429: serve a capire se il limite e stato superato dal bot o da un limite esterno/condiviso
        st.rlRpm.push(localRpm(st, sentAt));
        if (st.rlRpm.length > 30) st.rlRpm.shift();
        st.lastRlAt = sentAt;
        const ra = retryAfterMs(res);
        st.lastRetryAfterMs = ra;
        if (ra > 0) st.retryAfterSeen++;
        const wait = ra || backoff429(st.rlStreak, key);
        setCooldown(key, wait);
        noteRateLimit(key, wait);
        throw makeNetError('HTTP 429 ' + key, { status: 429, endpoint: key });
      }
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) st.auth++;
        else if (res.status >= 500) st.s5xx++;
        else st.s4xx++;
        throw makeNetError('HTTP ' + res.status + ' ' + key, { status: res.status, endpoint: key });
      }
      let data;
      try {
        data = raw ? JSON.parse(raw) : null;
      } catch (eParse) {
        throw makeNetError('JSON non valido ' + key, { endpoint: key, code: 'BAD_JSON' });
      }
      st.ok++;
      st.fails = 0;
      st.rlStreak = 0;
      st.lastOkAt = nowMs();
      return data;
    } catch (err) {
      if (err && (err.code === 'COOLDOWN' || err.code === 'TOO_BIG' || err.code === 'BAD_JSON' || err.status === 429)) throw err;
      st.err++;
      if (err && err.name === 'AbortError') st.timeouts++;
      const status = err && err.status !== undefined ? err.status : undefined;
      const endpointFault = status === undefined || status >= 500 || status === 401 || status === 403;
      if (endpointFault) st.fails++;
      const retryable = status === undefined || status >= 500;
      if (retryable && attempt < maxRetries) {
        await sleepFn(Math.round(250 * Math.pow(2, attempt) * (0.7 + Math.random() * 0.6)));
        continue;
      }
      if (endpointFault && st.fails >= 4) setCooldown(key, Math.min(60000, 2000 * Math.pow(2, st.fails - 4)));
      throw err;
    } finally {
      clearTimeout(timer);
      releaseHost(host);
    }
  }
}

// Telemetria di rete per sorgente: contatori separati per causa e indicazione sull origine dei 429 (non una prova)
function networkTelemetry() {
  const out = {};
  const now = nowMs();
  Object.keys(netStats).forEach(function (k) {
    const st = netStats[k];
    const doc = DOC_LIMITS_RPM[k];
    let maxRlRpm = 0;
    for (let i = 0; i < st.rlRpm.length; i++) if (st.rlRpm[i] > maxRlRpm) maxRlRpm = st.rlRpm[i];
    let verdict = '';
    if (st.rl > 0 && doc) {
      verdict = maxRlRpm < doc * 0.5
        ? 'indicazione: 429 ricevuti con ritmo locale (max ' + maxRlRpm + '/min) sotto la meta del limite documentato (' + doc + '/min): probabile limite condiviso o dinamico lato provider'
        : 'indicazione: il ritmo locale al momento dei 429 (max ' + maxRlRpm + '/min) era vicino al limite documentato (' + doc + '/min)';
    } else if (st.rl > 0) {
      verdict = 'limite documentato non verificato: ritmo locale max ' + maxRlRpm + '/min al momento dei 429';
    }
    out[k] = {
      calls: st.calls, ok: st.ok, err: st.err, rl429: st.rl, cooldownMs: Math.max(0, (st.until || 0) - now),
      skippedLocal: st.skipped, s4xx: st.s4xx, s5xx: st.s5xx, timeouts: st.timeouts, auth: st.auth,
      lastStatus: st.lastStatus, retryAfterSeen: st.retryAfterSeen, localRpm: localRpm(st, now),
      docRpm: doc === undefined ? null : doc, maxLocalRpmAt429: maxRlRpm, verdict429: verdict
    };
  });
  return out;
}

// ============================================================================
// SORGENTI DI MERCATO: DexScreener, Jupiter, GeckoTerminal
// ============================================================================
function pairLiq(p) {
  return num(p && p.liquidity && p.liquidity.usd);
}

// Mappa mint -> miglior coppia Solana (maggiore liquidita) da DexScreener.
// Endpoint principale /latest/dex/tokens, fallback automatico su /tokens/v1/solana.
function pairQuoteMint(p) {
  return p && p.quoteToken && typeof p.quoteToken.address === 'string' ? p.quoteToken.address : '';
}

// Una coppia e UTILIZZABILE se ha quote ammesso, liquidita e prezzo positivi e un indirizzo di pool
function pairUsable(p) {
  return !!p && QUOTE_OK[pairQuoteMint(p)] === 1 && pairLiq(p) > 0 && posOrNull(p.priceUsd) !== null &&
    typeof p.pairAddress === 'string' && p.pairAddress.length > 0;
}

// Per ogni mint si sceglie la migliore coppia UTILIZZABILE (quote ammesso, liquidita e prezzo validi);
// solo se non ne esiste nessuna si ritorna la coppia piu liquida, cosi i gate riportano il motivo reale dello scarto.
async function dsTokens(mints, netKey) {
  const all = new Map();
  for (let i = 0; i < mints.length; i += 30) {
    const chunk = mints.slice(i, i + 30);
    const urls = [
      'https://api.dexscreener.com/latest/dex/tokens/' + chunk.join(','),
      'https://api.dexscreener.com/tokens/v1/solana/' + chunk.join(',')
    ];
    let pairs = null;
    let lastErr = null;
    let endpoint = '';
    let received = 0;
    for (let u = 0; u < urls.length && pairs === null; u++) {
      try {
        const data = await fetchJson(urls[u], 9000, null, { retries: u === 0 ? 1 : 0, key: netKey });
        endpoint = u === 0 ? 'latest/dex/tokens' : 'tokens/v1';
        received = nowMs();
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
      p._receivedAt = received;
      p._endpoint = endpoint;
      if (!all.has(addr)) all.set(addr, []);
      all.get(addr).push(p);
    }
  }
  const best = new Map();
  all.forEach(function (list, addr) {
    let pick = null;
    let pickUsable = false;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      const usable = pairUsable(p);
      if (!pick || (usable && !pickUsable) || (usable === pickUsable && pairLiq(p) > pairLiq(pick))) {
        pick = p;
        pickUsable = usable;
      }
    }
    if (pick) {
      pick._candidates = list.length;
      pick._usable = pickUsable;
      best.set(addr, pick);
    }
  });
  return best;
}

// Dati di POOL specifiche (indirizzo di coppia): serve a monitorare sempre la stessa pool dell ingresso.
// Ritorna Map pairAddress -> pair. Fino a 30 indirizzi per richiesta (limite DexScreener 300 richieste/minuto).
async function dsPairs(pairAddrs, netKey) {
  const out = new Map();
  const list = [];
  for (let i = 0; i < pairAddrs.length; i++) {
    if (typeof pairAddrs[i] === 'string' && pairAddrs[i].length > 0 && list.indexOf(pairAddrs[i]) < 0) list.push(pairAddrs[i]);
  }
  for (let i = 0; i < list.length; i += 30) {
    const chunk = list.slice(i, i + 30);
    const data = await fetchJson('https://api.dexscreener.com/latest/dex/pairs/solana/' + chunk.join(','), 9000, null, { retries: 1, key: netKey || 'ds-pairs' });
    let pairs = [];
    if (data && Array.isArray(data.pairs)) pairs = data.pairs;
    else if (Array.isArray(data)) pairs = data;
    else if (data && data.pair && typeof data.pair === 'object') pairs = [data.pair];
    for (let k = 0; k < pairs.length; k++) {
      const p = pairs[k];
      if (p && p.chainId === 'solana' && typeof p.pairAddress === 'string' && chunk.indexOf(p.pairAddress) >= 0) {
        p._receivedAt = nowMs();
        p._endpoint = 'latest/dex/pairs';
        out.set(p.pairAddress, p);
      }
    }
  }
  return out;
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
    solPriceAt = nowMs();
  }
}

function getSolUsd() {
  return solPriceUsd > 0 ? solPriceUsd : SOL_PRICE_FALLBACK_USD;
}

async function refreshSolPriceIfStale() {
  if (nowMs() - solPriceAt < SOL_PRICE_MAX_AGE_MS) return;
  // Jupiter per primo (nessun 429 osservato); DexScreener solo come ripiego
  try {
    const jp = await jupiterPrices([SOL_MINT]);
    if (jp.has(SOL_MINT)) {
      setSolPrice(jp.get(SOL_MINT));
      return;
    }
  } catch (err) {
    noteSourceError('jupiter', err);
  }
  try {
    const m = await dsTokens([SOL_MINT]);
    const p = m.get(SOL_MINT);
    if (p) setSolPrice(parseFloat(p.priceUsd));
  } catch (err) {
    noteSourceError('dexscreener', err);
  }
}

// Header per GeckoTerminal: con chiave Demo CoinGecko si usa x-cg-demo-api-key, altrimenti la versione API pubblica
function gtHeaders() {
  if (CG_API_KEY) return { 'Accept': 'application/json', 'x-cg-demo-api-key': CG_API_KEY };
  return { 'Accept': 'application/json;version=20230302' };
}

// Statistiche wallet unici (5m) da GeckoTerminal per un gruppo di pool: Map pool -> {buyers, sellers, ...}
async function gtPoolStats(poolAddrs) {
  const out = new Map();
  if (poolAddrs.length === 0) return out;
  const data = await fetchJson(GT_MULTI_URL + poolAddrs.join(','), 8000, gtHeaders());
  const list = data && Array.isArray(data.data) ? data.data : [];
  for (let i = 0; i < list.length; i++) {
    const attrs = list[i] && list[i].attributes ? list[i].attributes : {};
    const tx = attrs.transactions && attrs.transactions.m5 ? attrs.transactions.m5 : null;
    if (!attrs.address || !tx) continue;
    out.set(String(attrs.address), {
      buyers: numOrNull(tx.buyers),
      sellers: numOrNull(tx.sellers),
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
// Dati di mercato per il monitor, con PROVENIENZA e FRESCHEZZA di ogni lettura:
//  - prezzo: Jupiter (primario) e, se disponibile, prezzo della POOL specifica (DexScreener pair) per il controllo di coerenza
//  - liquidita: SOLO della pool specifica dell ingresso (pairsByMint), mai di una coppia diversa scelta in automatico
// Il Map ritornato ha una proprieta .meta con lo stato delle fonti (per distinguere un blackout globale
// dall assenza di quotazione di un singolo token).
async function fetchMonitorData(mints, forceLiq, pairsByMint) {
  if (marketFeed && typeof marketFeed.monitorData === 'function') return marketFeed.monitorData(mints, forceLiq, pairsByMint || {});
  const now = nowMs();
  const result = new Map();
  const meta = { jupOk: false, jupAlive: false, dsQueried: false, dsOk: null, dsAlive: false, jupError: '', dsError: '' };
  result.meta = meta;
  const pbm = pairsByMint && typeof pairsByMint === 'object' ? pairsByMint : {};
  let jup = new Map();
  const ids = mints.slice();
  // SOL e il canarino di vitalita del provider (e fornisce il prezzo SOL/USD)
  if (ids.indexOf(SOL_MINT) < 0) ids.push(SOL_MINT);
  try {
    jup = await jupiterPrices(ids);
    meta.jupOk = true;
    meta.jupAlive = jup.has(SOL_MINT) || jup.size > 0;
  } catch (err) {
    noteSourceError('jupiter', err);
    meta.jupError = err && err.message ? String(err.message).slice(0, 80) : 'errore';
  }
  if (jup.has(SOL_MINT)) setSolPrice(jup.get(SOL_MINT));
  jup.forEach(function (price, mint) {
    if (mint !== SOL_MINT) {
      result.set(mint, { price: price, source: 'jupiter', priceAt: now, liq: null, liqAt: 0, liqSource: '', pairAddress: pbm[mint] || '', dsPrice: null, divergencePct: null, quality: 'OK' });
    }
  });

  const missing = mints.filter(function (m) { return !jup.has(m); });
  const liqDue = now - lastLiqCheckAt >= LIQ_CHECK_INTERVAL_MS || (!!forceLiq && now - lastDsForceAt >= DS_FORCE_MIN_GAP_MS);
  const fallbackDue = missing.length > 0 && now - lastDsFallbackAt >= DS_FALLBACK_MIN_GAP_MS;
  if ((fallbackDue || liqDue) && mints.length > 0) {
    if (fallbackDue) lastDsFallbackAt = now;
    if (forceLiq) lastDsForceAt = now;
    meta.dsQueried = true;
    try {
      // pool specifiche (indirizzo noto) e, solo per posizioni senza indirizzo (stato legacy), la migliore coppia del token
      const withPair = [];
      const withoutPair = [];
      for (let i = 0; i < mints.length; i++) {
        if (pbm[mints[i]]) withPair.push(mints[i]);
        else withoutPair.push(mints[i]);
      }
      const byAddr = withPair.length > 0 ? await dsPairs(withPair.map(function (m) { return pbm[m]; }), 'ds-monitor') : new Map();
      const byMint = withoutPair.length > 0 ? await dsTokens(withoutPair, 'ds-monitor') : new Map();
      meta.dsOk = true;
      lastLiqCheckAt = now;
      let any = 0;
      for (let i = 0; i < mints.length; i++) {
        const mint = mints[i];
        const p = pbm[mint] ? byAddr.get(pbm[mint]) : byMint.get(mint);
        if (!p) continue;
        // coerenza pool/token: la pool deve avere il token monitorato come base
        if (p.baseToken && p.baseToken.address && p.baseToken.address !== mint) continue;
        any++;
        const dsPrice = posOrNull(p.priceUsd);
        // liquidita assente nel dato = sconosciuta (null): un valore 0 reale indica invece pool svuotata
        const liqKnown = !!p.liquidity && p.liquidity.usd !== undefined && p.liquidity.usd !== null && nonNegOrNull(p.liquidity.usd) !== null;
        const liq = liqKnown ? pairLiq(p) : null;
        const cur = result.get(mint);
        if (cur) {
          cur.liq = liq;
          cur.liqAt = liq !== null ? now : 0;
          cur.liqSource = 'dexscreener';
          cur.pairAddress = p.pairAddress || cur.pairAddress;
          cur.dsPrice = dsPrice;
          if (dsPrice !== null) {
            cur.divergencePct = Math.abs(cur.price / dsPrice - 1) * 100;
            if (cur.divergencePct > MONITOR_MAX_DIVERGENCE_PCT) {
              // fonti discordanti: per le uscite si adotta il prezzo PIU BASSO (prudenza) e si segnala la qualita
              cur.quality = 'DIVERGENT';
              if (dsPrice < cur.price) {
                cur.price = dsPrice;
                cur.source = 'dexscreener-pair(divergente)';
              }
            }
          }
        } else if (dsPrice !== null) {
          result.set(mint, { price: dsPrice, source: 'dexscreener-pair', priceAt: now, liq: liq, liqAt: liq !== null ? now : 0, liqSource: 'dexscreener', pairAddress: p.pairAddress || '', dsPrice: dsPrice, divergencePct: null, quality: 'OK' });
        }
      }
      meta.dsAlive = any > 0;
    } catch (err) {
      meta.dsOk = false;
      meta.dsError = err && err.message ? String(err.message).slice(0, 80) : 'errore';
      noteSourceError('dexscreener', err);
    }
  }
  return result;
}

// Stato di salute dei dati di mercato. Distingue il BLACKOUT GLOBALE (nessun provider risponde con dati)
// dall assenza di quotazione di un singolo token (provider vivi). Durante il blackout:
//  - nuovi ingressi bloccati (anche per MARKET_RECOVERY_MS dopo il ripristino)
//  - allarme Telegram e audit
//  - posizioni marcate con prezzo non aggiornato; la protezione NO-BID NON vende a prezzi inesistenti
function assessMarketHealth(data, now, opts) {
  const idle = !!(opts && opts.idle);
  const meta = data && data.meta ? data.meta : { jupAlive: !!(data && data.size > 0), dsQueried: false, dsOk: null, dsAlive: false };
  const mh = state.marketHealth;
  const anyData = !!(data && data.size > 0);
  const providersAlive = !!(meta.jupAlive || meta.dsAlive || anyData);
  // un provider e dichiarato morto solo con evidenza: errore esplicito oppure DS interrogato senza esito
  const dsFailed = meta.dsQueried && !meta.dsAlive;
  const jupFailed = !meta.jupOk || !meta.jupAlive;
  if (idle && !providersAlive) {
    // a riposo (nessuna posizione aperta) la sonda e solo informativa: gli ingressi hanno comunque la verifica del prezzo fresco
    mh.degraded = ['jupiter'];
    return { globalOutage: false, providersAlive: false, state: mh.state };
  }
  if (!providersAlive) {
    mh.badTicks = num(mh.badTicks) + 1;
    const confirmed = dsFailed || mh.badTicks >= 2;
    if (confirmed && mh.state !== 'OUTAGE') {
      mh.state = 'OUTAGE';
      mh.since = now;
      mh.reason = 'nessun provider di prezzo risponde (Jupiter: ' + (meta.jupError || 'nessun dato') + ', DexScreener: ' + (meta.dsError || 'nessun dato') + ')';
      mh.alertedAt = now;
      addLog('SYSTEM DATI DI MERCATO NON DISPONIBILI: ' + mh.reason + '. Nuovi ingressi bloccati, posizioni con prezzo non aggiornato.');
      sendTelegramMessage('ALLARME DATI DI MERCATO' + NL + mh.reason + NL + 'Nuovi ingressi bloccati. Le posizioni aperte risultano con prezzo NON aggiornato e NON liquidabile finche le fonti non tornano.');
      auditLog('market-outage-start', { reason: mh.reason, openPositions: state.openPositions.length });
    } else if (mh.state === 'OUTAGE' && state.openPositions.length > 0 && now - num(mh.alertedAt) >= OUTAGE_REALERT_MS) {
      mh.alertedAt = now;
      sendTelegramMessage('DATI DI MERCATO ANCORA ASSENTI da ' + Math.round((now - num(mh.since)) / 60000) + ' min' + NL + 'Posizioni aperte: ' + state.openPositions.length + ' (prezzo non aggiornato).');
    }
  } else {
    mh.badTicks = 0;
    mh.lastOkAt = now;
    if (mh.state === 'OUTAGE') {
      mh.state = 'RECOVERING';
      mh.recoverFrom = now;
      addLog('SYSTEM Dati di mercato ripristinati dopo ' + Math.round((now - num(mh.since)) / 1000) + 's: ingressi ancora sospesi per ' + Math.round(MARKET_RECOVERY_MS / 1000) + 's');
      auditLog('market-outage-end', { durationMs: now - num(mh.since) });
    } else if (mh.state === 'RECOVERING' && now - num(mh.recoverFrom) >= MARKET_RECOVERY_MS) {
      mh.state = 'OK';
      mh.since = now;
      mh.reason = '';
    }
  }
  mh.degraded = [];
  if (providersAlive && jupFailed) mh.degraded.push('jupiter');
  if (providersAlive && dsFailed) mh.degraded.push('dexscreener');
  return { globalOutage: !providersAlive && mh.state === 'OUTAGE', providersAlive: providersAlive, state: mh.state };
}

// Motivo per cui un NUOVO ingresso e vietato in questo momento ('' = consentito)
function entryBlockReason() {
  if (state.killSwitch) return 'KILL SWITCH attivo: nessun nuovo ingresso';
  if (state.hardHalt) return 'HARD FLOOR attivo: nessun nuovo ingresso';
  if (state.status !== 'ACTIVE') return 'bot in pausa' + (state.pauseReason ? ' (' + state.pauseReason + ')' : '');
  if (MAX_FEE_DRAG_PCT > 0 && num(state.startEquity) > 0 && num(state.feesPaid) / state.startEquity * 100 > MAX_FEE_DRAG_PCT) {
    return 'fee cumulate ' + (num(state.feesPaid) / state.startEquity * 100).toFixed(1) + '% del capitale iniziale (> ' + MAX_FEE_DRAG_PCT + '%)';
  }
  const mh = state.marketHealth || {};
  if (mh.state === 'OUTAGE') return 'dati di mercato non disponibili: ' + (mh.reason || 'blackout dei provider');
  if (mh.state === 'RECOVERING') return 'dati di mercato appena ripristinati: attesa di stabilita';
  return '';
}

// Stato del dato di una posizione (per dashboard e diagnostica)
function positionDataState(pos, rt, now, globalOutage) {
  if (pos.sellState === 'UNSELLABLE') return 'UNSELLABLE';
  if (pos.liqUsd === 0 && num(pos.lastLiqAt) > 0) return 'POOL_EMPTY';
  if (globalOutage) return 'PROVIDER_OUTAGE';
  if (rt && num(rt.missSince) > 0) return 'NO_QUOTE';
  if (isPriceStale(pos, now)) return 'STALE_PRICE';
  return 'FRESH';
}

// Prezzo di ingresso FRESCO e VERIFICATO. Mai un dato vecchio: se nessuna fonte risponde l ingresso e rifiutato.
// Fonti: Jupiter (token) e DexScreener sulla POOL esatta del segnale. Se entrambe rispondono devono concordare;
// il mid usato e il piu ALTO dei due (prudenza per un acquisto).
async function freshEntryPrice(c) {
  if (marketFeed && typeof marketFeed.entryPrice === 'function') return marketFeed.entryPrice(c);
  const out = {
    ok: false, price: null, source: '', at: 0, reason: '', jup: null, ds: null, dsLiq: null, divergencePct: null,
    dsPair: '', dsFdv: null, dsMarketCap: null, dsAt: 0, liqSource: 'dexscreener /latest/dex/pairs'
  };
  const jobs = [];
  jobs.push(jupiterPrices([c.mint]).then(function (m) {
    return { k: 'jup', v: posOrNull(m.get(c.mint)) };
  }).catch(function (e) {
    noteSourceError('jupiter', e);
    return { k: 'jup', v: null };
  }));
  if (c.pairAddress) {
    jobs.push(dsPairs([c.pairAddress], 'ds-entry').then(function (m) {
      const p = m.get(c.pairAddress);
      if (!p) return { k: 'ds', v: null };
      if (p.baseToken && p.baseToken.address && p.baseToken.address !== c.mint) return { k: 'ds', v: null, mismatch: true };
      const liq = p.liquidity && p.liquidity.usd !== undefined && p.liquidity.usd !== null ? nonNegOrNull(p.liquidity.usd) : null;
      return { k: 'ds', v: posOrNull(p.priceUsd), liq: liq, pair: p.pairAddress || '', fdv: posOrNull(p.fdv), mcap: posOrNull(p.marketCap), at: num(p._receivedAt) || nowMs() };
    }).catch(function (e) {
      noteSourceError('dexscreener', e);
      return { k: 'ds', v: null };
    }));
  }
  const res = await Promise.all(jobs);
  for (let i = 0; i < res.length; i++) {
    if (res[i].k === 'jup') out.jup = res[i].v;
    if (res[i].k === 'ds') {
      out.ds = res[i].v;
      out.dsLiq = res[i].liq !== undefined ? res[i].liq : null;
      out.dsPair = res[i].pair || '';
      out.dsFdv = res[i].fdv || null;
      out.dsMarketCap = res[i].mcap || null;
      out.dsAt = res[i].at || 0;
      if (res[i].mismatch) {
        out.reason = 'la pool del segnale non appartiene al token';
        return out;
      }
    }
  }
  if (out.jup === null && out.ds === null) {
    out.reason = 'nessuna fonte ha restituito un prezzo valido (>0)';
    return out;
  }
  if (ENTRY_REQUIRE_TWO_SOURCES && (out.jup === null || out.ds === null)) {
    out.reason = 'e richiesto il prezzo di due fonti indipendenti';
    return out;
  }
  if (out.jup !== null && out.ds !== null) {
    out.divergencePct = Math.abs(out.jup / out.ds - 1) * 100;
    if (out.divergencePct > ENTRY_MAX_SOURCE_DIVERGENCE_PCT) {
      out.reason = 'fonti discordanti: Jupiter e DexScreener differiscono del ' + out.divergencePct.toFixed(1) + '% (> ' + ENTRY_MAX_SOURCE_DIVERGENCE_PCT + '%)';
      return out;
    }
  }
  out.price = Math.max(out.jup !== null ? out.jup : 0, out.ds !== null ? out.ds : 0);
  out.source = out.jup !== null && out.ds !== null ? 'jupiter+dexscreener-pair' : (out.jup !== null ? 'jupiter' : 'dexscreener-pair');
  out.at = nowMs();
  out.ok = true;
  return out;
}

// ============================================================================
// TELEMETRIA: funnel degli scarti, scarti recenti, metriche da quant
// ============================================================================
const CODE_INFO = {
  PRICE: 'prezzo mancante o non valido',
  QUOTE: 'quote token non ammesso',
  POOL: 'indirizzo della pool non disponibile',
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
  DATA: 'dato necessario a un gate non disponibile (attesa, non e un rug)',
  SCORE: 'punteggio sotto MIN_ENTRY_SCORE',
  RUG: 'bloccato da RugCheck',
  GAS: 'saldo SOL gas insufficiente',
  SIZE: 'cassa o size insufficiente',
  EXEC: 'esecuzione rifiutata o fallita'
};

function pushReject(ticker, mint, code, reason) {
  state.recentRejects.unshift({ t: nowMs(), ticker: ticker, mint: mint, code: code, reason: String(reason).slice(0, 160) });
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
  // i contatori sono DISGIUNTI: controllati = con coppia (valutati) + senza coppia. Non sono un rapporto numeratore/denominatore.
  lines.push('Controllati ' + num(f.checked) + ' = con coppia ' + f.evaluated + ' (token unici ' + num(f.uniqueEvaluated) + ', rivalutazioni ' + num(f.reevaluations) + ') + senza coppia ' + f.noPair);
  lines.push('Gate ok ' + f.passedGates + ' | score ok ' + f.passedScore + ' | ingressi ' + f.entries + ' | mint visti ' + num(f.sightings) + ' (nuovi ' + num(f.discovered) + ')');
  const npk = f.noPairKinds || {};
  if (f.noPair > 0 || Object.keys(npk).length > 0) {
    lines.push('Senza coppia: ' + joinTop(npk, 4) + ' | saltati per attesa ' + num(f.noPairSkipped));
  }
  lines.push('Scarto principale (primo gate fallito):');
  const top = topEntries(f.reasons, 8);
  if (top.length === 0) lines.push(' nessuno scarto registrato');
  for (let i = 0; i < top.length; i++) {
    lines.push(' ' + top[i][0] + ' ' + top[i][1] + ' - ' + (CODE_INFO[top[i][0]] || ''));
  }
  lines.push('Gate falliti anche in concorso: ' + joinTop(f.also, 8));
  lines.push('RugCheck: controlli ' + f.rugChecked + ' | pass ' + f.rugPass + ' | blocchi ' + f.rugBlock +
    ' | pending ' + f.rugPending + ' (token unici ' + num(f.rugPendingUnique) + ', scaduti ' + num(f.rugPendingExpired) + ') | errori ' + f.rugError);
  if (num(f.rugPending) > 0) lines.push('Pending per motivo: ' + joinTop(f.rugPendingWhy || {}, 6));
  if (num(f.rugError) > 0) lines.push('Errori per tipo: ' + joinTop(f.rugErrKinds || {}, 5));
  if (num(f.rugPendingResolved) > 0) lines.push('Pending risolti ' + f.rugPendingResolved + ' (attesa media ' + Math.round(num(f.rugPendingWaitMs) / Math.max(1, f.rugPendingResolved) / 1000) + 's)');
  lines.push('Motivi fatali RugCheck: ' + joinTop(f.rugReasons, 6));
  lines.push('Warning RugCheck: ' + joinTop(f.rugWarns, 6));
  if (num(f.rugDeferred) > 0) lines.push('Rinviati per limite verifiche RugCheck: ' + f.rugDeferred);
  if (Object.keys(f.sizeReasons || {}).length > 0) lines.push('Rifiuti sizer per codice: ' + joinTop(f.sizeReasons, 6));
  const srcKeys = Object.keys(f.sources);
  if (srcKeys.length > 0) {
    lines.push('Sorgenti discovery:');
    for (let k = 0; k < srcKeys.length; k++) {
      const s = f.sources[srcKeys[k]];
      lines.push(' ' + srcKeys[k] + ' ok ' + num(s.ok) + ' err ' + num(s.err) + ' 429 ' + num(s.rl) + ' attesa ' + num(s.skip) + ' ultimo ' + num(s.last) + ' nuovi ' + num(s.fresh));
    }
  }
  const bs = f.bySource || {};
  const bsKeys = Object.keys(bs);
  if (bsKeys.length > 0) {
    lines.push('Per sorgente (controllati / senza coppia / gate ok / score ok / rug pass / ingressi):');
    for (let b = 0; b < bsKeys.length; b++) {
      const x = bs[bsKeys[b]];
      lines.push(' ' + bsKeys[b] + ' ' + num(x.checked) + ' / ' + num(x.noPair) + ' / ' + num(x.gateOk) + ' / ' + num(x.scoreOk) + ' / ' + num(x.rugPass) + ' / ' + num(x.entries));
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
  const mh = state.marketHealth || {};
  if (mh.state && mh.state !== 'OK') lines.push('DATI DI MERCATO: ' + mh.state + (mh.reason ? ' - ' + mh.reason : ''));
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
  lines.push('Fee: ' + usd(state.feesPaid) + ' | Slippage: ' + usd(state.slippagePaid) + ' | Perdite rug: ' + usd(state.rugLossPaid));
  const sb = sizerGlobalBlock();
  if (sb) lines.push('Sizer: BLOCCATO - ' + sb.category + ': ' + sb.reason);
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
    console.error('[TELEGRAM] Errore invio messaggio:', redact(err.message));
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

// Autorizzazione: la chat deve essere TG_CHAT_ID e il MITTENTE deve essere autorizzato. Con TG_ALLOWED_USER_IDS vale la allowlist;
// senza allowlist e autorizzato solo l utente proprietario di una chat PRIVATA (id utente = id chat). Nei gruppi, nessuno finche
// non si imposta la allowlist (fail-closed): l appartenenza al gruppo non basta.
function tgAuthorized(msg) {
  if (!msg || !msg.chat || String(msg.chat.id) !== TG_CHAT_ID) return false;
  const from = msg.from && msg.from.id !== undefined && msg.from.id !== null ? String(msg.from.id) : '';
  if (!from) return false;
  if (TG_ALLOWED_USER_IDS.length > 0) return TG_ALLOWED_USER_IDS.indexOf(from) >= 0;
  return msg.chat.type === 'private' && from === String(msg.chat.id);
}

const tgPendingConfirm = new Map();
const tgDeniedAt = new Map();

function tgNewCode() {
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

// Esegue UN comando Telegram gia autorizzato; ritorna il testo di risposta (o '' se nessuna risposta)
async function handleTelegramCommand(cmd, parts, userId) {
  const by = 'telegram:' + userId;
  if (cmd === '/start' || cmd === '/help') {
    return 'GEMINI BOT v' + VERSION + ' (' + INSTANCE_ID + ') [PAPER]' + NL +
      'Comandi disponibili:' + NL +
      '/status - Equity, performance (Win Rate, Profit Factor, Expectancy), drawdown' + NL +
      '/funnel - Funnel scanner: quanti token scartati per ogni filtro' + NL +
      '/posizioni - Dettaglio posizioni aperte' + NL +
      '/gas [sol] - Saldo SOL gas (con numero: ricarica paper)' + NL +
      '/pausa - Sospende nuovi ingressi' + NL +
      '/riprendi - Riattiva lo scanner (non azzera il drawdown giornaliero)' + NL +
      '/kill - KILL SWITCH: blocca subito ogni nuovo ingresso' + NL +
      '/unkill - Disattiva il kill switch' + NL +
      '/reset - Azzera la sessione a ' + usd(START_EQUITY) + ' (richiede conferma con codice)';
  }
  if (cmd === '/status') return buildStatusText();
  if (cmd === '/funnel' || cmd === '/scarti') return buildFunnelText();
  if (cmd === '/gas') {
    const add = parts.length > 1 ? parseFloat(parts[1]) : 0;
    if (add > 0 && add <= 5) gasTopup(add, 'manuale da Telegram');
    return 'GAS (wallet SOL separato dal capitale)' + NL +
      'Saldo: ' + num(state.gas.sol).toFixed(5) + ' SOL | Libero: ' + gasFreeSol().toFixed(5) + ' SOL' + NL +
      'Riserva uscite: ' + num(state.gas.reservedSol).toFixed(5) + ' | Rent ATA: ' + num(state.gas.rentLockedSol).toFixed(5) + NL +
      'Speso in fee: ' + num(state.gas.spentSol).toFixed(5) + ' SOL (di cui tip Jito ' + num(state.gas.tipsSol).toFixed(5) + ')' + NL +
      'Ricariche: ' + state.gas.topups + ' (' + num(state.gas.topupSol).toFixed(4) + ' SOL) | SOL/USD: ' + getSolUsd().toFixed(2);
  }
  if (cmd === '/posizioni') {
    if (state.openPositions.length === 0) return 'Nessuna posizione aperta al momento.';
    const now = nowMs();
    const lines = state.openPositions.map(function (p) {
      const flags = (isPriceStale(p, now) ? ' [PREZZO NON AGGIORNATO]' : '') + (p.sellState === 'UNSELLABLE' ? ' [NON LIQUIDABILE]' : '');
      return '- ' + p.ticker + ' (' + num(p.mult).toFixed(2) + 'x, picco ' + num(p.peakMult).toFixed(2) + 'x): ' +
        susd(p.pnlUsd) + ' (' + num(p.pnlPct).toFixed(1) + '%), residuo ' + num(p.remainingPct).toFixed(1) + '%' + flags;
    });
    return 'POSIZIONI APERTE:' + NL + lines.join(NL);
  }
  if (cmd === '/pausa') {
    setPause('MANUAL', 'Pausa manuale da Telegram');
    addLog('SYSTEM ' + state.pauseReason);
    saveState();
    return 'Bot messo in PAUSA. Le posizioni aperte restano comunque monitorate.';
  }
  if (cmd === '/riprendi') {
    const r = resumeBot(by);
    if (r.ok) addLog('SYSTEM Scanner riattivato da ' + by);
    return r.message;
  }
  if (cmd === '/kill') {
    state.killSwitch = true;
    setPause('KILL', 'KILL SWITCH attivato da ' + by);
    addLog('SYSTEM ' + state.pauseReason);
    auditLog('kill-switch-on', { by: by });
    saveState();
    return 'KILL SWITCH ATTIVO: nessun nuovo ingresso. Le posizioni aperte restano monitorate e le uscite continuano. /unkill per disattivarlo.';
  }
  if (cmd === '/unkill') {
    if (KILL_SWITCH_ENV) return 'Il kill switch e imposto dalla variabile KILL_SWITCH: rimuovila e riavvia il servizio.';
    state.killSwitch = false;
    setPause('MANUAL', 'Kill switch disattivato da ' + by + ': riprendi con /riprendi');
    auditLog('kill-switch-off', { by: by });
    saveState();
    return 'Kill switch disattivato. Il bot resta in pausa: usa /riprendi per riattivare lo scanner.';
  }
  if (cmd === '/reset') {
    // comando DISTRUTTIVO: conferma in due passi con codice monouso legato all utente, valido 60 secondi
    const now = nowMs();
    const sub = parts.length > 1 ? parts[1].toLowerCase() : '';
    if (sub === 'conferma' && parts.length > 2) {
      const pend = tgPendingConfirm.get(userId);
      tgPendingConfirm.delete(userId);
      if (!pend || pend.expires < now || pend.code !== String(parts[2]).toUpperCase()) {
        auditLog('reset-refused', { by: by, why: 'codice non valido o scaduto' });
        return 'Codice non valido o scaduto. Invia di nuovo /reset per ottenerne uno nuovo.';
      }
      resetSession('Telegram (' + by + ')');
      lastResetAt = now;
      return 'Sessione azzerata! Nuova equity iniziale: ' + usd(START_EQUITY);
    }
    const code = tgNewCode();
    tgPendingConfirm.set(userId, { code: code, expires: now + TG_CONFIRM_TTL_MS });
    return 'ATTENZIONE: /reset azzera sessione, posizioni, storico e statistiche.' + NL +
      'Per confermare entro 60 secondi invia: /reset conferma ' + code;
  }
  return '';
}

async function pollTelegramCommands() {
  if (!TG_BOT_TOKEN || !TG_CHAT_ID || isTgPolling || shuttingDown || instanceStandby) return;
  isTgPolling = true;
  try {
    const url = 'https://api.telegram.org/bot' + TG_BOT_TOKEN + '/getUpdates?offset=' + (tgLastUpdateId + 1) + '&timeout=20';
    const data = await fetchJson(url, 30000);
    if (!data || !data.ok || !Array.isArray(data.result)) return;

    for (let i = 0; i < data.result.length; i++) {
      const upd = data.result[i];
      if (upd.update_id > tgLastUpdateId) tgLastUpdateId = upd.update_id;
      // si ignorano i messaggi MODIFICATI (un comando editato non deve rieseguirsi) e quelli vecchi (arrivati dopo un fermo)
      const msg = upd.message;
      if (!msg || typeof msg.text !== 'string' || !msg.chat) continue;
      if (num(msg.date) > 0 && nowMs() / 1000 - num(msg.date) > 120) continue;
      if (String(msg.chat.id) !== TG_CHAT_ID) continue;

      const parts = msg.text.trim().split(' ').filter(function (p) { return p.length > 0; });
      if (parts.length === 0 || parts[0].charAt(0) !== '/') continue;
      const cmd = parts[0].toLowerCase().split('@')[0];
      const chatId = String(msg.chat.id);

      if (!tgAuthorized(msg)) {
        // mittente non autorizzato (es. altro membro di un gruppo): nessun comando, al massimo un avviso ogni ora
        const uid = msg.from && msg.from.id !== undefined ? String(msg.from.id) : 'sconosciuto';
        const nowTs = nowMs();
        if (nowTs - num(tgDeniedAt.get(uid)) > 3600000) {
          tgDeniedAt.set(uid, nowTs);
          auditLog('telegram-denied', { user: uid, cmd: cmd });
          addLog('SYSTEM Comando Telegram ' + cmd + ' RIFIUTATO: utente ' + uid + ' non autorizzato');
          await sendTelegramMessage('Non autorizzato.' + (chatId.charAt(0) === '-' && TG_ALLOWED_USER_IDS.length === 0 ? NL + 'In un gruppo imposta TG_ALLOWED_USER_IDS con gli id utente autorizzati.' : ''), chatId);
        }
        continue;
      }
      const reply = await handleTelegramCommand(cmd, parts, String(msg.from.id));
      if (reply) await sendTelegramMessage(reply, chatId);
    }
  } catch (err) {
    if (err.code !== 'COOLDOWN') console.error('[TELEGRAM] Errore polling comandi:', redact(err.message));
  } finally {
    isTgPolling = false;
  }
}

function resetSession(source) {
  const keepBans = state.mintCooldowns || {};
  const oldSid = state.sessionId;
  state = createInitialState();
  state.mintCooldowns = keepBans;
  rugCache.clear();
  lastReasons.clear();
  rescanGap.clear();
  noPairAttempts.clear();
  scoreAudit.length = 0;
  posRt.clear();
  // il kill switch impostato da variabile d ambiente sopravvive al reset
  if (KILL_SWITCH_ENV) {
    state.killSwitch = true;
    setPause('KILL', 'KILL SWITCH attivo (variabile KILL_SWITCH)');
  }
  addLog('SYSTEM Sessione resettata da ' + source);
  // le operazioni asincrone della vecchia sessione si riconoscono dal sessionId e non toccano piu lo stato (vedi sessionChanged)
  auditLog('reset', { source: source, oldSession: oldSid, newSession: state.sessionId });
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

// Ban dopo la chiusura completa: 3h per STOP LOSS / RUG, 2h per TP, TRAILING e TIME STOP (anti-reentry)
function setMintCooldown(mint, reason, forcedMs) {
  const r = String(reason);
  const ms = forcedMs !== undefined ? forcedMs : ((r.indexOf('STOP LOSS') === 0 || r.indexOf('RUG') === 0) ? COOLDOWN_LOSS_MS : COOLDOWN_WIN_MS);
  if (!state.mintCooldowns) state.mintCooldowns = {};
  state.mintCooldowns[mint] = Math.max(num(state.mintCooldowns[mint]), nowMs() + ms);
}

// Elimina da seenMints i token piu vecchi di 12 ore (e limita la dimensione massima)
function cleanupSeenMints() {
  const cutoff = nowMs() - SEEN_MAX_AGE_MS;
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
  const cdNow = nowMs();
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
const DISCOVERY_SOURCES = [];
if (ENABLE_JUP_DISCOVERY) {
  // Jupiter Tokens API v2: token con prima pool recente e token con maggior movimento di prezzo a 5 minuti
  DISCOVERY_SOURCES.push({ key: 'jup-recent', url: 'https://api.jup.ag/tokens/v2/recent', every: 60000, kind: 'jup' });
  DISCOVERY_SOURCES.push({ key: 'jup-trend5m', url: 'https://api.jup.ag/tokens/v2/toptrending/5m?limit=60', every: 75000, kind: 'jup' });
}
// Le liste DexScreener cambiano di rado (limite 60 richieste al minuto): inutile interrogarle ogni 25-30 secondi
DISCOVERY_SOURCES.push({ key: 'ds-profiles', url: 'https://api.dexscreener.com/token-profiles/latest/v1', every: 90000, kind: 'ds' });
DISCOVERY_SOURCES.push({ key: 'ds-boosts', url: 'https://api.dexscreener.com/token-boosts/latest/v1', every: 90000, kind: 'ds' });
DISCOVERY_SOURCES.push({ key: 'ds-boosts-top', url: 'https://api.dexscreener.com/token-boosts/top/v1', every: 300000, kind: 'ds' });
if (ENABLE_GT_DISCOVERY) {
  DISCOVERY_SOURCES.push({ key: 'gt-new', url: GT_NEW_URL, every: 300000, kind: 'gt' });
  if (ENABLE_GT_TRENDING) DISCOVERY_SOURCES.push({ key: 'gt-trending', url: GT_TRENDING_URL, every: 900000, kind: 'gt' });
}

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

// Lista Jupiter Tokens API v2: array di token {id: mint, liquidity, stats5m, ...}. Pre-filtro: se la liquidita e nota e
// molto sotto soglia il token e morto e non vale una richiesta a DexScreener.
function parseJupTokens(list) {
  const out = [];
  if (!Array.isArray(list)) return out;
  for (let i = 0; i < list.length; i++) {
    const it = list[i] || {};
    if (!isMint(it.id) || QUOTE_OK[it.id]) continue;
    const liq = num(it.liquidity);
    if (liq > 0 && liq < MIN_LIQ_USD * 0.5) continue;
    const extra = { jupLiq: liq };
    // statistiche 5m di Jupiter (volumi USD di acquisto/vendita, trader): usate SOLO come penalita (vedi scorePair)
    const st = it.stats5m && typeof it.stats5m === 'object' ? it.stats5m : null;
    if (st) {
      extra.jupStats = {
        buyVolume: numOrNull(st.buyVolume), sellVolume: numOrNull(st.sellVolume), numBuys: numOrNull(st.numBuys), numSells: numOrNull(st.numSells),
        numTraders: numOrNull(st.numTraders), numOrganicBuyers: numOrNull(st.numOrganicBuyers), numNetBuyers: numOrNull(st.numNetBuyers), at: nowMs()
      };
    }
    out.push({ mint: it.id, hint: null, extra: extra });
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
      hint = { buyers: numOrNull(tx.buyers), sellers: numOrNull(tx.sellers), buys: num(tx.buys), sells: num(tx.sells), src: 'gt-list', at: nowMs() };
    }
    // GeckoTerminal conosce gia questa pool: indizio che DexScreener potrebbe indicizzarla a breve
    const poolAddr = typeof attrs.address === 'string' ? attrs.address : '';
    out.push({ mint: addr, hint: hint, extra: poolAddr ? { gtPool: poolAddr, gtPoolAt: nowMs() } : null });
  }
  return out;
}

function funnelSource(key) {
  const s = state.funnel.sources;
  if (!s[key]) s[key] = { calls: 0, ok: 0, err: 0, rl: 0, last: 0, fresh: 0, mints: 0, skip: 0 };
  return s[key];
}

// Contatore di stadio del funnel PER SORGENTE DI DISCOVERY (un mint visto da piu sorgenti conta per ognuna)
function stageBySource(mint, stage) {
  const e = discoveryPool.get(mint);
  const keys = e && e.sources ? Object.keys(e.sources) : ['(non tracciata)'];
  const bs = state.funnel.bySource;
  for (let i = 0; i < keys.length; i++) {
    if (!bs[keys[i]]) bs[keys[i]] = { checked: 0, noPair: 0, evaluated: 0, gateOk: 0, scoreOk: 0, rugPass: 0, entries: 0 };
    bs[keys[i]][stage] = num(bs[keys[i]][stage]) + 1;
  }
}

// Perche un mint non ha una coppia su DexScreener (non si presume: si classifica con gli indizi disponibili)
//  EXPECTED_POOL = un altra fonte (GeckoTerminal/Jupiter) dice che una pool esiste: DexScreener non l ha ancora indicizzata
//  PRE_MIGRATION = mint pump.fun senza pool: probabilmente ancora sulla bonding curve
//  UNKNOWN       = nessun indizio
function classifyNoPair(mint, entry) {
  const ex = entry && entry.extra ? entry.extra : {};
  const src = entry && entry.sources ? entry.sources : {};
  if (ex.gtPool || src['gt-new'] || src['gt-trending']) return 'EXPECTED_POOL';
  if (num(ex.jupLiq) > 0) return 'EXPECTED_POOL';
  if (String(mint).slice(-4) === 'pump') return 'PRE_MIGRATION';
  return 'UNKNOWN';
}
const noPairAttempts = new Map();
// Feed di mercato INIETTABILE (backtest/replay e test): null = rete reale. Deve esporre monitorData(mints, forceLiq, pairsByMint)
// e entryPrice(candidate) con gli stessi formati di fetchMonitorData e freshEntryPrice.
let marketFeed = null;
function setMarketFeed(f) {
  marketFeed = f && typeof f === 'object' ? f : null;
}
// ultime valutazioni arrivate al punteggio (anche scartate): spiegazione leggibile del perche di ogni decisione
const scoreAudit = [];
function pushScoreAudit(rec) {
  scoreAudit.unshift(rec);
  if (scoreAudit.length > 30) scoreAudit.length = 30;
}

// Ritorna { mints: [mint ordinati per priorita], note }. Non lancia errori: le sorgenti in errore sono
// contate in telemetria e il pool gia raccolto resta utilizzabile.
async function discoverMints() {
  discoveryNote = '';
  const now = nowMs();
  const due = DISCOVERY_SOURCES.filter(function (s) {
    if (!discoverySrc[s.key]) discoverySrc[s.key] = { lastTry: 0, mult: 1 };
    // cadenza adattiva: dopo un 429 la sorgente rallenta (fino a x4) e recupera gradualmente a ogni risposta valida
    return now - discoverySrc[s.key].lastTry >= s.every * (discoverySrc[s.key].mult || 1);
  });
  let limited = 0;
  let okCount = 0;
  let newTotal = 0;
  if (due.length > 0) {
    const results = await Promise.allSettled(due.map(function (s) {
      discoverySrc[s.key].lastTry = now;
      let headers = null;
      if (s.kind === 'gt') headers = gtHeaders();
      else if (s.kind === 'jup' && JUPITER_API_KEY) headers = { 'x-api-key': JUPITER_API_KEY };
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
          if (!(err && err.code === 'COOLDOWN')) discoverySrc[src.key].mult = Math.min(4, (discoverySrc[src.key].mult || 1) * 2);
          // attesa di cooldown (nessuna chiamata partita) separata dai 429 realmente ricevuti
          if (err && err.code === 'COOLDOWN') fs0.skip = num(fs0.skip) + 1;
          else fs0.rl++;
        } else {
          fs0.err++;
        }
        noteSourceError(src.key, err);
        continue;
      }
      okCount++;
      fs0.ok++;
      discoverySrc[src.key].mult = Math.max(1, (discoverySrc[src.key].mult || 1) - 1);
      let items;
      if (src.kind === 'gt') items = parseGtPools(results[i].value);
      else if (src.kind === 'jup') items = parseJupTokens(results[i].value);
      else items = parseDsList(results[i].value);
      fs0.last = items.length;
      fs0.mints = num(fs0.mints) + items.length;
      state.funnel.sightings = num(state.funnel.sightings) + items.length;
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
        if (it.extra) {
          const hadPool = !!(e.extra && e.extra.gtPool);
          e.extra = Object.assign(e.extra || {}, it.extra);
          // appare per la prima volta una pool nota: rivalutazione intelligente (si azzerano attese e conteggi senza coppia)
          if (it.extra.gtPool && !hadPool) {
            noPairAttempts.delete(it.mint);
            rescanGap.delete(it.mint);
          }
        }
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
// Tipo di pool dedotto da dexId ed etichette di DexScreener. CPMM = prodotto costante; CLMM/DLMM = liquidita concentrata
// (la liquidita dichiarata sovrastima la profondita eseguibile); UNKNOWN = non classificabile. Stima dichiarata, non verificata on-chain.
function classifyPoolKind(p) {
  const dex = String((p && p.dexId) || '').toLowerCase();
  const labels = Array.isArray(p && p.labels) ? p.labels.map(function (l) { return String(l).toLowerCase(); }) : [];
  if (labels.indexOf('clmm') >= 0 || labels.indexOf('wp') >= 0 || labels.indexOf('whirlpool') >= 0) return 'CLMM';
  if (labels.indexOf('dlmm') >= 0) return 'DLMM';
  if (labels.indexOf('cpmm') >= 0) return 'CPMM';
  if (dex === 'pumpswap') return 'CPMM';
  if (dex === 'raydium' && labels.length === 0) return 'CPMM';
  if (dex === 'orca') return 'CLMM';
  return 'UNKNOWN';
}

function pairMetrics(p, now) {
  const tx = (p.txns && p.txns.m5) ? p.txns.m5 : {};
  // v3.3.0: ogni dato usato nelle decisioni distingue ZERO da MANCANTE (known.*); i numeri a 0 servono solo ai calcoli
  const buysRaw = nonNegOrNull(tx.buys);
  const sellsRaw = nonNegOrNull(tx.sells);
  const vol5mRaw = nonNegOrNull(p.volume && p.volume.m5);
  const vol1hRaw = nonNegOrNull(p.volume && p.volume.h1);
  const liquidityUsd = nonNegOrNull(p.liquidity && p.liquidity.usd);
  const buys = buysRaw === null ? 0 : buysRaw;
  const sells = sellsRaw === null ? 0 : sellsRaw;
  const totalTx = buys + sells;
  const liqUsd = liquidityUsd === null ? 0 : liquidityUsd;
  const vol5m = vol5mRaw === null ? 0 : vol5mRaw;
  const vol1h = vol1hRaw === null ? 0 : vol1hRaw;
  const created = num(p.pairCreatedAt);
  const ageMin = created > 0 ? (now - created) / 60000 : -1;
  // FDV e market cap sono metriche DIVERSE: mai sostituite l una con l altra
  const fdvUsd = posOrNull(p.fdv);
  const marketCapUsd = posOrNull(p.marketCap);

  // ACCELERAZIONE: volume 5m contro la media 5m dei blocchi PRECEDENTI (esclude il 5m corrente) su una
  // finestra effettiva = min(1h, eta pool). Sotto i 10 minuti non e misurabile; oltre, un dato mancante o
  // incoerente (1h < 5m) la rende non verificabile.
  let accel = null;
  let accelState = 'NOT_MEASURABLE';
  if (ageMin >= 10) {
    if (vol5mRaw === null || vol1hRaw === null) accelState = 'MISSING';
    else if (vol1h < vol5m) accelState = 'INCOHERENT';
    else {
      const windows = Math.min(12, ageMin / 5);
      const baseline = Math.max(0, vol1h - vol5m) / Math.max(1, windows - 1);
      accel = baseline > 0 ? Math.min(10, vol5m / baseline) : (vol5m > 0 ? 10 : 0);
      accelState = 'MEASURED';
    }
  }
  return {
    priceUsd: parseFloat(p.priceUsd || '0'),
    liqUsd: liqUsd,
    liquidityUsd: liquidityUsd,
    vol5m: vol5m,
    vol1h: vol1h,
    buys: buys,
    sells: sells,
    totalTx: totalTx,
    buyRatio: totalTx > 0 ? buys / totalTx * 100 : 0,
    sellPct: totalTx > 0 ? sells / totalTx * 100 : 0,
    ch5: numOrNull(p.priceChange && p.priceChange.m5),
    ch1h: numOrNull(p.priceChange && p.priceChange.h1),
    ageMin: ageMin,
    fdv: fdvUsd,
    fdvUsd: fdvUsd,
    marketCapUsd: marketCapUsd,
    fdvLiq: fdvUsd !== null && liqUsd > 0 ? fdvUsd / liqUsd : null,
    turnover: liqUsd > 0 ? vol5m / liqUsd : 0,
    avgTxUsd: totalTx > 0 ? vol5m / totalTx : 0,
    accel: accel,
    accelState: accelState,
    known: { tx: buysRaw !== null && sellsRaw !== null, vol5m: vol5mRaw !== null, vol1h: vol1hRaw !== null },
    source: 'dexscreener /' + (p._endpoint || 'latest/dex'),
    receivedAt: num(p._receivedAt) || now,
    quoteMint: pairQuoteMint(p),
    poolKind: classifyPoolKind(p),
    dexId: String(p.dexId || ''),
    pairAddress: typeof p.pairAddress === 'string' ? p.pairAddress : ''
  };
}

// Valori di mercato esposti dall API: distinti, con provenienza e ora di RICEZIONE (non un orario del provider)
function marketSnapshot(m) {
  return { marketCapUsd: m.marketCapUsd, fdvUsd: m.fdvUsd, liquidityUsd: m.liquidityUsd, source: m.source, receivedAt: m.receivedAt, pairAddress: m.pairAddress };
}

function momShape(ch5) {
  const x = Number(ch5);
  if (!Number.isFinite(x)) return 0;
  if (x <= MIN_M5_CHANGE_PCT) return 0;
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

// Punteggio 0-100. Pesi positivi (somma 100): accelerazione volume 25, buy pressure 20, profondita di
// liquidita 15, momentum 5m 10, turnover 8, FDV/liq 8, flusso tx 8, eta 6.
// Penalita: overheating 1h, wash, wallet unici bassi e OVERBUY (buy ratio > 85%, spesso wash o bundle
// prima di un dump: da 0 a -10). Il buy ratio e premiato nella fascia sana 58%-78%.
// Punteggio 0-100. Ogni componente ha un peso massimo. Un dato sconosciuto vale 0 punti
// (ACCEL_UNKNOWN_CREDIT e ignorato). I dati USD di Jupiter agiscono SOLO come penalita.
// Famiglie correlate (volume: acc+turn+flow) hanno un tetto opzionale (SCORE_VOLUME_FAMILY_CAP, default disattivato).
// Il risultato include reliability (peso dei componenti con dato misurato) e una spiegazione leggibile.
function scorePair(m, hint, extra) {
  const ex = extra || {};
  const parts = {};
  const accKnown = m.accel !== null && m.accel !== undefined;
  const fdvKnown = m.fdvLiq > 0;
  parts.acc = accKnown ? 25 * ramp(m.accel, 1.0, 3.0) : 0;
  parts.buy = 20 * ramp(m.buyRatio, BUY_HEALTHY_LO_PCT, BUY_HEALTHY_HI_PCT);
  parts.mom = 10 * momShape(m.ch5);
  parts.liq = 15 * ramp(Math.log(Math.max(num(m.liqUsd), 1) / MIN_LIQ_USD) / Math.log(8), 0, 1);
  parts.turn = 8 * turnShape(num(m.turnover));
  parts.fdv = fdvKnown ? 8 * (1 - ramp(m.fdvLiq, 8, 40)) : 0;
  parts.flow = 8 * ramp(Math.log(Math.max(num(m.totalTx), 1) / MIN_TX_5M) / Math.log(60 / MIN_TX_5M), 0, 1);
  parts.age = 6 * ageShape(num(m.ageMin));
  const ch1 = numOrNull(m.ch1h);
  parts.heat = ch1 === null ? 0 : -Math.min(15, Math.max(0, ch1 - 120) / 10);
  parts.wash = -Math.min(10, Math.max(0, m.avgTxUsd / Math.max(m.liqUsd, 1) - 0.03) / 0.012);
  parts.makers = 0;
  let walletsVerified = false;
  if (hint && hint.buyers !== null && hint.buyers !== undefined && m.buys > 0) {
    walletsVerified = true;
    const uniq = hint.buyers / Math.max(1, m.buys);
    if (uniq < 0.5) parts.makers = -Math.min(10, (0.5 - uniq) * 40);
  }
  // overbuy: penalita separata sopra BUY_OVERBUY_START_PCT, piena a START + SPAN (default 85% -> 95%)
  parts.overbuy = -BUY_OVERBUY_MAX_PEN * ramp(m.buyRatio, BUY_OVERBUY_START_PCT, BUY_OVERBUY_START_PCT + BUY_OVERBUY_SPAN_PCT);
  // flusso in USD (Jupiter, dato fresco): solo penalita, mai bonus (il significato dei campi non e verificato su dati storici)
  parts.netflow = 0;
  parts.organic = 0;
  let usdFlowVerified = false;
  const js = USE_JUP_STATS ? ex.jup : null;
  if (js && nowMs() - num(js.at) <= JUP_STATS_MAX_AGE_MS) {
    const bv = numOrNull(js.buyVolume);
    const sv = numOrNull(js.sellVolume);
    if (bv !== null && sv !== null && bv + sv > 0) {
      usdFlowVerified = true;
      const np = (bv - sv) / (bv + sv) * 100;
      if (np < 0) parts.netflow = -Math.min(10, -np / 4);
    }
    const ob = numOrNull(js.numOrganicBuyers);
    const nb = numOrNull(js.numBuys);
    if (ob !== null && nb !== null && nb >= 20 && ob / nb < 0.3) parts.organic = -Math.min(8, (0.3 - ob / nb) * 30);
  }
  let capNote = '';
  if (SCORE_VOLUME_FAMILY_CAP > 0) {
    const fam = parts.acc + parts.turn + parts.flow;
    if (fam > SCORE_VOLUME_FAMILY_CAP) {
      const k = SCORE_VOLUME_FAMILY_CAP / fam;
      parts.acc *= k;
      parts.turn *= k;
      parts.flow *= k;
      capNote = 'tetto famiglia volume ' + SCORE_VOLUME_FAMILY_CAP;
    }
  }
  let total = 0;
  const keys = Object.keys(parts);
  for (let i = 0; i < keys.length; i++) total += parts[keys[i]];
  if (!Number.isFinite(total)) total = 0;
  total = clamp(total, 0, 100);
  const text = 'acc ' + parts.acc.toFixed(0) + ' buy ' + parts.buy.toFixed(0) + ' mom ' + parts.mom.toFixed(0) +
    ' liq ' + parts.liq.toFixed(0) + ' turn ' + parts.turn.toFixed(0) + ' fdv ' + parts.fdv.toFixed(0) +
    ' flow ' + parts.flow.toFixed(0) + ' eta ' + parts.age.toFixed(0) +
    ' pen ' + (parts.heat + parts.wash + parts.makers + parts.overbuy + parts.netflow + parts.organic).toFixed(0);
  const reliability = (100 - (accKnown ? 0 : 25) - (fdvKnown ? 0 : 8)) / 100;
  return {
    score: total, parts: parts, text: text, reliability: reliability, walletsVerified: walletsVerified, usdFlowVerified: usdFlowVerified,
    explain: explainScore(parts, { accKnown: accKnown, fdvKnown: fdvKnown, walletsVerified: walletsVerified, usdFlowVerified: usdFlowVerified, reliability: reliability, capNote: capNote, total: total })
  };
}

// Spiegazione leggibile del punteggio: componenti positivi, penalita e qualita dei dati
function explainScore(parts, meta) {
  const defs = [
    ['acc', 'accelerazione del volume', 25, 'volume'], ['buy', 'pressione di acquisto', 20, 'pressione'], ['mom', 'momentum 5m', 10, 'prezzo'],
    ['liq', 'liquidita', 15, 'liquidita'], ['turn', 'turnover', 8, 'volume'], ['fdv', 'FDV/liquidita', 8, 'valutazione'],
    ['flow', 'flusso di transazioni', 8, 'volume'], ['age', 'eta della pool', 6, 'qualita']
  ];
  const pens = [
    ['heat', 'surriscaldamento (rialzo 1h)'], ['wash', 'size media per tx (wash)'], ['makers', 'wallet unici scarsi'],
    ['overbuy', 'acquisti troppo unilaterali'], ['netflow', 'flusso netto USD negativo'], ['organic', 'pochi acquirenti organici']
  ];
  const rows = [];
  const pos = [];
  const neg = [];
  for (let i = 0; i < defs.length; i++) {
    const v = parts[defs[i][0]];
    const known = defs[i][0] === 'acc' ? meta.accKnown : (defs[i][0] === 'fdv' ? meta.fdvKnown : true);
    rows.push({ k: defs[i][0], label: defs[i][1], pts: round(v, 1), max: defs[i][2], family: defs[i][3], known: known });
    if (!known) neg.push(defs[i][1] + ' n/d (0/' + defs[i][2] + ')');
    else if (v >= 0.6 * defs[i][2]) pos.push(defs[i][1] + ' ' + v.toFixed(0) + '/' + defs[i][2]);
    else if (v < 0.25 * defs[i][2]) neg.push(defs[i][1] + ' bassa (' + v.toFixed(0) + '/' + defs[i][2] + ')');
  }
  for (let j = 0; j < pens.length; j++) {
    const pv = parts[pens[j][0]];
    if (pv < -0.4) {
      rows.push({ k: pens[j][0], label: pens[j][1], pts: round(pv, 1), max: 0, family: 'penalita', known: true });
      neg.push(pens[j][1] + ' ' + pv.toFixed(0));
    }
  }
  const data = [];
  if (!meta.accKnown) data.push('accelerazione n/d: 0 punti');
  if (!meta.fdvKnown) data.push('FDV/liquidita n/d: 0 punti');
  if (!meta.walletsVerified) data.push('wallet unici NON verificati');
  if (!meta.usdFlowVerified) data.push('flusso USD non disponibile');
  if (meta.capNote) data.push(meta.capNote);
  return {
    total: round(meta.total, 1), reliability: meta.reliability, rows: rows, positives: pos, negatives: neg, dataNotes: data,
    summary: '+ ' + (pos.join(', ') || 'nessuno') + ' | - ' + (neg.join(', ') || 'nessuna') + ' | dati: ' + (data.join('; ') || 'completi')
  };
}

// Valuta una coppia DexScreener. TUTTI i gate vengono verificati (non si ferma al primo) cosi la
// telemetria sa quali filtri sono davvero limitanti; il motivo primario e il primo gate fallito.
// Ritorna { ok, gatesPassed, code, reason, all, ticker, score, retryMs, cand }.
function evaluatePair(mint, p, now, hint, extra) {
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
  // identita della pool: senza indirizzo non si puo ne monitorare la stessa pool ne verificarla (RugCheck, DexScreener)
  if (!m.pairAddress) {
    fail('POOL', 'indirizzo della pool non disponibile', 300000);
  }
  const quoteAddr = p.quoteToken && p.quoteToken.address ? String(p.quoteToken.address) : '';
  if (!QUOTE_OK[quoteAddr]) {
    fail('QUOTE', 'quote token non ammesso (' + String((p.quoteToken && p.quoteToken.symbol) || '?') + ')', 600000);
  }
  if (m.liquidityUsd === null) {
    fail('LIQ', 'liquidita non disponibile (fail-closed)', 120000);
  } else if (m.liqUsd < MIN_LIQ_USD) {
    // molto sotto soglia (< 40%): token morto o ancora in bonding curve, inutile rivalutarlo ogni 2 minuti
    const liqRetry = m.liqUsd < MIN_LIQ_USD * 0.4 ? ((m.ageMin >= 0 && m.ageMin < 30) ? 5 * 60 * 1000 : 20 * 60 * 1000) : 120000;
    fail('LIQ', 'liquidita ' + usd(m.liqUsd, 0) + ' < ' + usd(MIN_LIQ_USD, 0), liqRetry);
  }
  if (m.ageMin < 0) {
    fail('AGE', 'eta pool non disponibile', 300000);
  } else if (m.ageMin < MIN_POOL_AGE_MIN) {
    fail('AGE', 'pool troppo giovane (' + m.ageMin.toFixed(1) + 'm < ' + MIN_POOL_AGE_MIN + 'm)', 45000);
  } else if (m.ageMin > MAX_POOL_AGE_MIN) {
    fail('AGE', 'pool troppo vecchia (' + Math.round(m.ageMin) + 'm > ' + MAX_POOL_AGE_MIN + 'm)', 1800000);
  }
  if (!m.known.vol5m) {
    fail('DATA', 'volume 5m non disponibile');
  } else if (m.vol5m < MIN_VOL5M_USD || m.turnover < MIN_TURNOVER_5M) {
    fail('VOL', 'volume 5m ' + usd(m.vol5m, 0) + ' = ' + (m.turnover * 100).toFixed(1) + '% della liquidita (servono >= ' +
      usd(MIN_VOL5M_USD, 0) + ' e >= ' + (MIN_TURNOVER_5M * 100).toFixed(0) + '%)');
  }
  if (!m.known.tx) {
    fail('DATA', 'acquisti/vendite 5m non disponibili');
  } else if (m.totalTx < MIN_TX_5M) {
    fail('TX', 'solo ' + m.totalTx + ' transazioni in 5m (< ' + MIN_TX_5M + ')');
  }
  // HONEYPOT: molte transazioni ma quasi nessuna vendita (le vendite potrebbero essere bloccate)
  if (m.known.tx && m.totalTx >= HONEY_MIN_TX && (m.sells === 0 || (m.totalTx >= HONEY_MIN_TX * 2 && m.sellPct < HONEY_MAX_SELL_PCT))) {
    fail('HONEY', 'sospetto honeypot: ' + m.buys + 'B/' + m.sells + 'S in 5m (vendite ' + m.sellPct.toFixed(1) + '%)', 600000);
  }
  // ANTI-WASH: size media per tx, turnover eccessivo, pochi wallet unici (se noti)
  if (m.known.tx && m.totalTx > 0 && m.avgTxUsd > m.liqUsd * MAX_AVG_TX_LIQ_FRAC) {
    fail('WASH', 'size media tx ' + usd(m.avgTxUsd, 0) + ' > ' + Math.round(MAX_AVG_TX_LIQ_FRAC * 100) + '% della liquidita (' +
      usd(m.liqUsd * MAX_AVG_TX_LIQ_FRAC, 0) + ')', 300000);
  } else if (m.turnover > MAX_TURNOVER_5M) {
    fail('WASH', 'turnover 5m ' + m.turnover.toFixed(1) + 'x > ' + MAX_TURNOVER_5M + 'x (volume gonfiato)', 300000);
  }
  if (hint && (hint.buyers === null || hint.buyers === undefined)) {
    fail('DATA', 'compratori unici non disponibili (dato parziale del provider)');
  } else if (hint && m.buys > 0) {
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
  if (m.ch1h === null) {
    fail('DATA', 'variazione 1h non disponibile: filtro anti-FOMO non verificabile');
  } else if (m.ch1h > MAX_H1_CHANGE_PCT) {
    fail('FOMO', 'gia +' + m.ch1h.toFixed(0) + '% in 1h (> ' + MAX_H1_CHANGE_PCT + '%)', 120000);
  }
  if (m.known.tx && m.buyRatio < MIN_BUY_RATIO_HARD) {
    fail('BUY', 'buy ratio ' + m.buyRatio.toFixed(0) + '% < ' + MIN_BUY_RATIO_HARD + '% (' + m.buys + 'B/' + m.sells + 'S)');
  }
  if (m.ch5 === null) {
    fail('DATA', 'variazione 5m non disponibile');
  } else if (m.ch5 <= MIN_M5_CHANGE_PCT) {
    fail('MOM', 'variazione 5m ' + m.ch5.toFixed(1) + '% <= +' + MIN_M5_CHANGE_PCT + '%');
  } else if (m.ch5 > MAX_M5_CHANGE_PCT) {
    fail('MOM', 'candela verticale +' + m.ch5.toFixed(0) + '% in 5m (> ' + MAX_M5_CHANGE_PCT + '%)');
  }
  if (m.accelState === 'MISSING') {
    fail('DATA', 'volume 1h non disponibile: accelerazione non verificabile');
  } else if (m.accelState === 'INCOHERENT') {
    fail('DATA', 'volume 1h inferiore al 5m (incoerente): accelerazione non verificabile');
  } else if (m.accel !== null && m.accel < MIN_VOL_ACCEL_HARD) {
    fail('VEL', 'volume 5m in calo: ' + m.accel.toFixed(2) + 'x la base (< ' + MIN_VOL_ACCEL_HARD + 'x)');
  }

  // token lontano dall ingresso (molti gate falliti insieme): inutile rivalutarlo ogni minuto
  if (fails.length >= 4) retryMs = Math.max(retryMs, 300000);
  else if (fails.length >= 3) retryMs = Math.max(retryMs, 180000);

  if (fails.length > 0) {
    return {
      ok: false,
      gatesPassed: false,
      code: fails[0].code,
      reason: fails[0].reason + (fails.length > 1 ? ' (+' + (fails.length - 1) + ' gate)' : ''),
      all: fails.map(function (f) { return f.code; }).filter(function (c, i, a) { return a.indexOf(c) === i; }),
      ticker: ticker,
      score: 0,
      retryMs: retryMs
    };
  }

  // --- PUNTEGGIO ---
  const sc = scorePair(m, hint, extra);
  if (REQUIRE_WALLET_DATA && !sc.walletsVerified) {
    return { ok: false, gatesPassed: true, code: 'WASH', reason: 'wallet unici non verificati (REQUIRE_WALLET_DATA attivo)', all: ['WASH'], ticker: ticker, score: sc.score, retryMs: 120000, explain: sc.explain, market: marketSnapshot(m) };
  }
  if (sc.score < MIN_ENTRY_SCORE) {
    return {
      ok: false,
      gatesPassed: true,
      code: 'SCORE',
      reason: 'punteggio ' + sc.score.toFixed(0) + ' < ' + MIN_ENTRY_SCORE + ' (' + sc.text + ')',
      all: ['SCORE'],
      ticker: ticker,
      score: sc.score,
      retryMs: RESCAN_AFTER_MS,
      explain: sc.explain,
      market: marketSnapshot(m)
    };
  }
  return {
    ok: true,
    gatesPassed: true,
    ticker: ticker,
    score: sc.score,
    market: marketSnapshot(m),
    cand: {
      chain: CHAIN,
      mint: mint,
      ticker: ticker,
      name: String((p.baseToken && p.baseToken.name) || '').slice(0, 40),
      marketCapUsd: m.marketCapUsd,
      fdvUsd: m.fdvUsd,
      liquidityUsd: m.liquidityUsd,
      dataSource: m.source,
      observedAt: m.receivedAt,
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
      makers: hint || null,
      // identita della pool e qualita del segnale (v3.2.0)
      quoteMint: m.quoteMint,
      poolKind: m.poolKind,
      dexId: m.dexId,
      signalAt: now,
      reliability: sc.reliability,
      walletsVerified: sc.walletsVerified,
      usdFlowVerified: sc.usdFlowVerified,
      explain: sc.explain
    }
  };
}

// Registra l esito di una valutazione nel funnel e nei log (con tetto ai log per ciclo)
function recordEvaluation(mint, ev, scan, isRecheck) {
  const f = state.funnel;
  rescanGap.set(mint, ev.retryMs || RESCAN_AFTER_MS);
  if (ev.gatesPassed && !isRecheck) {
    f.passedGates++;
    stageBySource(mint, 'gateOk');
  }
  const explain = ev.explain || (ev.cand && ev.cand.explain) || null;
  if (explain) {
    const sc = ev.ok && ev.cand ? ev.cand.score : ev.score;
    const tk = ev.ok && ev.cand ? ev.cand.ticker : ev.ticker;
    pushScoreAudit({ at: nowMs(), ticker: tk, mint: mint, score: round(num(sc), 1), ok: !!ev.ok, code: ev.ok ? '' : ev.code, reason: ev.ok ? '' : ev.reason, explain: explain, market: ev.market || null });
  }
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
  const sid = state.sessionId;
  state.stats.cycles++;
  cleanupSeenMints();
  const f = state.funnel;
  const cycle = state.stats.cycles;
  const scan = { at: nowMs(), found: 0, fresh: 0, evaluated: 0, noPair: 0, candidates: [], bestScore: 0, reasons: {}, near: [], nearLogged: 0, note: '' };
  state.agents.scanner = 'Ciclo #' + cycle + ' - Discovery multi-fonte...';
  try {
    const disc = await discoverMints();
    if (sessionChanged(sid)) return scan;
    scan.found = disc.mints.length;
    if (disc.mints.length === 0) {
      scan.note = disc.note || 'nessun mint scoperto';
      state.agents.scanner = disc.note ? disc.note : 'Ciclo #' + cycle + ': nessun mint scoperto';
      return scan;
    }
    const now = nowMs();
    const fresh = [];
    for (let i = 0; i < disc.mints.length; i++) {
      const m = disc.mints[i];
      if (state.openPositions.some(function (p) { return p.mint === m; })) continue;
      if (now - num(state.seenMints[m]) < (rescanGap.get(m) || RESCAN_AFTER_MS)) {
        // token senza coppia ancora in attesa della sua rivalutazione programmata: nessuna richiesta inutile
        if (noPairAttempts.has(m)) f.noPairSkipped = num(f.noPairSkipped) + 1;
        continue;
      }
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
    // un reset durante l attesa di rete: nessuna scrittura nello stato della nuova sessione
    if (sessionChanged(sid)) return scan;
    const pairs = new Map();
    const passed = [];
    for (let i = 0; i < fresh.length; i++) {
      const mint = fresh[i];
      const firstTime = !Object.prototype.hasOwnProperty.call(state.seenMints, mint);
      if (firstTime) state.stats.scanned++;
      state.seenMints[mint] = now;
      const p = best.get(mint);
      const entry = discoveryPool.get(mint);
      f.checked = num(f.checked) + 1;
      stageBySource(mint, 'checked');
      if (!p) {
        // SENZA COPPIA: contatore separato da evaluated (che conta solo i token con una coppia valutata)
        scan.noPair++;
        f.noPair++;
        stageBySource(mint, 'noPair');
        const kind = classifyNoPair(mint, entry);
        bump(f.noPairKinds, kind);
        const n = (noPairAttempts.get(mint) || 0) + 1;
        noPairAttempts.set(mint, n);
        const sched = NOPAIR_SCHEDULE_S[kind];
        rescanGap.set(mint, sched[Math.min(n - 1, sched.length - 1)] * 1000);
        continue;
      }
      noPairAttempts.delete(mint);
      scan.evaluated++;
      f.evaluated++;
      stageBySource(mint, 'evaluated');
      if (firstTime) f.uniqueEvaluated = num(f.uniqueEvaluated) + 1;
      else f.reevaluations = num(f.reevaluations) + 1;
      const hint = entry ? entry.hint : null;
      const jupX = entry && entry.extra && entry.extra.jupStats ? { jup: entry.extra.jupStats } : null;
      const ev = evaluatePair(mint, p, now, hint, jupX);
      if (ev.gatesPassed && ev.score > scan.bestScore) scan.bestScore = ev.score;
      recordEvaluation(mint, ev, scan);
      if (ev.ok) {
        pairs.set(mint, p);
        passed.push(ev.cand);
      }
    }

    // Arricchimento wallet unici (GeckoTerminal) solo per i top GT_STATS_MAX_PER_SCAN candidati che non hanno il dato
    // (passed contiene solo candidati gia sopra tutti gli hard gate e il punteggio minimo: meno richieste, meno 429)
    let candidates = passed;
    if (ENABLE_GT_MAKERS && passed.length > 0) {
      passed.sort(function (a, b) { return b.score - a.score; });
      const need = passed.filter(function (c) { return !c.makers && c.pairAddress; }).slice(0, GT_STATS_MAX_PER_SCAN);
      if (need.length > 0) {
        try {
          const stats = await gtPoolStats(need.map(function (c) { return c.pairAddress; }));
          if (sessionChanged(sid)) return scan;
          candidates = [];
          for (let i = 0; i < passed.length; i++) {
            const c = passed[i];
            const st = stats.get(c.pairAddress);
            if (st && !c.makers) {
              const entry2 = discoveryPool.get(c.mint);
              const jupX2 = entry2 && entry2.extra && entry2.extra.jupStats ? { jup: entry2.extra.jupStats } : null;
              const ev2 = evaluatePair(c.mint, pairs.get(c.mint), now, st, jupX2);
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
          if (sessionChanged(sid)) return scan;
          candidates = passed;
        }
      }
    }
    candidates.sort(function (a, b) { return b.score - a.score; });
    f.passedScore += candidates.length;
    for (let ci = 0; ci < candidates.length; ci++) stageBySource(candidates[ci].mint, 'scoreOk');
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
      addLog('SCAN #' + cycle + ' pool ' + scan.found + ', valutati ' + scan.evaluated + ', senza coppia ' + scan.noPair + ', candidati ' + candidates.length +
        ', miglior score ' + scan.bestScore.toFixed(0) + ', scarti: ' + joinTop(scan.reasons, 4));
    }
    return scan;
  } catch (err) {
    if (!isRateLimited(err)) noteSourceError('scanner', err);
    if (sessionChanged(sid)) return scan;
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

// v3.3.0: una verifica vale SOLO per la pool che ha controllato. Identita = chain + mint + pairAddress: senza pairAddress
// non esiste identita e non puo esistere un PASS (ne nuovo ne letto dalla cache).
function poolKeyOf(cand) {
  const chain = cand && cand.chain ? String(cand.chain) : CHAIN;
  const mint = cand && typeof cand.mint === 'string' ? cand.mint.trim() : '';
  const pair = cand && typeof cand.pairAddress === 'string' ? cand.pairAddress.trim() : '';
  return mint && pair ? chain + '|' + mint + '|' + pair : '';
}

function riskLabel(name) {
  return String(name).trim().slice(0, 32).split(' ').join('_').toUpperCase();
}

// ---------------------------------------------------------------------------
// TABELLA ALIAS DEI RISCHI RUGCHECK (esplicita e mantenibile)
// Ogni voce: cls = categoria di gestione, code = codice di audit, phrases = frasi che devono comparire come PAROLE INTERE
// nel nome normalizzato del rischio (minuscolo, solo lettere/cifre separate da spazio): nessuna corrispondenza parziale
// ('rug' non corrisponde a 'drug'). La prima voce che corrisponde vince: l ordine conta (single holder prima di top holders).
// ---------------------------------------------------------------------------
const RUG_RISK_ALIASES = [
  { cls: 'fatal', code: 'MINT_AUTH', phrases: ['mint authority', 'mintable'] },
  { cls: 'fatal', code: 'FREEZE_AUTH', phrases: ['freeze authority', 'freezable'] },
  { cls: 'fatal', code: 'COPYCAT', phrases: ['copycat'] },
  { cls: 'fatal', code: 'HONEYPOT', phrases: ['honeypot', 'honey pot'] },
  { cls: 'fatal', code: 'PERM_DELEGATE', phrases: ['permanent delegate'] },
  { cls: 'fatal', code: 'TRANSFER_HOOK', phrases: ['transfer hook'] },
  { cls: 'fatal', code: 'NON_TRANSFERABLE', phrases: ['non transferable', 'nontransferable'] },
  { cls: 'rugged', code: 'RUGGED', phrases: ['rugged', 'rug pull', 'rugpull'] },
  { cls: 'transferFee', code: 'TRANSFER_FEE', phrases: ['transfer fee'] },
  { cls: 'premigration', code: 'NOT_MIGRATED', phrases: ['bonding curve', 'transitioning from pump fun', 'no raydium liquidity pool'] },
  { cls: 'lpProviders', code: 'LP_PROVIDERS_FEW', phrases: ['lp providers', 'liquidity providers'] },
  { cls: 'lpUnlocked', code: 'LP_UNLOCKED', phrases: ['lp unlocked', 'unlocked lp', 'lp not locked', 'lp not burned', 'liquidity unlocked', 'liquidity not locked', 'liquidity not burned'] },
  { cls: 'top1', code: 'TOP1_HOLDER', phrases: ['single holder', 'largest holder', 'top holder', 'top 1 holder', 'one holder'] },
  { cls: 'creator', code: 'CREATOR_HOLDS', phrases: ['creator holdings', 'creator balance', 'creator holds', 'creator owns', 'creator supply'] },
  { cls: 'insider', code: 'INSIDERS', phrases: ['insider', 'insiders', 'insider network', 'insider wallets', 'graph insiders'] },
  { cls: 'top10', code: 'TOP10_HOLDERS', phrases: ['top 10 holders', 'top ten holders', 'top holders', 'high ownership', 'holders ownership', 'wallet concentration', 'holder concentration', 'ownership concentration'] },
  { cls: 'correlation', code: 'HOLDER_CORRELATION', phrases: ['holder correlation', 'correlated holders'] },
  { cls: 'mutable', code: 'MUTABLE', phrases: ['mutable metadata', 'metadata mutable'] },
  { cls: 'lowLiq', code: 'LOW_LIQUIDITY', phrases: ['low liquidity'] },
  { cls: 'metadata', code: 'METADATA_MISSING', phrases: ['no social media', 'no file metadata', 'no website', 'no twitter', 'no metadata', 'missing metadata', 'no image'] },
  { cls: 'symbol', code: 'SYMBOL_MISMATCH', phrases: ['symbol mismatch', 'name mismatch'] }
];

// minuscolo, solo lettere e cifre separate da uno spazio ("Top 10 holders high ownership" -> "top 10 holders high ownership")
function normRiskName(name) {
  const str = String(name === undefined || name === null ? '' : name).toLowerCase();
  let out = '';
  let lastSpace = true;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charAt(i);
    const isAlnum = (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9');
    if (isAlnum) {
      out += ch;
      lastSpace = false;
    } else if (!lastSpace) {
      out += ' ';
      lastSpace = true;
    }
  }
  return out.trim();
}

// frase come sequenza di PAROLE INTERE nel nome normalizzato
function hasPhrase(normName, phrase) {
  return (' ' + normName + ' ').indexOf(' ' + phrase + ' ') >= 0;
}

function matchRugAlias(normName) {
  for (let i = 0; i < RUG_RISK_ALIASES.length; i++) {
    const ph = RUG_RISK_ALIASES[i].phrases;
    for (let k = 0; k < ph.length; k++) {
      if (hasPhrase(normName, ph[k])) return RUG_RISK_ALIASES[i];
    }
  }
  return null;
}

// livelli RugCheck normalizzati: danger | warn | info | unknown (livello assente o non riconosciuto)
function riskLevelOf(level) {
  const l = String(level === undefined || level === null ? '' : level).trim().toLowerCase();
  if (l === 'danger' || l === 'critical' || l === 'high' || l === 'severe' || l === 'error') return 'danger';
  if (l === 'warn' || l === 'warning' || l === 'medium' || l === 'caution') return 'warn';
  if (l === 'info' || l === 'good' || l === 'ok' || l === 'none' || l === 'safe' || l === 'low') return 'info';
  return 'unknown';
}

// percentuale di un rischio: dal valore, altrimenti dal nome ("Single Holder Ownership (>60%)"), altrimenti dalla descrizione
function riskPct(r) {
  const fromValue = parsePctText(r.value);
  if (fromValue !== null) return fromValue;
  const fromName = parsePctText(r.name);
  if (fromName !== null) return fromName;
  return parsePctText(r.description);
}

// Validazione dello schema del report summary: un report non valido NON e mai un PASS (verdetto ERROR)
function validateRugSummary(report) {
  if (!report || typeof report !== 'object' || Array.isArray(report)) return 'il report non e un oggetto';
  if (!Array.isArray(report.risks)) return 'campo risks mancante o non e un array';
  for (let i = 0; i < report.risks.length; i++) {
    const r = report.risks[i];
    if (!r || typeof r !== 'object' || typeof r.name !== 'string') return 'rischio #' + i + ' malformato';
  }
  return '';
}

// Classificazione pura di un report summary di RugCheck (testabile senza rete).
// ctx = { ageMin, dex, mint, pairAddress }. Ritorna { verdict: PASS|BLOCK|PENDING|ERROR, fatal[], warns[], points, ... }
//  PASS    = verifiche essenziali completate (LP bloccata/bruciata verificata) e rischio accettabile
//  BLOCK   = rischio grave confermato (anche un rischio DANGER non riconosciuto: politica fail-closed)
//  PENDING = informazione essenziale non ancora disponibile (mai convertita in PASS dal solo passare del tempo)
//  ERROR   = report non valido o errore tecnico
// SCORE: score globale di RugCheck (somma dei punteggi di tutti i rischi) e score_normalised (0-100) sono conservati per
// audit; RUG_MAX_SCORE si applica a residualScore = somma dei punteggi dei SOLI rischi non classificati (rischi gia gestiti
// da una regola esplicita non vengono contati due volte). Ogni etichetta di warning vale una volta sola.
function classifyRugReport(report, ctx) {
  const c = ctx || {};
  const out = {
    verdict: 'PASS', fatal: [], warns: [], points: 0, residualScore: 0, lockedPct: null, pendingWhy: '', sizeFactor: 1, unknown: [],
    audit: [], scoreRaw: null, scoreNormalised: null, lpEvidence: null, error: '', errorKind: '', duplicates: 0, token2022: false,
    canonicalHint: false
  };
  const invalid = validateRugSummary(report);
  if (invalid) {
    out.verdict = 'ERROR';
    out.error = 'schema: ' + invalid;
    out.errorKind = 'SCHEMA';
    return out;
  }
  const risks = report.risks;
  const dex = String(c.dex || '').toLowerCase();
  const ageMin = num(c.ageMin);
  const young = c.ageMin !== undefined && ageMin >= 0 && ageMin < RUG_LP_GRACE_MIN;
  const lockedParsed = numOrNull(report.lpLockedPct);
  const lockedKnown = lockedParsed !== null && lockedParsed >= 0 && lockedParsed <= 100.0001;
  const lockedRaw = lockedKnown ? lockedParsed : null;
  out.scoreRaw = numOrNull(report.score);
  out.scoreNormalised = numOrNull(report.score_normalised);
  let lpFlag = false;
  let lpLevel = '';
  let lpUnlockedPct = null;
  let mutableLevel = '';
  let holderRisk = false;
  let fewProviders = false;
  let unknownDanger = 0;
  const seen = {};

  function fatal(code) {
    if (out.fatal.indexOf(code) < 0) out.fatal.push(code);
  }
  // un etichetta di warning conta UNA volta sola (nessuna somma ripetuta per lo stesso rischio)
  function warn(label, pts) {
    if (out.warns.indexOf(label) >= 0) return;
    out.warns.push(label);
    out.points += pts;
  }
  function pend(why) {
    if (!out.pendingWhy) out.pendingWhy = why;
  }

  if (report.rugged === true) fatal('RUGGED');
  const tp = String(report.tokenProgram || '');
  const tt = String(report.tokenType || '').toLowerCase();
  out.token2022 = tp === TOKEN_2022_PROGRAM || tt.indexOf('token22') >= 0 || tt.indexOf('token-2022') >= 0 || tt.indexOf('2022') >= 0;

  for (let i = 0; i < risks.length; i++) {
    const r = risks[i];
    const rawName = String(r.name).trim();
    const nname = normRiskName(rawName);
    if (nname === '') continue;
    const level = riskLevelOf(r.level);
    const rscore = num(r.score);
    const pct = riskPct(r);
    const key = nname + '|' + String(r.value === undefined || r.value === null ? '' : r.value) + '|' + level;
    if (seen[key]) {
      out.duplicates++;
      continue;
    }
    seen[key] = 1;
    const entry = { name: rawName.slice(0, 60), level: level, value: r.value === undefined || r.value === null ? '' : String(r.value).slice(0, 40), score: rscore, cls: '', code: '', why: '' };
    if (out.audit.length < 40) out.audit.push(entry);
    if (level === 'info') {
      entry.cls = 'info';
      entry.why = 'voce informativa';
      continue;
    }
    // v3.3.0: il NOME di un rischio non puo declassarlo (revoked, renounced, disabled...). Conta solo il campo strutturato
    // level; le autorita si verificano sui campi mintAuthority/freezeAuthority (report completo e on-chain).
    const al = matchRugAlias(nname);
    if (!al) {
      // rischio NON classificato: warn = 6 punti; danger o livello sconosciuto = fail-closed (policy esplicita)
      entry.cls = 'unclassified';
      out.residualScore += rscore;
      out.unknown.push(rawName + ' (' + level + ')');
      if (level === 'warn') {
        warn(riskLabel(rawName), 6);
        entry.why = 'warning non classificato (6 punti)';
      } else {
        unknownDanger++;
        warn(riskLabel(rawName), 25);
        if (RUG_UNKNOWN_DANGER_POLICY === 'block') {
          fatal('UNKNOWN_DANGER');
          entry.why = 'danger non riconosciuto: BLOCK (fail-closed)';
        } else {
          pend('UNKNOWN_DANGER_REVIEW');
          entry.why = 'danger non riconosciuto: PENDING (revisione)';
        }
      }
      continue;
    }
    entry.cls = al.cls;
    entry.code = al.code;
    const strongNoPct = pct === null && (level === 'danger' || level === 'unknown');
    switch (al.cls) {
      case 'fatal':
        fatal(al.code);
        entry.why = 'rischio fatale';
        break;
      case 'rugged':
        fatal(hasPhrase(nname, 'creator') ? 'CREATOR_RUG' : 'RUGGED');
        entry.why = 'token o creator con rug';
        break;
      case 'transferFee':
        if ((pct !== null && pct > 3) || strongNoPct) {
          fatal('TRANSFER_FEE');
          entry.why = 'transfer fee elevata';
        } else {
          warn('TRANSFER_FEE_LOW', 10);
          entry.why = 'transfer fee bassa';
        }
        break;
      case 'premigration':
        pend('NOT_MIGRATED');
        entry.why = 'token non ancora migrato su una pool negoziabile';
        break;
      case 'lpProviders':
        fewProviders = true;
        warn('LP_PROVIDERS_FEW', 4);
        entry.why = 'pochi provider di LP';
        break;
      case 'lpUnlocked':
        lpFlag = true;
        lpLevel = level;
        if (pct !== null) lpUnlockedPct = pct;
        entry.why = 'LP non bloccata/bruciata segnalata';
        break;
      case 'top1':
        holderRisk = true;
        if ((pct !== null && pct >= RUG_MAX_TOP1_PCT) || strongNoPct) {
          fatal('TOP1_HOLDER');
          entry.why = 'holder singolo troppo concentrato';
        } else {
          warn('TOP1_HOLDER_WARN', 8);
          entry.why = 'holder singolo sotto soglia';
        }
        break;
      case 'creator':
        holderRisk = true;
        if ((pct !== null && pct >= RUG_MAX_TOP1_PCT) || strongNoPct) {
          fatal('CREATOR_HOLDS');
          entry.why = 'creator con quota elevata';
        } else {
          warn('CREATOR_HOLDS_WARN', 8);
          entry.why = 'creator con quota sotto soglia';
        }
        break;
      case 'insider':
        if ((pct !== null && pct >= 40) || (pct === null && level === 'danger')) {
          fatal('INSIDERS');
          entry.why = 'insider elevati';
        } else {
          warn('INSIDERS_WARN', 12);
          entry.why = 'insider sotto soglia';
        }
        break;
      case 'top10':
        holderRisk = true;
        if ((pct !== null && pct >= RUG_MAX_TOP10_PCT) || strongNoPct) {
          fatal('TOP10_HOLDERS');
          entry.why = 'concentrazione dei primi holder oltre soglia';
        } else {
          warn('TOP10_HOLDERS_WARN', 8);
          entry.why = 'concentrazione sotto soglia';
        }
        break;
      case 'correlation':
        if (level === 'danger') {
          fatal('HOLDER_CORRELATION');
          entry.why = 'holder correlati (possibile bundle)';
        } else {
          warn('HIGH_HOLDER_CORRELATION', 6);
          entry.why = 'correlazione tra holder';
        }
        break;
      case 'mutable':
        mutableLevel = level === 'danger' ? 'danger' : 'warn';
        entry.why = 'metadata mutabili';
        break;
      case 'lowLiq':
        warn('LOW_LIQUIDITY', 12);
        entry.why = 'liquidita bassa secondo RugCheck';
        break;
      case 'metadata':
        warn('METADATA_MISSING', 3);
        entry.why = 'metadata o social assenti';
        break;
      case 'symbol':
        warn('SYMBOL_MISMATCH', 6);
        entry.why = 'nome/simbolo non coerenti';
        break;
      default:
        break;
    }
  }

  // --- LP: la sicurezza NON dipende dal nome del DEX. Serve evidenza esplicita di LP bloccata/bruciata. ---
  const pumpOrigin = String(c.mint || '').slice(-4) === 'pump';
  out.canonicalHint = RUG_LP_TRUSTED_DEX.indexOf(dex) >= 0 && pumpOrigin;
  let locked = null;
  if (lockedKnown) locked = lockedRaw;
  else if (lpUnlockedPct !== null) locked = 100 - lpUnlockedPct;
  out.lockedPct = locked;
  out.lpEvidence = { source: 'summary', lockedPct: lockedRaw, flaggedUnlocked: lpFlag, providersFew: fewProviders, canonicalHint: out.canonicalHint };
  const young0 = locked !== null && locked <= 0.0001 && young;
  if (!lockedKnown && !lpFlag) {
    // nessuna informazione sulla LP: la verifica essenziale manca, MAI un PASS implicito
    pend('LP_LOCK_UNKNOWN');
  } else if (lpFlag || (lockedKnown && lockedRaw < RUG_MIN_LP_LOCKED_PCT)) {
    if (locked !== null && locked >= RUG_MIN_LP_LOCKED_PCT) {
      warn('LP_PARTIAL', 6);
    } else if ((locked === null || young0) && young) {
      pend('LP_NOT_INDEXED');
    } else if (fewProviders) {
      // LP non verificata in mano a pochi wallet: ritiro dell intera liquidita in una sola transazione
      fatal('LP_FEW_UNLOCKED');
    } else if (locked === null) {
      if (lpLevel === 'danger') fatal('LP_UNLOCKED');
      else pend('LP_LOCK_UNKNOWN');
    } else {
      fatal('LP_UNLOCKED');
    }
  }
  const lpConcern = lpFlag || (lockedKnown && lockedRaw < RUG_MIN_LP_LOCKED_PCT);

  // --- Metadata mutabili: fatali solo ad alto rischio ---
  if (mutableLevel) {
    if (mutableLevel === 'danger') fatal('MUTABLE_HIGH');
    else if (lpConcern || holderRisk || out.points >= 30) fatal('MUTABLE_RISK');
    else warn('MUTABLE_METADATA', 5);
  }

  if (unknownDanger >= 2) fatal('MULTI_DANGER');
  if (out.points >= RUG_MAX_POINTS) fatal('RISK_POINTS');
  if (out.residualScore > RUG_MAX_SCORE) fatal('RESIDUAL_SCORE');
  if (RUG_MAX_NORMALISED > 0 && out.scoreNormalised !== null && out.scoreNormalised > RUG_MAX_NORMALISED) fatal('SCORE_NORMALISED');

  out.verdict = out.fatal.length > 0 ? 'BLOCK' : (out.pendingWhy ? 'PENDING' : 'PASS');
  out.sizeFactor = out.points >= 40 ? 0.5 : (out.points >= 20 ? 0.75 : 1);
  return out;
}

function pickKey(o, keys) {
  if (!o || typeof o !== 'object') return undefined;
  for (let i = 0; i < keys.length; i++) {
    if (o[keys[i]] !== undefined && o[keys[i]] !== null) return o[keys[i]];
  }
  return undefined;
}

// Dati LP della POOL specifica dal report completo (mercati con indirizzo pubkey). Lettura difensiva: nomi di campo in
// camelCase o snake_case. NOTA: lo schema e dedotto dalla documentazione di terzi, non verificato su payload live.
function extractPoolLp(full, pairAddress) {
  const res = { marketFound: false, marketsCount: 0, lockedPct: null, providers: null, earliestUnlockMs: null, lockerCount: 0, marketType: '', source: 'full' };
  const markets = full && Array.isArray(full.markets) ? full.markets : [];
  res.marketsCount = markets.length;
  for (let i = 0; i < markets.length; i++) {
    const m = markets[i];
    if (!m || typeof m !== 'object') continue;
    const addr = pickKey(m, ['pubkey', 'address', 'pairAddress']);
    if (typeof addr === 'string' && addr === pairAddress) {
      res.marketFound = true;
      res.marketType = String(pickKey(m, ['marketType', 'market_type']) || '');
      const lp = m.lp && typeof m.lp === 'object' ? m.lp : {};
      const lk = numOrNull(pickKey(lp, ['lpLockedPct', 'lp_locked_pct']));
      res.lockedPct = lk !== null && lk >= 0 && lk <= 100.0001 ? lk : null;
      break;
    }
  }
  const prov = numOrNull(pickKey(full, ['totalLPProviders', 'total_lp_providers']));
  res.providers = prov !== null && prov >= 0 ? prov : null;
  const lockers = pickKey(full, ['lpLockers', 'lp_lockers']) || pickKey(full, ['lockers']);
  if (lockers && typeof lockers === 'object') {
    const vals = Array.isArray(lockers) ? lockers : Object.keys(lockers).map(function (k) { return lockers[k]; });
    for (let j = 0; j < vals.length; j++) {
      const ud = numOrNull(pickKey(vals[j], ['unlockDate', 'unlock_date']));
      res.lockerCount++;
      if (ud !== null && ud > 0) {
        const ms = ud < 1e12 ? ud * 1000 : ud;
        if (res.earliestUnlockMs === null || ms < res.earliestUnlockMs) res.earliestUnlockMs = ms;
      }
    }
  }
  return res;
}

// Verifiche sul report COMPLETO: autorita, rugged, commissioni di trasferimento e LP della pool specifica.
// Puo solo PEGGIORARE un PASS provvisorio (mai migliorare BLOCK/ERROR/PENDING).
function enrichRugWithFullReport(base, full, ctx) {
  const out = Object.assign({}, base, { fatal: base.fatal.slice(), warns: base.warns.slice(), audit: base.audit.slice() });
  const c = ctx || {};
  if (base.verdict !== 'PASS') return out;
  function fatal(code) {
    if (out.fatal.indexOf(code) < 0) out.fatal.push(code);
  }
  function warn(label, pts) {
    if (out.warns.indexOf(label) >= 0) return;
    out.warns.push(label);
    out.points += pts;
  }
  function pending(why) {
    out.pendingWhy = why;
    out.verdict = 'PENDING';
    return out;
  }
  // v3.3.0: senza l identita della pool non esiste un PASS; un report di un altro mint non si usa
  const pairAddress = typeof c.pairAddress === 'string' ? c.pairAddress.trim() : '';
  if (!pairAddress) return pending('POOL_UNIDENTIFIED');
  if (!full || typeof full !== 'object' || Array.isArray(full)) return pending('FULL_REPORT_INVALID');
  if (typeof full.mint === 'string' && full.mint && c.mint && full.mint !== c.mint) return pending('MINT_MISMATCH');
  if (full.rugged === true) fatal('RUGGED');
  const tokenObj = full.token && typeof full.token === 'object' ? full.token : {};
  const mintA = pickKey(full, ['mintAuthority', 'mint_authority']) !== undefined ? pickKey(full, ['mintAuthority', 'mint_authority']) : pickKey(tokenObj, ['mintAuthority', 'mint_authority']);
  const freezeA = pickKey(full, ['freezeAuthority', 'freeze_authority']) !== undefined ? pickKey(full, ['freezeAuthority', 'freeze_authority']) : pickKey(tokenObj, ['freezeAuthority', 'freeze_authority']);
  if (typeof mintA === 'string' && mintA.length > 0) fatal('MINT_AUTH');
  if (typeof freezeA === 'string' && freezeA.length > 0) fatal('FREEZE_AUTH');
  const tf = full.transferFee && typeof full.transferFee === 'object' ? numOrNull(full.transferFee.pct) : null;
  if (tf !== null && tf > 3) fatal('TRANSFER_FEE');

  const lp = extractPoolLp(full, pairAddress);
  out.lpEvidence = Object.assign({}, base.lpEvidence || {}, { source: 'full', matchedPool: lp.marketFound ? pairAddress : '', marketFound: lp.marketFound, poolLockedPct: lp.lockedPct, providers: lp.providers, lockerCount: lp.lockerCount, marketType: lp.marketType });
  if (!lp.marketFound) {
    out.pendingWhy = out.pendingWhy || 'POOL_NOT_INDEXED';
  } else if (lp.lockedPct === null) {
    out.pendingWhy = out.pendingWhy || 'LP_LOCK_UNKNOWN';
  } else {
    out.lockedPct = lp.lockedPct;
    if (lp.lockedPct < RUG_MIN_LP_LOCKED_PCT) {
      const young = c.ageMin !== undefined && num(c.ageMin) >= 0 && num(c.ageMin) < RUG_LP_GRACE_MIN;
      if (young && lp.lockedPct <= 0.0001) out.pendingWhy = out.pendingWhy || 'LP_NOT_INDEXED';
      else fatal(base.lpEvidence && base.lpEvidence.providersFew ? 'LP_FEW_UNLOCKED' : 'LP_UNLOCKED');
    }
  }
  if (lp.earliestUnlockMs !== null && lp.lockerCount > 0) {
    const remainingH = (lp.earliestUnlockMs - nowMs()) / 3600000;
    if (remainingH < RUG_MIN_LOCK_REMAINING_H) warn(remainingH < 0 ? 'LP_LOCK_EXPIRED' : 'LP_LOCK_EXPIRING', 8);
  }
  out.verdict = out.fatal.length > 0 ? 'BLOCK' : (out.pendingWhy ? 'PENDING' : 'PASS');
  out.sizeFactor = out.points >= 40 ? 0.5 : (out.points >= 20 ? 0.75 : 1);
  return out;
}

// Verifica on-chain INDIPENDENTE da RugCheck (getAccountInfo jsonParsed del mint): autorita attive ed estensioni Token-2022.
// Funzione pura: riceve result.value di getAccountInfo. Un campo authority assente NON equivale a null.
function classifyMintAccount(acct) {
  const out = { ok: false, fatal: [], warns: [], unknownExt: [], extensions: [], program: '', error: '' };
  if (!acct || typeof acct !== 'object') {
    out.error = 'account assente';
    return out;
  }
  const data = acct.data;
  const parsed = data && typeof data === 'object' ? data.parsed : null;
  const info = parsed && typeof parsed === 'object' ? parsed.info : null;
  if (!parsed || parsed.type !== 'mint' || !info || typeof info !== 'object') {
    out.error = 'account non e un mint decodificato';
    return out;
  }
  out.program = String(data.program || '');
  if (info.mintAuthority === undefined || info.freezeAuthority === undefined) {
    out.error = 'campi authority assenti';
    return out;
  }
  if (info.mintAuthority !== null) out.fatal.push('MINT_AUTH');
  if (info.freezeAuthority !== null) out.fatal.push('FREEZE_AUTH');
  const exts = Array.isArray(info.extensions) ? info.extensions : [];
  const benign = ['metadatapointer', 'tokenmetadata', 'groupmemberpointer', 'grouppointer', 'tokengroup', 'tokengroupmember', 'immutableowner',
    'memotransfer', 'cpiguard', 'interestbearingconfig', 'scaleduiamountconfig', 'mintcloseauthority', 'confidentialtransfermint', 'confidentialtransferfeeconfig'];
  for (let i = 0; i < exts.length; i++) {
    const e = exts[i] || {};
    const name = String(e.extension || e.type || '').toLowerCase();
    const st = e.state && typeof e.state === 'object' ? e.state : {};
    out.extensions.push(name);
    if (name === 'permanentdelegate') out.fatal.push('PERM_DELEGATE');
    else if (name === 'transferhook') {
      const hp = st.programId;
      if (hp !== null && hp !== undefined && hp !== '') out.fatal.push('TRANSFER_HOOK');
    } else if (name === 'nontransferable') out.fatal.push('NON_TRANSFERABLE');
    else if (name === 'transferfeeconfig') {
      const nf = st.newerTransferFee || st.olderTransferFee || {};
      const bps = numOrNull(nf.transferFeeBasisPoints);
      if (bps === null || bps > 300) out.fatal.push('TRANSFER_FEE');
      else if (bps > 0) out.warns.push('TRANSFER_FEE_LOW');
    } else if (name === 'defaultaccountstate') {
      if (String(st.accountState || st.state || '').toLowerCase() !== 'initialized') out.fatal.push('DEFAULT_FROZEN');
    } else if (name === 'pausableconfig') out.fatal.push('PAUSABLE');
    else if (benign.indexOf(name) < 0) out.unknownExt.push(name);
  }
  out.ok = true;
  return out;
}

async function fetchOnchainMint(mint) {
  const data = await fetchJson(SOLANA_RPC_URL, 7000, null, {
    method: 'POST', key: 'solana-rpc', retries: 1,
    body: { jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: [mint, { encoding: 'jsonParsed', commitment: 'confirmed' }] }
  });
  if (!data || typeof data !== 'object' || data.error) throw new Error('RPC: ' + (data && data.error && data.error.message ? String(data.error.message).slice(0, 60) : 'risposta non valida'));
  const value = data.result && data.result.value;
  if (!value) throw new Error('RPC: account non trovato');
  return classifyMintAccount(value);
}


// Classificazione pura di un report summary di RugCheck (testabile senza rete).
// ctx = { ageMin, dex }. Ritorna { verdict: PASS|BLOCK|PENDING, fatal[], warns[], points, ... }
function rugResult(base, extra) {
  const res = Object.assign({
    verdict: 'ERROR', fatal: [], warns: [], points: 0, sizeFactor: 1, pendingWhy: '', lockedPct: null, unknown: [],
    audit: [], lpEvidence: null, errorKind: '', onchain: null, expired: false, poolKey: '', identity: null
  }, base, extra || {});
  // solo PASS autorizza un ingresso: PENDING ed ERROR non diventano mai PASS
  res.pass = res.verdict === 'PASS';
  return res;
}

// Classe dell errore di rete/HTTP per la telemetria
function rugErrKind(err) {
  if (!err) return 'UNKNOWN';
  if (err.name === 'AbortError') return 'TIMEOUT';
  if (err.status === 429) return 'HTTP_429';
  if (err.code === 'COOLDOWN') return 'COOLDOWN';
  if (err.status !== undefined && err.status >= 500) return 'HTTP_5XX';
  if (err.status !== undefined) return 'HTTP_' + err.status;
  if (err instanceof SyntaxError) return 'INVALID_JSON';
  return 'NETWORK';
}

// Politica di attesa PROGRESSIVA per i PENDING: 30s, 60s, 120s, 240s, 480s, poi il token viene abbandonato
// (cooldown di 30 minuti): il passare del tempo NON trasforma mai un PENDING in PASS.
function pendingPolicy(mint, why, now) {
  if (!state.rugWatch) state.rugWatch = {};
  let w = state.rugWatch[mint];
  if (!w) {
    w = { firstAt: now, attempts: 0, lastWhy: why };
    state.rugWatch[mint] = w;
    state.funnel.rugPendingUnique = num(state.funnel.rugPendingUnique) + 1;
  }
  w.attempts++;
  w.lastWhy = why;
  w.lastAt = now;
  const waited = now - w.firstAt;
  if (w.attempts > RUG_PENDING_SCHEDULE_S.length || waited > RUG_PENDING_MAX_MIN * 60000) {
    return { expired: true, ttlMs: RUG_PENDING_EXPIRED_BAN_MS, attempts: w.attempts, waitedMs: waited };
  }
  return { expired: false, ttlMs: RUG_PENDING_SCHEDULE_S[w.attempts - 1] * 1000, attempts: w.attempts, waitedMs: waited };
}

function pruneRugWatch(now) {
  if (!state.rugWatch) return;
  const keys = Object.keys(state.rugWatch);
  for (let i = 0; i < keys.length; i++) {
    const w = state.rugWatch[keys[i]];
    if (now - num(w.lastAt || w.firstAt) > 2 * 60 * 60 * 1000) delete state.rugWatch[keys[i]];
  }
  const left = Object.keys(state.rugWatch);
  if (left.length > 300) {
    left.sort(function (a, b) { return num(state.rugWatch[a].lastAt) - num(state.rugWatch[b].lastAt); });
    for (let k = 0; k < left.length - 300; k++) delete state.rugWatch[left[k]];
  }
}

async function runRugCheckAgent(candidate) {
  const sid = state.sessionId;
  const now = nowMs();
  const key = poolKeyOf(candidate);
  const f = state.funnel;
  if (!key) {
    f.rugChecked++;
    f.rugPending++;
    bump(f.rugPendingWhy, 'POOL_UNIDENTIFIED');
    state.agents.rug = 'PENDING ' + candidate.ticker + ' (pool non identificata)';
    return rugResult({ verdict: 'PENDING', pendingWhy: 'POOL_UNIDENTIFIED' });
  }
  const hit = rugCache.get(key);
  if (hit && hit.until > now) {
    state.agents.rug = hit.res.verdict + ' ' + candidate.ticker + ' (cache)';
    return hit.res;
  }
  f.rugChecked++;
  state.agents.rug = 'Analisi ' + candidate.ticker + '...';
  const ctx = { ageMin: candidate.ageMin, dex: candidate.dex, mint: candidate.mint, pairAddress: candidate.pairAddress.trim() };
  let res;
  let ttl = RUG_CACHE_ERROR_MS;
  try {
    const report = await fetchJson('https://api.rugcheck.xyz/v1/tokens/' + candidate.mint + '/report/summary', 7000, null, { retries: 1 });
    const base = classifyRugReport(report, ctx);
    res = rugResult(base, { score: num(report && report.score) });
    if (res.verdict === 'PASS') {
      // verifica sulla POOL specifica (report completo, obbligatorio): puo solo peggiorare il verdetto
      try {
        const full = await fetchJson('https://api.rugcheck.xyz/v1/tokens/' + candidate.mint + '/report', 9000, null, { retries: 1 });
        res = rugResult(enrichRugWithFullReport(res, full, ctx), { score: res.score });
      } catch (err2) {
        res = rugResult(res, { verdict: 'PENDING', pendingWhy: 'FULL_REPORT_UNAVAILABLE', errorKind: rugErrKind(err2) });
      }
    }
    // verifica on-chain indipendente (solo con SOLANA_RPC_URL): autorita attive o estensioni Token-2022 pericolose
    if (res.verdict === 'PASS' && (SOLANA_RPC_URL || (res.token2022 && RUG_TOKEN2022_POLICY === 'verify'))) {
      let oc = null;
      if (SOLANA_RPC_URL) {
        try {
          oc = await fetchOnchainMint(candidate.mint);
        } catch (err3) {
          oc = { ok: false, error: err3 && err3.message ? String(err3.message).slice(0, 80) : 'errore', fatal: [], warns: [], unknownExt: [] };
        }
      }
      res = rugResult(applyOnchainCheck(res, oc), { score: res.score });
    }
    if (res.verdict === 'ERROR') {
      ttl = RUG_CACHE_ERROR_MS;
    } else {
      ttl = res.verdict === 'PASS' ? RUG_CACHE_OK_MS : (res.verdict === 'BLOCK' ? RUG_CACHE_BLOCK_MS : RUG_CACHE_PENDING_MS);
    }
  } catch (err) {
    if (err && err.status === 404) {
      res = rugResult({ verdict: 'PENDING', pendingWhy: 'NOT_INDEXED', warns: ['NOT_INDEXED'], errorKind: 'HTTP_404' });
      ttl = RUG_CACHE_PENDING_MS;
    } else {
      const kind = rugErrKind(err);
      res = rugResult({ verdict: 'ERROR', errorKind: kind }, { error: kind === 'TIMEOUT' ? 'timeout' : (err && err.message ? err.message : 'errore') });
      // dopo un 429 si rispetta il cooldown locale dell endpoint prima di riprovare
      const st429 = netStats.rugcheck;
      ttl = kind === 'HTTP_429' && st429 && st429.until > nowMs() ? Math.max(RUG_CACHE_ERROR_MS, st429.until - nowMs()) : RUG_CACHE_ERROR_MS;
    }
  }
  res.poolKey = key;
  res.identity = { chain: CHAIN, mint: candidate.mint, pairAddress: ctx.pairAddress };
  // un reset di sessione durante l attesa: il risultato non deve toccare lo stato della nuova sessione
  if (sessionChanged(sid)) return res;

  if (res.verdict === 'ERROR' && res.errorKind === 'SCHEMA') bump(f.rugErrKinds, 'SCHEMA');
  for (let u = 0; u < res.unknown.length; u++) {
    if (!rugUnknownSeen[res.unknown[u]]) {
      rugUnknownSeen[res.unknown[u]] = 1;
      addLog('RUGCHECK rischio non classificato (per taratura): ' + res.unknown[u]);
    }
  }
  for (let w = 0; w < res.warns.length; w++) bump(f.rugWarns, res.warns[w]);

  const tnow = nowMs();
  if (res.verdict === 'PASS' || res.verdict === 'BLOCK') {
    const watched = state.rugWatch && state.rugWatch[candidate.mint];
    if (watched) {
      f.rugPendingResolved = num(f.rugPendingResolved) + 1;
      f.rugPendingWaitMs = num(f.rugPendingWaitMs) + (tnow - num(watched.firstAt));
      delete state.rugWatch[candidate.mint];
    }
  }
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
    bump(f.rugPendingWhy, res.pendingWhy || 'ALTRO');
    const pp = pendingPolicy(candidate.mint, res.pendingWhy || 'ALTRO', tnow);
    ttl = pp.ttlMs;
    res.pendingAttempts = pp.attempts;
    if (pp.expired) {
      res.expired = true;
      f.rugPendingExpired = num(f.rugPendingExpired) + 1;
      setMintCooldown(candidate.mint, 'RUG_PENDING', RUG_PENDING_EXPIRED_BAN_MS);
      state.agents.rug = 'PENDING scaduto ' + candidate.ticker + ' (' + res.pendingWhy + ')';
      addLog('SKIP ' + candidate.ticker + ' RugCheck ancora in attesa (' + res.pendingWhy + ') dopo ' + pp.attempts + ' tentativi / ' + Math.round(pp.waitedMs / 60000) + ' min: abbandonato per 30 min, MAI promosso a PASS');
    } else {
      state.agents.rug = 'PENDING ' + candidate.ticker + ' (' + res.pendingWhy + ')';
      addLog('WAIT ' + candidate.ticker + ' RugCheck in attesa (' + res.pendingWhy + '), tentativo ' + pp.attempts + ', riprovo tra ' + Math.round(pp.ttlMs / 1000) + 's');
    }
    pruneRugWatch(tnow);
  } else {
    f.rugError++;
    bump(f.rugErrKinds, res.errorKind || 'UNKNOWN');
    state.stats.rugBlocks++;
    state.agents.rug = 'FAIL-CLOSED su ' + candidate.ticker;
    addLog('SKIP ' + candidate.ticker + ' RugCheck non utilizzabile (' + (res.errorKind || '') + ': ' + res.error + '), niente ingresso al buio');
  }
  rugCache.set(key, { until: nowMs() + ttl, res: res });
  return res;
}

// Integra l esito del controllo on-chain nel verdetto (mai migliorativo di BLOCK/PENDING/ERROR)
function applyOnchainCheck(res, oc) {
  const out = Object.assign({}, res, { fatal: res.fatal.slice(), warns: res.warns.slice() });
  out.onchain = oc ? { ok: !!oc.ok, error: oc.error || '', extensions: oc.extensions || [], program: oc.program || '' } : null;
  if (res.verdict !== 'PASS') return out;
  function fatal(code) {
    if (out.fatal.indexOf(code) < 0) out.fatal.push(code);
  }
  const needsExt = res.token2022 && RUG_TOKEN2022_POLICY !== 'allow';
  if (res.token2022 && RUG_TOKEN2022_POLICY === 'block') fatal('TOKEN2022');
  if (oc && oc.ok) {
    for (let i = 0; i < oc.fatal.length; i++) fatal(oc.fatal[i]);
    for (let j = 0; j < oc.warns.length; j++) {
      if (out.warns.indexOf(oc.warns[j]) < 0) {
        out.warns.push(oc.warns[j]);
        out.points += 5;
      }
    }
    if (oc.unknownExt.length > 0 && out.fatal.length === 0) out.pendingWhy = 'TOKEN2022_UNKNOWN_EXT';
  } else if (needsExt || RUG_REQUIRE_ONCHAIN) {
    // Token-2022 (o on-chain obbligatorio) senza verifica riuscita: informazione essenziale mancante
    if (out.fatal.length === 0) out.pendingWhy = needsExt ? 'TOKEN2022_UNVERIFIED' : 'ONCHAIN_UNAVAILABLE';
  } else if (oc && !oc.ok) {
    if (out.warns.indexOf('ONCHAIN_UNAVAILABLE') < 0) out.warns.push('ONCHAIN_UNAVAILABLE');
  }
  out.verdict = out.fatal.length > 0 ? 'BLOCK' : (out.pendingWhy ? 'PENDING' : 'PASS');
  return out;
}

// ============================================================================
// AGENTE 3: SIZER (capitale, serie di perdite, qualita del segnale, rischio RugCheck, liquidita)
// ============================================================================
// size = equity x SIZE_PCT x (dimezzamento dopo 2 perdite di fila) x fattore punteggio (0.70-1.00)
//        x fattore rug (1 / 0.75 / 0.5), con tetto all 1% della liquidita e alla cassa disponibile
//        meno la riserva per le fee di rete nel caso peggiore (tutti i retry).
// FLOOR DI EFFICIENZA (v3.1.0): se la size calcolata e sotto MIN_TRADE_USD sale a MIN_TRADE_USD (le fee fisse
// di rete pesano meno in percentuale), ma solo se i tetti di liquidita e cassa lo consentono.
// Perdita percentuale STIMATA per unita di size, con costi di esecuzione, impatto e scenario di stress:
// stop nominale + (fee AMM + slippage base + impatto) in ingresso e in uscita + fee di rete + gap oltre lo stop (stress)
function estimateLossPct(cand, sizeUsd) {
  const liq = Math.max(1, num(cand.liqUsd));
  const depth = cand.poolKind && cand.poolKind !== 'CPMM' ? CLMM_DEPTH_FACTOR : 1;
  const impactPct = 2 * sizeUsd / (liq * depth) * 100;
  const nominal = (1 - EX.stopLoss) * 100;
  const entryCost = FEE_SWAP_PCT + BASE_SLIPPAGE_PCT + impactPct;
  const exitCost = FEE_SWAP_PCT + BASE_SLIPPAGE_PCT + impactPct;
  const feeUsd = (txFeeTotalSol(false, 0) + txFeeTotalSol(true, 0)) * getSolUsd();
  const feePct = sizeUsd > 0 ? feeUsd / sizeUsd * 100 : 0;
  return { total: nominal + entryCost + exitCost + STRESS_EXTRA_LOSS_PCT + feePct, nominal: nominal, entryCost: entryCost, exitCost: exitCost, feePct: feePct, impactPct: impactPct };
}

// Rischio a mercato stimato delle posizioni aperte (USD): costo residuo non recuperato x perdita tipica (senza impatto)
function openRiskUsd() {
  let sum = 0;
  const lossFrac = ((1 - EX.stopLoss) * 100 + 2 * (FEE_SWAP_PCT + BASE_SLIPPAGE_PCT) + STRESS_EXTRA_LOSS_PCT) / 100;
  for (let i = 0; i < state.openPositions.length; i++) {
    const p = state.openPositions[i];
    sum += Math.max(0, num(p.outlayUsd) - num(p.realizedPartialUsd)) * (p.tp1 ? 0.25 : 1) * lossFrac * (num(p.tokens) > 0 ? 1 : 0);
  }
  return sum;
}

function exposureUsd() {
  let sum = 0;
  for (let i = 0; i < state.openPositions.length; i++) sum += Math.max(0, num(state.openPositions[i].costBasisRemaining));
  return sum;
}

// Size = budget di rischio / perdita percentuale stimata. Il minimo per trade NON supera mai il budget: se la posizione minima
// ammissibile e troppo grande rispetto al rischio consentito il candidato e RIFIUTATO (size 0).
// v3.3.0: calcolo puro (nessun effetto collaterale) con CODICE del motivo; formula e limiti invariati.
// bestCase = candidato ideale: serve a capire se un rifiuto vale per chiunque (globale) o solo per quel candidato.
function computeSize(cand, rug, bestCase) {
  const eq = calcTotalEquity();
  if (!(eq > 0)) return { size: 0, code: 'EQUITY', reason: 'Equity non positiva', notes: [], caps: [] };
  const notes = [];
  let f = 1;
  if (state.stats.consecutiveLosses >= CONSEC_LOSS_HALVE) {
    f *= 0.5;
    notes.push('serie perdente x0.5');
  }
  const scoreFactor = bestCase ? 1 : 0.7 + 0.3 * ramp(cand.score, MIN_ENTRY_SCORE, 85);
  f *= scoreFactor;
  const rugFactor = rug && rug.sizeFactor ? rug.sizeFactor : 1;
  if (rugFactor < 1) notes.push('warning rug x' + rugFactor.toFixed(2));
  f *= rugFactor;
  const rel = cand.reliability === undefined ? 1 : clamp(num(cand.reliability), 0, 1);
  if (rel < 1) {
    f *= 0.75 + 0.25 * rel;
    notes.push('dati incompleti x' + (0.75 + 0.25 * rel).toFixed(2));
  }
  if (cand.walletsVerified === false) {
    f *= UNVERIFIED_WALLETS_SIZE_FACTOR;
    notes.push('wallet non verificati x' + UNVERIFIED_WALLETS_SIZE_FACTOR.toFixed(2));
  }
  if (num(cand.ch5) > 20 || num(cand.ch1h) > 100) {
    f *= 0.75;
    notes.push('volatilita alta x0.75');
  }
  const riskBudget = eq * RISK_PER_TRADE_PCT / 100 * f;
  let size = riskBudget / 0.3;
  let est = estimateLossPct(cand, size);
  for (let i = 0; i < 3; i++) {
    size = riskBudget / (est.total / 100);
    est = estimateLossPct(cand, size);
  }
  const sizeByBudget = size;
  const caps = [];
  const legacyCap = eq * SIZE_PCT;
  if (size > legacyCap) {
    size = legacyCap;
    caps.push('tetto ' + Math.round(SIZE_PCT * 100) + '% equity');
  }
  const liqCap = cand.liqUsd * MAX_SIZE_LIQ_FRAC;
  if (size > liqCap) {
    size = liqCap;
    caps.push('tetto liquidita');
  }
  const feeReserveUsd = worstCaseSol(false) * getSolUsd();
  const maxAffordable = state.availableCash - feeReserveUsd;
  if (size > maxAffordable) {
    size = maxAffordable;
    caps.push('cassa');
  }
  const expRoom = eq * MAX_EXPOSURE_PCT / 100 - exposureUsd();
  if (size > expRoom) {
    size = expRoom;
    caps.push('esposizione ' + MAX_EXPOSURE_PCT + '%');
  }
  est = estimateLossPct(cand, Math.max(size, 0.01));
  const riskRoom = eq * MAX_OPEN_RISK_PCT / 100 - openRiskUsd();
  const sizeByAggRisk = riskRoom / (est.total / 100);
  if (size > sizeByAggRisk) {
    size = sizeByAggRisk;
    caps.push('rischio aggregato ' + MAX_OPEN_RISK_PCT + '%');
  }
  const out = { size: 0, code: '', reason: '', notes: notes, caps: caps, riskBudgetUsd: riskBudget, estLossPct: est.total, riskUsd: 0 };
  if (size < MIN_TRADE_USD) {
    if (maxAffordable < MIN_TRADE_USD) out.code = 'CASH';
    else if (expRoom < MIN_TRADE_USD) out.code = 'EXPOSURE';
    else if (legacyCap < MIN_TRADE_USD) out.code = 'TRADE_CAP';
    else if (liqCap < MIN_TRADE_USD) out.code = 'LIQUIDITY_CAP';
    else if (sizeByBudget >= MIN_TRADE_USD && sizeByAggRisk < MIN_TRADE_USD) out.code = 'OPEN_RISK';
    else out.code = 'BELOW_MIN';
    out.reason = 'Rifiutato: size ' + usd(Math.max(0, size)) + ' < minimo ' + usd(MIN_TRADE_USD) + ' (il minimo non supera il budget di rischio' + (caps.length ? '; ' + caps.join(', ') : '') + (notes.length ? '; ' + notes.join(', ') : '') + ')';
    return out;
  }
  est = estimateLossPct(cand, size);
  out.estLossPct = est.total;
  if (est.feePct > MAX_FEE_RATIO_PCT) {
    out.code = 'FEE_RATIO';
    out.reason = 'Rifiutato: fee di rete ' + est.feePct.toFixed(1) + '% della size > ' + MAX_FEE_RATIO_PCT + '%';
    return out;
  }
  const riskUsd = size * est.total / 100;
  out.size = round(size, 2);
  out.code = 'OK';
  out.riskUsd = riskUsd;
  out.reason = 'Size ' + usd(size) + ' | rischio ' + usd(riskUsd) + ' (' + (riskUsd / eq * 100).toFixed(1) + '% equity, perdita stimata ' + est.total.toFixed(1) + '%)' +
    (notes.length ? ' | ' + notes.join(', ') : '') + (caps.length ? ' | limiti: ' + caps.join(', ') : '');
  return out;
}

const SIZER_CATEGORY = {
  EQUITY: 'equity non positiva',
  CASH: 'cassa insufficiente (temporaneo)',
  EXPOSURE: 'esposizione massima raggiunta (temporaneo)',
  OPEN_RISK: 'rischio aperto massimo raggiunto (temporaneo)',
  TRADE_CAP: 'budget di rischio insufficiente (tetto per trade)',
  RISK_BUDGET: 'budget di rischio insufficiente',
  BELOW_MIN: 'size inferiore al minimo',
  LIQUIDITY_CAP: 'size inferiore al minimo (pool troppo piccola)',
  FEE_RATIO: 'fee di rete eccessive rispetto alla size'
};

function globalSizerReason(code, r) {
  const eq = calcTotalEquity();
  const minUsd = usd(MIN_TRADE_USD);
  if (code === 'RISK_BUDGET') {
    const est = estimateLossPct({ liqUsd: 1e15 }, MIN_TRADE_USD);
    return 'la posizione minima ' + minUsd + ' rischia circa ' + usd(MIN_TRADE_USD * est.total / 100) + ', il budget per trade nel caso migliore e ' + usd(r.riskBudgetUsd) +
      (state.stats.consecutiveLosses >= CONSEC_LOSS_HALVE ? ' (dimezzato dopo ' + state.stats.consecutiveLosses + ' perdite di fila)' : '');
  }
  if (code === 'CASH') return 'cassa ' + usd(state.availableCash) + ' al netto della riserva fee sotto il minimo ' + minUsd;
  if (code === 'EXPOSURE') return 'esposizione ' + usd(exposureUsd()) + ' su ' + usd(eq * MAX_EXPOSURE_PCT / 100) + ': spazio residuo sotto il minimo ' + minUsd;
  if (code === 'OPEN_RISK') return 'rischio aperto ' + usd(openRiskUsd()) + ' su ' + usd(eq * MAX_OPEN_RISK_PCT / 100) + ': non resta spazio per la posizione minima';
  if (code === 'TRADE_CAP') return 'tetto per trade ' + Math.round(SIZE_PCT * 100) + '% di ' + usd(eq) + ' = ' + usd(eq * SIZE_PCT) + ' sotto il minimo ' + minUsd;
  if (code === 'FEE_RATIO') return 'fee di rete oltre il ' + MAX_FEE_RATIO_PCT + '% della size anche nel caso migliore';
  return 'equity non positiva';
}

// Blocco GLOBALE: se nemmeno il candidato ideale ottiene una size, nessun candidato reale puo ottenerla
function sizerGlobalBlock() {
  const r = computeSize({ score: 100, liqUsd: 1e15, reliability: 1, walletsVerified: true, ch5: 0, ch1h: 0, poolKind: 'CPMM' }, null, true);
  if (r.size > 0) return null;
  const code = r.code === 'BELOW_MIN' ? 'RISK_BUDGET' : r.code;
  return { scope: 'global', code: code, category: SIZER_CATEGORY[code], reason: globalSizerReason(code, r) };
}

// Aggiorna e logga il blocco globale SOLO quando cambia: niente righe ripetute a ogni scansione
function updateSizerBlock() {
  const b = sizerGlobalBlock();
  const code = b ? b.code : '';
  if (code !== (state.sizerBlockCode || '')) {
    if (b) {
      addLog('SIZER blocco globale [' + b.code + '] ' + b.category + ': ' + b.reason);
      auditLog('sizer-block', { code: b.code, reason: b.reason });
    } else {
      addLog('SIZER sblocco (era ' + state.sizerBlockCode + ')');
      auditLog('sizer-unblock', { was: state.sizerBlockCode });
    }
    state.sizerBlockCode = code;
  }
  if (b) state.agents.sizer = 'BLOCCO globale: ' + b.category + ' - ' + b.reason;
  return b;
}

// Decisione del sizer con ambito: ok | candidate (si passa al successivo) | global (nessuno puo entrare)
function evaluateSizer(cand, rug) {
  const r = computeSize(cand, rug, false);
  if (r.size > 0) {
    state.agents.sizer = r.reason;
    return Object.assign(r, { scope: 'ok', category: '' });
  }
  const g = sizerGlobalBlock();
  if (g) {
    updateSizerBlock();
    state.agents.sizer = 'Rifiutato (BLOCCO globale, ' + g.category + '): ' + g.reason;
    return Object.assign(r, g);
  }
  state.agents.sizer = r.reason;
  return Object.assign(r, { scope: 'candidate', category: SIZER_CATEGORY[r.code] });
}

function runSizerAgent(cand, rug) {
  return evaluateSizer(cand, rug).size;
}

const sizerLogged = new Set();
function noteSizerReject(cand, sz) {
  state.lastSizerReject = { at: nowMs(), ticker: cand.ticker, mint: cand.mint, pairAddress: cand.pairAddress || '', code: sz.code, category: sz.category, reason: sz.reason };
  pushReject(cand.ticker, cand.mint, 'SIZE', sz.category + ': ' + sz.reason);
  const k = state.sessionId + '|' + cand.mint + '|' + sz.code;
  if (!sizerLogged.has(k)) {
    if (sizerLogged.size > 500) sizerLogged.clear();
    sizerLogged.add(k);
    addLog('SKIP ' + cand.ticker + ' [SIZE ' + sz.code + '] ' + sz.reason);
  }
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
const ENTRY_MAX_DRIFT_UP_PCT = envNum('ENTRY_MAX_DRIFT_UP_PCT', 12);
const ENTRY_MAX_DRIFT_DOWN_PCT = envNum('ENTRY_MAX_DRIFT_DOWN_PCT', 15);

// Costo di rete di UN tentativo in SOL: fee base + priority fee + Jito tip. Gli sblocchi urgenti
// (rug) moltiplicano priority e tip; ogni retry li aumenta ancora (RETRY_FEE_ESCALATION).
// ---------------------------------------------------------------------------
// MODELLO AMM (funzioni pure, usate dal paper adapter e dai test)
// ---------------------------------------------------------------------------
// Prodotto costante x*y = k con fee sull input: out = reserveOut * inEff / (reserveIn + inEff), inEff = in * (1 - fee)
function cpmmOut(reserveIn, reserveOut, amountIn, feeRate) {
  const inEff = amountIn * (1 - feeRate);
  if (!(reserveIn > 0) || !(reserveOut > 0) || !(inEff > 0)) return 0;
  return reserveOut * inEff / (reserveIn + inEff);
}

// Riserve di una pool dalle grandezze osservabili: liquidita USD totale (due lati) e prezzo mid.
// Per pool NON a prodotto costante (CLMM/DLMM/sconosciute) la profondita efficace e RIDOTTA da CLMM_DEPTH_FACTOR:
// stima prudenziale dichiarata, perche la liquidita concentrata fuori range non e eseguibile al prezzo corrente.
function poolReserves(liqUsd, midPrice, poolKind) {
  const liq = nonNegOrNull(liqUsd);
  const mid = posOrNull(midPrice);
  if (liq === null || mid === null) return null;
  const depth = !poolKind || poolKind === 'CPMM' ? 1 : CLMM_DEPTH_FACTOR;
  const quoteUsd = liq * depth / 2;
  return { quoteUsd: quoteUsd, tokens: quoteUsd / mid, depth: depth };
}

// Variabile normale standard (Box-Muller) dal generatore dell adapter (deterministico se l RNG e seedato)
function gaussFrom(rng) {
  const u1 = Math.max(1e-12, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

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
  const total = num(feeSol) + num(tipSol);
  if (num(state.gas.sol) < total) gasTopup(Math.max(GAS_TOPUP_SOL, total), 'forzata: saldo insufficiente');
  state.gas.sol = num(state.gas.sol) - total;
  state.gas.spentSol = num(state.gas.spentSol) + total;
  state.gas.tipsSol = num(state.gas.tipsSol) + num(tipSol);
  return total * getSolUsd();
}

// ---------------------------------------------------------------------------
// EXECUTION ADAPTER
// ---------------------------------------------------------------------------
// Contratto:
//   getQuote(req)  req = { side: buy|sell, mint, ticker, midPrice, liqUsd, decimals, slippageBps,
//                          urgent, extraSlipPct, amountUsd (buy) | amountTokens (sell) }
//                  -> { ok, ..., execPrice, impactPct, minOut } oppure { ok: false, error }
//   execute(quote, opts) opts = { maxAttempts, urgent, feeFn }
//                  -> FILL { ok, status, signature, attempts, side, mint, tokens, usdGross, usdNet,
//                            ammFeeUsd, execPrice, midPrice, slippagePct, slippageUsd, impactPct,
//                            feeSol, tipSol, error }
//   getBalances(mints) -> { sol, tokens: { mint: quantita } }  (usato per la riconciliazione)
class ExecutionAdapter {
  constructor(name) {
    this.name = name;
  }
  getMode() {
    return 'ABSTRACT';
  }
  async getQuote(req) {
    throw new Error('getQuote non implementato in ' + this.name);
  }
  async execute(quote, opts) {
    throw new Error('execute non implementato in ' + this.name);
  }
  async getBalances(mints) {
    throw new Error('getBalances non implementato in ' + this.name);
  }
}

// Simulazione realistica on-chain:
//  - pool a prodotto costante: prezzo medio di acquisto = mid x (1 + 2 x importo / liquidita),
//    prezzo medio di vendita = mid / (1 + 2 x controvalore / liquidita)
//  - slippage avverso fisso (latenza, MEV) + jitter casuale per ogni tentativo
//  - esito della transazione: EXPIRED (non atterrata, nessun costo), REVERTED (atterrata ma fallita:
//    paga fee base + priority, mai il tip), SLIPPAGE_EXCEEDED (minOut non rispettato), CONFIRMED
//  - retry automatici con fee crescenti fino a maxAttempts
//  - quantita di token arrotondate per difetto ai decimali del token (riconciliazione esatta)
class PaperExecutionAdapter extends ExecutionAdapter {
  constructor(rng, opts) {
    super('paper');
    this.rng = typeof rng === 'function' ? rng : Math.random;
    this.latencyMs = opts && opts.latencyMs !== undefined ? Math.max(0, num(opts.latencyMs)) : PAPER_LATENCY_MS;
  }

  getMode() {
    return 'PAPER';
  }

  // Preventivo. Errori di quote (NESSUN fill, nessun incasso inventato):
  //  PREZZO_NON_VALIDO | IMPORTO_NON_VALIDO | TOKEN_ZERO | LATO_NON_VALIDO
  //  NO_LIQUIDITY (liquidita misurata pari a 0) | INSUFFICIENT_LIQUIDITY (pool troppo piccola o recupero irrisorio)
  //  NO_ROUTE (prezzo obsoleto o liquidita sconosciuta: non esiste una quotazione eseguibile)
  async getQuote(req) {
    const mid = posOrNull(req.midPrice);
    const decimals = Number.isFinite(Number(req.decimals)) ? Math.floor(Number(req.decimals)) : DEFAULT_TOKEN_DECIMALS;
    const adverse = clamp((BASE_SLIPPAGE_PCT + num(req.extraSlipPct)) / 100, 0, 0.95);
    const feeRate = FEE_SWAP_PCT / 100;
    const bps = num(req.slippageBps);
    const kind = req.poolKind || 'CPMM';
    if (mid === null) return { ok: false, error: 'PREZZO_NON_VALIDO' };
    if (req.side !== 'buy' && req.side !== 'sell') return { ok: false, error: 'LATO_NON_VALIDO' };
    // prezzo non aggiornato: non esiste una quotazione, si rifiuta (mai un incasso a un prezzo vecchio)
    if (req.priceAt !== undefined && req.priceAt !== null) {
      const age = nowMs() - num(req.priceAt);
      if (age > SELL_MAX_PRICE_AGE_MS) return { ok: false, error: 'NO_ROUTE', detail: 'PRICE_STALE ' + Math.round(age / 1000) + 's' };
    }
    const liq = numOrNull(req.liqUsd);
    if (liq === null || liq < 0) return { ok: false, error: 'NO_ROUTE', detail: 'LIQUIDITA_SCONOSCIUTA' };
    if (liq === 0) return { ok: false, error: 'NO_LIQUIDITY', detail: 'pool svuotata' };
    if (liq < MIN_SELLABLE_LIQ_USD) return { ok: false, error: 'INSUFFICIENT_LIQUIDITY', detail: 'liquidita ' + liq.toFixed(2) + ' < ' + MIN_SELLABLE_LIQ_USD };
    const res = poolReserves(liq, mid, kind);
    if (!res || !(res.quoteUsd > 0)) return { ok: false, error: 'NO_ROUTE', detail: 'RISERVE_NON_VALIDE' };

    if (req.side === 'buy') {
      const spend = num(req.amountUsd);
      if (!(spend > 0)) return { ok: false, error: 'IMPORTO_NON_VALIDO' };
      const fee = spend * feeRate;
      const inEff = spend - fee;
      const tokensIdeal = cpmmOut(res.quoteUsd, res.tokens, inEff, 0);
      if (!(tokensIdeal > 0)) return { ok: false, error: 'TOKEN_ZERO' };
      const avgPrice = inEff / tokensIdeal;
      const impact = avgPrice / mid - 1;
      const execPrice = avgPrice * (1 + adverse);
      const tokens = floorDec(inEff / execPrice, decimals);
      if (!(tokens > 0)) return { ok: false, error: 'TOKEN_ZERO' };
      return {
        ok: true, side: 'buy', mint: req.mint, ticker: req.ticker, decimals: decimals, urgent: !!req.urgent,
        usdIn: spend, ammFeeUsd: fee, midPrice: mid, execPrice: execPrice,
        impactPct: impact * 100, expectedSlippagePct: (execPrice / mid - 1) * 100,
        tokensOut: tokens, minOut: tokens * (1 - bps / 10000), slippageBps: bps,
        poolKind: kind, poolDepth: res.depth, volPctPerSqrtSec: req.volPctPerSqrtSec, createdAt: nowMs()
      };
    }

    const tokensIn = num(req.amountTokens);
    if (!(tokensIn > 0)) return { ok: false, error: 'IMPORTO_NON_VALIDO' };
    const outNoFee = cpmmOut(res.tokens, res.quoteUsd, tokensIn, 0);
    const outNet = cpmmOut(res.tokens, res.quoteUsd, tokensIn, feeRate);
    const avgPrice = outNoFee / tokensIn;
    const grossExp = outNoFee * (1 - adverse);
    const netExp = outNet * (1 - adverse);
    const execPrice = grossExp / tokensIn;
    if (!(netExp > 0) || execPrice / mid < MIN_SELL_RECOVERY) {
      return { ok: false, error: 'INSUFFICIENT_LIQUIDITY', detail: 'recupero atteso ' + (execPrice / mid * 100).toFixed(2) + '% del mid' };
    }
    return {
      ok: true, side: 'sell', mint: req.mint, ticker: req.ticker, decimals: decimals, urgent: !!req.urgent,
      tokensIn: tokensIn, midPrice: mid, execPrice: execPrice,
      impactPct: (1 - avgPrice / mid) * 100, expectedSlippagePct: (1 - execPrice / mid) * 100,
      usdGrossExpected: grossExp, expectedNetUsd: netExp, minOut: netExp * (1 - bps / 10000), slippageBps: bps,
      poolKind: kind, poolDepth: res.depth, volPctPerSqrtSec: req.volPctPerSqrtSec, createdAt: nowMs()
    };
  }

  // Esecuzione con retry. Per ogni tentativo: ritardo di landing, movimento avverso del prezzo durante la latenza
  // (random walk, solo lato sfavorevole: stima prudenziale), jitter, rischio sandwich/MEV prudenziale (limitato dalla
  // tolleranza di slippage e da MEV_MAX_EXTRA_PCT) ed esito della transazione:
  //  QUOTE_EXPIRED (preventivo scaduto: mai inviata, nessun costo) | EXPIRED (non atterrata, nessun costo)
  //  REVERTED (atterrata e fallita: paga fee base + priority, mai il tip) | SLIPPAGE_EXCEEDED (minOut violato: paga fee)
  async execute(quote, opts) {
    const o = opts || {};
    const maxAttempts = Math.max(1, Math.floor(num(o.maxAttempts) || 1));
    const feeFn = typeof o.feeFn === 'function' ? o.feeFn : txFeeSol;
    const urgent = !!(o.urgent || quote.urgent);
    const failPct = urgent ? PAPER_TX_FAIL_PCT / 3 : PAPER_TX_FAIL_PCT;
    const jitterPct = urgent ? PAPER_FILL_JITTER_PCT / 2 : PAPER_FILL_JITTER_PCT;
    const volPct = num(quote.volPctPerSqrtSec) > 0 ? num(quote.volPctPerSqrtSec) : PAPER_VOL_PCT_PER_SQRT_S;
    const tolerance = num(quote.slippageBps) / 10000;
    let feeSol = 0;
    let attempts = 0;
    let lastErr = 'FALLITO';

    for (let a = 0; a < maxAttempts; a++) {
      if (nowMs() - num(quote.createdAt) > QUOTE_TTL_MS) {
        lastErr = 'QUOTE_EXPIRED';
        break;
      }
      attempts++;
      const fee = feeFn(urgent, a);
      if (this.latencyMs > 0) await sleepFn(this.latencyMs);
      const roll = this.rng() * 100;
      if (roll < failPct) {
        lastErr = 'EXPIRED';
        continue;
      }
      if (roll < failPct + PAPER_REVERT_PCT) {
        feeSol += fee.base + fee.priority;
        lastErr = 'REVERTED';
        continue;
      }
      const jitter = this.rng() * jitterPct / 100;
      const latAdv = volPct / 100 * Math.sqrt(this.latencyMs / 1000) * Math.abs(gaussFrom(this.rng));
      let mev = 0;
      if (this.rng() * 100 < MEV_SANDWICH_PROB_PCT) mev = Math.min(tolerance * MEV_SANDWICH_TOLERANCE_FRAC, MEV_MAX_EXTRA_PCT / 100);
      const adv = jitter + latAdv + mev;
      const signature = 'PAPER' + crypto.randomBytes(12).toString('hex');

      if (quote.side === 'buy') {
        const execPrice = quote.execPrice * (1 + adv);
        const tokens = floorDec((quote.usdIn - quote.ammFeeUsd) / execPrice, quote.decimals);
        if (!(tokens > 0) || tokens < quote.minOut) {
          feeSol += fee.base + fee.priority;
          lastErr = 'SLIPPAGE_EXCEEDED';
          continue;
        }
        return {
          ok: true, status: 'CONFIRMED', signature: signature, attempts: attempts, side: 'buy', mint: quote.mint,
          decimals: quote.decimals, tokens: tokens, usdGross: quote.usdIn, usdNet: quote.usdIn, ammFeeUsd: quote.ammFeeUsd,
          execPrice: execPrice, midPrice: quote.midPrice, impactPct: quote.impactPct,
          slippagePct: (execPrice / quote.midPrice - 1) * 100,
          // slippage in USD = valore pagato al netto della fee AMM meno il valore dei token al mid (identita esatta)
          slippageUsd: (quote.usdIn - quote.ammFeeUsd) - tokens * quote.midPrice,
          feeSol: feeSol + fee.base + fee.priority, tipSol: fee.tip, mevHit: mev > 0, poolKind: quote.poolKind, error: ''
        };
      }

      const f = 1 - adv;
      const gross = quote.usdGrossExpected * f;
      const net = quote.expectedNetUsd * f;
      const ammFee = gross - net;
      if (!(net >= quote.minOut)) {
        feeSol += fee.base + fee.priority;
        lastErr = 'SLIPPAGE_EXCEEDED';
        continue;
      }
      const execPriceS = gross / quote.tokensIn;
      return {
        ok: true, status: 'CONFIRMED', signature: signature, attempts: attempts, side: 'sell', mint: quote.mint,
        decimals: quote.decimals, tokens: quote.tokensIn, usdGross: gross, usdNet: net, ammFeeUsd: ammFee,
        execPrice: execPriceS, midPrice: quote.midPrice, impactPct: quote.impactPct,
        slippagePct: (1 - execPriceS / quote.midPrice) * 100,
        slippageUsd: quote.tokensIn * quote.midPrice - gross,
        feeSol: feeSol + fee.base + fee.priority, tipSol: fee.tip, mevHit: mev > 0, poolKind: quote.poolKind, error: ''
      };
    }

    return {
      ok: false, status: lastErr === 'EXPIRED' || lastErr === 'QUOTE_EXPIRED' ? 'EXPIRED' : 'FAILED', signature: '', attempts: attempts, side: quote.side,
      mint: quote.mint, decimals: quote.decimals, tokens: 0, usdGross: 0, usdNet: 0, ammFeeUsd: 0, execPrice: 0,
      midPrice: quote.midPrice, impactPct: 0, slippagePct: 0, slippageUsd: 0, feeSol: feeSol, tipSol: 0, error: lastErr
    };
  }

  // In paper i saldi coincidono per costruzione con lo stato: serve a verificare le invarianti
  async getBalances(mints) {
    const tokens = {};
    for (let i = 0; i < mints.length; i++) {
      let amt = 0;
      for (let k = 0; k < state.openPositions.length; k++) {
        if (state.openPositions[k].mint === mints[i]) amt = state.openPositions[k].tokens;
      }
      tokens[mints[i]] = amt;
    }
    return { sol: num(state.gas.sol), tokens: tokens };
  }
}

// ---------------------------------------------------------------------------
// LiveSolanaExecutionAdapter - INTERFACCIA FUTURA, VOLUTAMENTE DISATTIVATA
// Stesso contratto del PaperExecutionAdapter. Piano di implementazione (solo moduli nativi Node):
//  getQuote : GET quote Jupiter con slippageBps, price impact e route; stessa forma dell oggetto quote.
//  execute  : richiesta swap Jupiter con prioritizationFeeLamports; tip Jito in un bundle; la transazione
//             serializzata si firma con crypto.sign (ed25519 nativo) usando una chiave letta da variabile
//             ambiente (MAI nel repository); invio con sendBundle o sendTransaction; conferma con
//             getSignatureStatuses fino a scadenza del blockhash; in caso di timeout stato EXPIRED.
//             Il FILL riporta le quantita REALI lette dal wallet (getBalance e getTokenAccountsByOwner),
//             cosi applyBuyFill/applySellFill riconciliano token e USD esatti senza altre modifiche.
//  getBalances : saldo SOL e token del wallet on-chain, confrontato con state a ogni ciclo.
// Il costruttore RIFIUTA sempre: attivarlo richiede una modifica consapevole del codice.
// ---------------------------------------------------------------------------
class LiveSolanaExecutionAdapter extends ExecutionAdapter {
  constructor() {
    super('live');
    throw new Error('LiveSolanaExecutionAdapter disattivato: il bot funziona solo in PAPER TRADING');
  }
}

function createExecutionAdapter() {
  if (EXECUTION_MODE_REQUESTED !== 'paper') {
    console.error('[SYSTEM] EXECUTION_MODE=' + EXECUTION_MODE_REQUESTED + ' RIFIUTATO: il bot resta in PAPER TRADING.');
  }
  return new PaperExecutionAdapter();
}

let adapter = createExecutionAdapter();

// ---------------------------------------------------------------------------
// MOTORE ORDINI (decisione -> adapter -> fill -> contabilita)
// ---------------------------------------------------------------------------
let entriesInFlight = 0;
const orderLocks = new Set();

function rejectExec(code, c, reason) {
  state.funnel.execReject++;
  bump(state.funnel.reasons, code);
  pushReject(c.ticker, c.mint, code, reason);
  addLog('SKIP ' + c.ticker + ' [' + code + '] ' + reason);
}

// Costi di un ordine d ingresso fallito (nessuna posizione a cui attribuirli)
function chargeFailedEntry(fill) {
  state.stats.failedTx++;
  if (!(num(fill.feeSol) > 0)) return;
  const gasUsd = chargeGas(fill.feeSol, 0);
  state.availableCash -= gasUsd;
  state.feesPaid += gasUsd;
  state.stats.orphanFeesUsd = num(state.stats.orphanFeesUsd) + gasUsd;
}

// Costi di un ordine di uscita fallito: restano attribuiti alla posizione (esborso aggiuntivo)
function chargeFailedExit(pos, fill) {
  state.stats.failedTx++;
  if (!(num(fill.feeSol) > 0)) return;
  const gasUsd = chargeGas(fill.feeSol, 0);
  state.availableCash -= gasUsd;
  state.feesPaid += gasUsd;
  pos.feesUsd += gasUsd;
  pos.outlayUsd += gasUsd;
  pos.costBasisRemaining = pos.tokensBought > 0 ? pos.outlayUsd * pos.tokens / pos.tokensBought : 0;
  revalue(pos);
}

// INGRESSO. Ritorna la posizione aperta oppure null.
async function executeBuy(c, sizeUsd, meta, sid, info) {
  if (orderLocks.has(c.mint)) return null;
  orderLocks.add(c.mint);
  try {
    if (sessionChanged(sid)) return null;
    // 0) ordine duplicato e blocchi globali (kill switch, pausa, hard floor, blackout dei dati di mercato)
    if (state.openPositions.some(function (p) { return p.mint === c.mint; })) {
      rejectExec('EXEC', c, 'ordine duplicato: posizione gia aperta su questo mint');
      return null;
    }
    const blocked = entryBlockReason();
    if (blocked) {
      rejectExec('EXEC', c, 'ingresso vietato: ' + blocked);
      return null;
    }
    const sigAge = nowMs() - num(c.signalAt || nowMs());
    if (sigAge > ENTRY_MAX_SIGNAL_AGE_MS) {
      rejectExec('EXEC', c, 'segnale vecchio di ' + Math.round(sigAge / 1000) + 's (> ' + Math.round(ENTRY_MAX_SIGNAL_AGE_MS / 1000) + 's)');
      return null;
    }
    // identita della pool e verdetto di sicurezza riferito a QUESTA pool
    const poolKey = poolKeyOf(c);
    if (!poolKey) {
      rejectExec('EXEC', c, 'identita della pool mancante: ingresso rifiutato');
      return null;
    }
    if (!meta || meta.pass !== true) {
      rejectExec('EXEC', c, 'RugCheck non superato per questa pool');
      return null;
    }
    if (meta.poolKey && meta.poolKey !== poolKey) {
      rejectExec('EXEC', c, 'verifica RugCheck riferita a una pool diversa: ingresso rifiutato');
      return null;
    }
    // 1) gas: ingresso nel caso peggiore + rent ATA + riserva per le uscite
    const needSol = worstCaseSol(false) + ATA_RENT_SOL + exitReserveSol();
    if (!ensureGasFor(needSol, false)) {
      rejectExec('GAS', c, 'saldo SOL gas libero ' + gasFreeSol().toFixed(4) + ' < ' + needSol.toFixed(4));
      return null;
    }
    // 2) cassa: size + fee di rete nel caso peggiore
    const solUsd = getSolUsd();
    const feeReserveUsd = worstCaseSol(false) * solUsd;
    let size = sizeUsd;
    if (size + feeReserveUsd > state.availableCash) size = round(state.availableCash - feeReserveUsd, 2);
    if (size < MIN_TRADE_USD) {
      rejectExec('SIZE', c, 'cassa ' + usd(state.availableCash) + ' insufficiente');
      return null;
    }
    // 3) prezzo FRESCO e VERIFICATO: se non e verificabile l ingresso e RIFIUTATO (mai un dato vecchio)
    const fp = await freshEntryPrice(c);
    if (sessionChanged(sid)) return null;
    if (!fp.ok) {
      rejectExec('EXEC', c, 'prezzo fresco non verificabile (' + fp.reason + '): ingresso rifiutato');
      return null;
    }
    const mid = fp.price;
    const sigPrice = posOrNull(c.priceUsd);
    if (sigPrice === null) {
      rejectExec('EXEC', c, 'prezzo del segnale non valido');
      return null;
    }
    const drift = (mid / sigPrice - 1) * 100;
    if (drift > ENTRY_MAX_DRIFT_UP_PCT) {
      rejectExec('EXEC', c, 'prezzo +' + drift.toFixed(1) + '% dal segnale (> ' + ENTRY_MAX_DRIFT_UP_PCT + '%): inseguimento rifiutato');
      return null;
    }
    if (drift < -ENTRY_MAX_DRIFT_DOWN_PCT) {
      rejectExec('EXEC', c, 'prezzo ' + drift.toFixed(1) + '% dal segnale (< -' + ENTRY_MAX_DRIFT_DOWN_PCT + '%): momentum perso');
      return null;
    }
    // liquidita: SOLO quella riletta ORA sulla stessa pool del segnale; quella vista dallo scanner non autorizza nulla
    const sigLiq = nonNegOrNull(c.liqUsd);
    const liqEntry = nonNegOrNull(fp.dsLiq);
    if (liqEntry === null) {
      rejectExec('EXEC', c, 'liquidita della pool non verificabile al momento dell ingresso: ingresso rinviato');
      return null;
    }
    if (fp.dsPair && fp.dsPair !== String(c.pairAddress).trim()) {
      rejectExec('EXEC', c, 'la liquidita riletta appartiene a una pool diversa');
      return null;
    }
    if (liqEntry < MIN_LIQ_USD || !(liqEntry > 0)) {
      rejectExec('EXEC', c, 'liquidita fresca ' + usd(liqEntry, 0) + ' sotto il minimo ' + usd(MIN_LIQ_USD, 0));
      return null;
    }
    if (sigLiq !== null && liqEntry < sigLiq * 0.7) {
      rejectExec('EXEC', c, 'liquidita calata da ' + usd(sigLiq, 0) + ' a ' + usd(liqEntry, 0) + ' dal segnale');
      return null;
    }
    if (sessionChanged(sid)) return null;
    if (state.openPositions.length + Math.max(0, entriesInFlight - 1) >= MAX_POSITIONS) return null;

    // 4) quote
    const ch5 = numOrNull(c.ch5);
    const quote = await adapter.getQuote({
      side: 'buy', mint: c.mint, ticker: c.ticker, amountUsd: size, midPrice: mid, liqUsd: liqEntry,
      decimals: DEFAULT_TOKEN_DECIMALS, slippageBps: ENTRY_SLIPPAGE_BPS, urgent: false, poolKind: c.poolKind,
      volPctPerSqrtSec: ch5 !== null ? Math.max(0.05, Math.abs(ch5) / Math.sqrt(300)) : undefined
    });
    if (!quote.ok) {
      rejectExec('EXEC', c, 'quote rifiutata (' + quote.error + (quote.detail ? ': ' + quote.detail : '') + ')');
      return null;
    }
    if (quote.impactPct > MAX_ENTRY_IMPACT_PCT) {
      rejectExec('EXEC', c, 'price impact ' + quote.impactPct.toFixed(2) + '% > ' + MAX_ENTRY_IMPACT_PCT + '%');
      return null;
    }
    if (quote.expectedSlippagePct > MAX_ENTRY_SLIPPAGE_PCT) {
      rejectExec('EXEC', c, 'slippage atteso ' + quote.expectedSlippagePct.toFixed(2) + '% > ' + MAX_ENTRY_SLIPPAGE_PCT + '%');
      return null;
    }
    const maxPrice = sigPrice * (1 + ENTRY_MAX_DRIFT_UP_PCT / 100) * (1 + MAX_ENTRY_SLIPPAGE_PCT / 100);
    if (quote.execPrice > maxPrice) {
      rejectExec('EXEC', c, 'prezzo di esecuzione atteso oltre il massimo accettabile');
      return null;
    }

    // 5) esecuzione (con retry e fee crescenti)
    const fill = await adapter.execute(quote, { maxAttempts: EXEC_MAX_ATTEMPTS, urgent: false, feeFn: txFeeSol });
    if (sessionChanged(sid)) {
      addLog('SYSTEM Ordine ' + c.ticker + ' scartato: sessione cambiata durante l esecuzione');
      return null;
    }
    if (!fill.ok) {
      chargeFailedEntry(fill);
      auditLog('trade-entry-failed', { chain: CHAIN, mint: c.mint, pairAddress: c.pairAddress, ticker: c.ticker, status: fill.status, error: fill.error, attempts: fill.attempts, feeSol: fill.feeSol });
      rejectExec('EXEC', c, 'transazione ' + fill.status + ' dopo ' + fill.attempts + ' tentativi (' + fill.error + ')');
      return null;
    }
    // 6) riconciliazione: token ricevuti coerenti con la quote, poi contabilita in un blocco sincrono
    if (!(fill.tokens > 0) || fill.tokens < quote.minOut) {
      chargeFailedEntry(fill);
      rejectExec('EXEC', c, 'riconciliazione fallita: token ' + fill.tokens + ' < minOut ' + quote.minOut);
      return null;
    }
    const opened = applyBuyFill(c, fill, meta, mid, {
      liqUsd: liqEntry, liqAt: fp.dsAt || fp.at, priceSource: fp.source, priceAt: fp.at, divergencePct: fp.divergencePct,
      fresh: fp, sizer: info && info.sizer, requestedUsd: sizeUsd
    });
    await reconcileTokens(opened.mint, opened.tokens, opened.decimals, opened.tokensBought, sid);
    return opened;
  } finally {
    orderLocks.delete(c.mint);
  }
}

// Riconciliazione dei token con il saldo dell adapter (in paper coincide per costruzione; in live
// intercetta qualunque scarto tra quantita attese e quantita reali del wallet)
async function reconcileTokens(mint, expected, decimals, tokensBought, sid) {
  try {
    const bal = await adapter.getBalances([mint]);
    // la sessione puo essere cambiata durante l await: il nuovo stato non va MAI toccato da un ordine della vecchia sessione
    if (sessionChanged(sid)) return;
    const have = num(bal && bal.tokens ? bal.tokens[mint] : 0);
    const tol = Math.max(1 / Math.pow(10, decimals), num(tokensBought) * 1e-9);
    if (Math.abs(have - expected) > tol) {
      state.stats.reconcileMismatch = num(state.stats.reconcileMismatch) + 1;
      addLog('SYSTEM RECONCILE token ' + String(mint).slice(0, 6) + ': wallet ' + have + ' contro stato ' + expected);
    }
  } catch (err) {
    if (sessionChanged(sid)) return;
    addLog('SYSTEM RECONCILE saldo non leggibile (' + (err && err.message ? err.message : 'errore') + ')');
  }
}

// true se la sessione e cambiata rispetto a quella con cui e partita un operazione asincrona
function sessionChanged(sid) {
  return sid !== undefined && state.sessionId !== sid;
}

// Attesa breve (a passi, indipendente dall orologio) che un ordine in corso sullo stesso mint termini
async function waitForLock(mint, maxMs) {
  const steps = Math.max(1, Math.floor(maxMs / 50));
  for (let i = 0; i < steps; i++) {
    if (!orderLocks.has(mint)) return true;
    await sleepFn(50);
  }
  return !orderLocks.has(mint);
}

// Esito di una vendita impossibile (NO_LIQUIDITY / NO_ROUTE / INSUFFICIENT_LIQUIDITY): NESSUN fill, NESSUN incasso.
// La posizione resta aperta; dopo UNSELLABLE_AFTER_FAILS fallimenti (subito per liquidita zero) e marcata NON LIQUIDABILE
// e valutata a $0. La perdita per impossibilita di vendere e tenuta distinta dalle perdite di mercato.
function noteSellFailure(pos, code, detail, reason) {
  const now = nowMs();
  // nel Passaporto quando la causa cambia o ogni 10 minuti di blocco persistente, non a ogni tick
  if (pos.lastSellError !== code || now - num(pos.lastBlockedJournalAt) >= 10 * 60000) {
    pos.lastBlockedJournalAt = now;
    auditLog('trade-exit-blocked', Object.assign(passportIdentity(pos), { reason: reason || '', code: code, detail: detail || '', price: pos.currentPrice, mult: pos.mult, liquidityUsd: pos.liqUsd }));
  }
  pos.lastSellError = code;
  pos.sellFailures = num(pos.sellFailures) + 1;
  const hard = code === 'NO_LIQUIDITY';
  if (pos.sellState !== 'UNSELLABLE' && (hard || pos.sellFailures >= UNSELLABLE_AFTER_FAILS)) {
    pos.sellState = 'UNSELLABLE';
    pos.unsellableSince = now;
    state.stats.unsellableEvents = num(state.stats.unsellableEvents) + 1;
    revalue(pos);
    addLog('EXEC ' + pos.ticker + ' NON LIQUIDABILE (' + code + (detail ? ': ' + detail : '') + '): nessuna vendita simulata, valore marcato a $0');
    sendTelegramMessage('POSIZIONE NON LIQUIDABILE ' + pos.ticker + NL + 'Causa: ' + code + (detail ? ' (' + detail + ')' : '') + NL +
      'Nessun fill inventato: la posizione resta aperta, valore marcato a $0, si riprova a ogni tick.');
    auditLog('unsellable', Object.assign(passportIdentity(pos), { code: code, detail: detail || '' }));
  } else if (now - num(pos.lastSellLogAt) >= 60000) {
    pos.lastSellLogAt = now;
    addLog('EXEC Vendita ' + pos.ticker + ' impossibile (' + code + (detail ? ': ' + detail : '') + '), tentativo ' + pos.sellFailures);
  }
  return { ok: false, closed: false, error: code, detail: detail || '', unsellable: pos.sellState === 'UNSELLABLE', retryable: false };
}

// Chiusura contabile di una posizione NON LIQUIDABILE per troppo tempo: nessun incasso, nessun prezzo inventato.
// La perdita e il costo residuo mai recuperato (distinta dalle perdite di mercato: state.writeOffLossPaid).
function writeOffPosition(pos, why) {
  const idx = state.openPositions.indexOf(pos);
  if (idx < 0) return false;
  const now = nowMs();
  const lostBasis = Math.max(0, num(pos.costBasisRemaining));
  const tradeNet = pos.realizedPartialUsd - pos.outlayUsd;
  const tradePct = pos.sizeUsd > 0 ? tradeNet / pos.sizeUsd * 100 : 0;
  // il rent dell ATA con token dentro non e recuperabile; la riserva gas si libera
  state.gas.rentLockedSol = Math.max(0, num(state.gas.rentLockedSol) - num(pos.rentSol));
  state.gas.spentSol = num(state.gas.spentSol) + num(pos.rentSol);
  state.gas.reservedSol = Math.max(0, num(state.gas.reservedSol) - num(pos.gasReserveSol));
  state.writeOffLossPaid = num(state.writeOffLossPaid) + lostBasis;
  const st = state.stats;
  st.closed++;
  st.realizedPnl += tradeNet;
  st.sumPct = num(st.sumPct) + tradePct;
  st.writeOffs = num(st.writeOffs) + 1;
  if (tradeNet >= 0) {
    st.wins++;
    st.grossProfit = num(st.grossProfit) + tradeNet;
    st.consecutiveLosses = 0;
  } else {
    st.losses++;
    st.grossLoss = num(st.grossLoss) - tradeNet;
    st.consecutiveLosses++;
    if (st.consecutiveLosses > num(st.maxConsecutiveLosses)) st.maxConsecutiveLosses = st.consecutiveLosses;
  }
  const rec = {
    at: now, ticker: pos.ticker, mint: pos.mint, net: round(tradeNet, 4), pnlPct: round(tradePct, 2),
    peakMult: round(pos.peakMult, 2), heldMin: round((now - pos.openedAt) / 60000, 1), score: pos.entryScore,
    reason: 'WRITE-OFF non liquidabile: ' + why, writeOff: true, unsellable: true, lostBasis: round(lostBasis, 4),
    tradeId: pos.id, passport: closedPassport(pos)
  };
  state.closedTrades.unshift(rec);
  if (state.closedTrades.length > CLOSED_MAX) state.closedTrades.length = CLOSED_MAX;
  if (!st.worstTrade || tradeNet < num(st.worstTrade.net)) st.worstTrade = { ticker: pos.ticker, net: round(tradeNet, 4) };
  state.openPositions.splice(idx, 1);
  posRt.delete(pos.id);
  setMintCooldown(pos.mint, 'RUG WRITE-OFF');
  addLog('WRITE-OFF ' + pos.ticker + ' perdita ' + usd(lostBasis, 3) + ' (' + why + '): nessun incasso, nessun prezzo inventato');
  sendTelegramMessage('WRITE-OFF ' + pos.ticker + ' [PAPER]' + NL + 'Perdita per posizione non liquidabile: ' + usd(lostBasis, 3) + NL + 'Motivo: ' + why + NL + 'Nessun fill simulato.');
  auditLog('write-off', Object.assign(passportIdentity(pos), { closing: true, lostBasis: round(lostBasis, 4), why: why, pnlNetUsd: round(tradeNet, 4), durationMin: rec.heldMin, fill: null }));
  recordEquityPoint(true);
  saveState();
  return true;
}

// ---------------------------------------------------------------------------
// PASSAPORTO OPERATIVO (v3.3.0): identita e dati di ogni trade, scritti nell audit log esistente (audit.log).
// Ticker e nome sono solo etichette: l identita e chain + mint + pool. "at" = ora di RICEZIONE da parte del bot.
// ---------------------------------------------------------------------------
function passportIdentity(pos) {
  return { tradeId: pos.id, chain: CHAIN, mint: pos.mint, pairAddress: pos.pairAddress || '', dex: pos.dexId || pos.dex || '', quoteMint: pos.quoteMint || '', ticker: pos.ticker };
}

// prima il dato della coppia riletta all ingresso, altrimenti quello del segnale, ciascuno con la propria fonte e ora
function passportDatum(freshValue, freshSource, freshAt, signalValue, signalSource, signalAt) {
  if (posOrNull(freshValue) !== null) return { value: num(freshValue), source: freshSource, at: freshAt };
  if (posOrNull(signalValue) !== null) return { value: num(signalValue), source: signalSource, at: signalAt };
  return { value: null, source: '', at: 0 };
}

function buildPassport(pos, c, meta, ex, mid, fill) {
  const fp = ex.fresh || {};
  const sigAt = num(c.observedAt) || num(c.signalAt) || pos.openedAt;
  const sigSrc = c.dataSource || 'segnale scanner';
  const liqSrc = fp.liqSource || 'dexscreener /latest/dex/pairs';
  const freshAt = fp.dsAt || fp.at || pos.openedAt;
  return Object.assign(passportIdentity(pos), {
    v: 1,
    name: c.name || '',
    openedAt: pos.openedAt,
    marketCapUsd: passportDatum(fp.dsMarketCap, liqSrc, freshAt, c.marketCapUsd, sigSrc, sigAt),
    fdvUsd: passportDatum(fp.dsFdv, liqSrc, freshAt, c.fdvUsd, sigSrc, sigAt),
    liquidityUsd: { value: pos.entryLiqUsd, source: liqSrc, at: ex.liqAt || pos.openedAt },
    signalPriceUsd: { value: posOrNull(c.priceUsd), source: sigSrc, at: sigAt },
    freshPriceUsd: { value: mid, source: ex.priceSource || '', at: ex.priceAt || pos.openedAt },
    execPriceUsd: fill.execPrice,
    score: pos.entryScore,
    rug: meta ? meta.verdict : null
  });
}

// riepilogo nel trade chiuso (la traccia completa resta in audit.log)
function closedPassport(pos) {
  const p = pos.passport || {};
  return Object.assign(passportIdentity(pos), {
    openedAt: pos.openedAt, marketCapUsd: p.marketCapUsd || null, fdvUsd: p.fdvUsd || null, liquidityUsd: p.liquidityUsd || null
  });
}

function journalEntry(pos, c, meta, ex, fill, fees, gasUsd) {
  const fp = ex.fresh || {};
  const pp = pos.passport;
  const unknown = [];
  if (pp.marketCapUsd.value === null) unknown.push('market cap');
  if (pp.fdvUsd.value === null) unknown.push('FDV');
  if (c.explain && Array.isArray(c.explain.dataNotes)) c.explain.dataNotes.forEach(function (n) { unknown.push(n); });
  else if (c.walletsVerified === false) unknown.push('wallet unici NON verificati');
  if (fp.jup === null || fp.ds === null) unknown.push('prezzo fresco da una sola fonte');
  const rows = c.explain && Array.isArray(c.explain.rows) ? c.explain.rows.map(function (r) { return { k: r.k, pts: r.pts, max: r.max, known: r.known }; }) : [];
  auditLog('trade-entry', Object.assign(passportIdentity(pos), {
    name: pp.name,
    openedAt: pos.openedAt,
    market: { marketCapUsd: pp.marketCapUsd, fdvUsd: pp.fdvUsd, liquidityUsd: pp.liquidityUsd, signalLiquidityUsd: nonNegOrNull(c.liqUsd) },
    price: {
      signal: pp.signalPriceUsd,
      fresh: Object.assign({ jupiter: fp.jup === undefined ? null : fp.jup, dexscreenerPair: fp.ds === undefined ? null : fp.ds, divergencePct: ex.divergencePct === undefined ? null : ex.divergencePct }, pp.freshPriceUsd),
      execution: fill.execPrice
    },
    score: { total: pos.entryScore, components: rows, reliability: c.reliability === undefined ? null : c.reliability, unknown: unknown },
    rugcheck: meta ? { verdict: meta.verdict, poolKey: meta.poolKey || '', fatal: meta.fatal || [], warns: meta.warns || [], points: meta.points, sizeFactor: meta.sizeFactor, lpEvidence: meta.lpEvidence || null } : null,
    sizer: ex.sizer ? { size: ex.sizer.size, reason: ex.sizer.reason, estLossPct: ex.sizer.estLossPct, riskUsd: ex.sizer.riskUsd, notes: ex.sizer.notes, caps: ex.sizer.caps } : { size: ex.requestedUsd },
    execution: {
      requestedUsd: ex.requestedUsd, executedUsd: fill.usdGross, tokens: fill.tokens, midPrice: fill.midPrice, execPrice: fill.execPrice,
      slippagePct: fill.slippagePct, priceImpactPct: fill.impactPct, ammFeeUsd: fill.ammFeeUsd, networkFeeUsd: gasUsd, feesUsd: fees,
      feeSol: fill.feeSol, tipSol: fill.tipSol, attempts: fill.attempts, mevHit: !!fill.mevHit, simulatedSignature: fill.signature
    }
  }));
}

// stato della posizione al momento del trigger di uscita (prima della quote)
function exitTrigger(pos, reason, o, measured, liqRef) {
  let liqState = 'UNKNOWN';
  if (measured) liqState = liqRef === 0 ? 'EMPTY' : (nowMs() - num(pos.lastLiqAt) <= LIQ_STALE_MS ? 'MEASURED' : 'MEASURED_OLD');
  else if (liqRef !== null) liqState = 'ESTIMATED_FROM_ENTRY';
  return {
    at: nowMs(), reason: reason, kind: (o && o.kind) || '', price: pos.currentPrice, mult: pos.mult, peakMult: pos.peakMult,
    priceAt: pos.lastPriceAt, priceSource: pos.priceSource || '',
    liquidity: { usd: liqRef, state: liqState, at: measured ? pos.lastLiqAt : 0 }
  };
}

function journalExit(pos, fill, reason, o, r) {
  const sold = pos.tokensBought > 0 ? r.tokensSold / pos.tokensBought : 0;
  auditLog('trade-exit', Object.assign(passportIdentity(pos), {
    reason: reason, kind: (o && o.kind) || '', closing: r.closing,
    trigger: (o && o.trigger) || null,
    quote: { midPrice: fill.midPrice, priceImpactPct: fill.impactPct },
    fill: {
      execPrice: fill.execPrice, tokensSold: r.tokensSold, soldPct: round(r.soldPct, 4), usdGross: fill.usdGross, usdNet: r.net,
      slippagePct: fill.slippagePct, slippageUsd: fill.slippageUsd, ammFeeUsd: fill.ammFeeUsd, networkFeeUsd: r.gasUsd,
      feeSol: fill.feeSol, tipSol: fill.tipSol, attempts: fill.attempts, mevHit: !!fill.mevHit, simulatedSignature: fill.signature
    },
    peakMult: round(pos.peakMult, 4),
    durationMin: round((nowMs() - pos.openedAt) / 60000, 1),
    remainingPct: pos.remainingPct,
    pnlSaleUsd: round(r.net - pos.outlayUsd * sold, 4),                              // questa vendita
    pnlNetUsd: r.closing ? round(pos.realizedPartialUsd - pos.outlayUsd, 4) : null   // intero trade, alla chiusura
  }));
}

// Unico punto in cui un ingresso modifica cassa, gas, fee e crea la posizione
function applyBuyFill(c, fill, meta, mid, extra) {
  const ex = extra || {};
  const now = nowMs();
  const entryLiq = nonNegOrNull(ex.liqUsd);   // solo la liquidita riletta ora, mai quella dello scanner
  const gasUsd = chargeGas(fill.feeSol, fill.tipSol);
  const sizeUsd = fill.usdGross;
  const fees = fill.ammFeeUsd + gasUsd;
  const outlay = sizeUsd + gasUsd;

  state.availableCash -= outlay;
  state.feesPaid += fees;
  state.slippagePaid += fill.slippageUsd;

  // rent ATA (rimborsabile) e riserva per le uscite
  const rent = ATA_RENT_SOL;
  const reserve = exitReserveSol();
  if (num(state.gas.sol) < rent) gasTopup(Math.max(GAS_TOPUP_SOL, rent), 'forzata: rent ATA');
  state.gas.sol = num(state.gas.sol) - rent;
  state.gas.rentLockedSol = num(state.gas.rentLockedSol) + rent;
  state.gas.reservedSol = num(state.gas.reservedSol) + reserve;

  const pos = {
    id: crypto.randomBytes(4).toString('hex'),
    mint: c.mint,
    ticker: c.ticker,
    dex: c.dex,
    entryPrice: fill.execPrice,
    entryMid: mid,
    currentPrice: mid,
    tokens: fill.tokens,
    tokensBought: fill.tokens,
    decimals: fill.decimals,
    sizeUsd: sizeUsd,
    outlayUsd: outlay,
    costBasisRemaining: outlay,
    currentValueUsd: fill.tokens * mid,
    realizedPartialUsd: 0,
    remainingPct: 100,
    mult: 1,
    peakMult: 0,
    pnlUsd: 0,
    pnlPct: 0,
    feesUsd: fees,
    slippageUsd: fill.slippageUsd,
    entrySlippagePct: fill.slippagePct,
    entryLiqUsd: entryLiq,
    liqUsd: entryLiq,
    liqKnown: entryLiq !== null,
    lastLiqAt: entryLiq !== null ? (ex.liqAt || now) : 0,
    lastPriceAt: ex.priceAt ? ex.priceAt : now,
    priceSource: ex.priceSource || 'dexscreener',
    entryPriceDivergencePct: ex.divergencePct === undefined ? null : ex.divergencePct,
    pairAddress: c.pairAddress || '',
    quoteMint: c.quoteMint || '',
    poolKind: c.poolKind || 'CPMM',
    dexId: c.dexId || c.dex || '',
    sellState: 'OK',
    unsellableSince: 0,
    sellFailures: 0,
    lastSellError: '',
    tp1: false,
    tp2: false,
    tp3: false,
    openedAt: now,
    entryScore: round(c.score, 1),
    rentSol: rent,
    gasReserveSol: reserve,
    entrySig: fill.signature
  };
  pos.passport = buildPassport(pos, c, meta, ex, mid, fill);
  revalue(pos);
  state.openPositions.push(pos);
  posRt.set(pos.id, newRuntime(pos));
  state.funnel.entries++;
  journalEntry(pos, c, meta, ex, fill, fees, gasUsd);

  state.agents.executor = 'APERTO ' + pos.ticker + ' @ ' + priceFmt(fill.execPrice);
  addLog('ENTER ' + pos.ticker + ' size ' + usd(sizeUsd) + ' @ ' + priceFmt(fill.execPrice) + ' (slippage ' + fill.slippagePct.toFixed(2) +
    '%, fee ' + usd(fees, 3) + ', tentativi ' + fill.attempts + ', score ' + c.score.toFixed(0) + ', buyRatio ' + c.buyRatio.toFixed(0) +
    '%, liq ' + (entryLiq === null ? 'n/d' : usd(entryLiq, 0)) + ', pool ' + pos.pairAddress + ')');
  sendTelegramMessage('ENTER ' + pos.ticker + ' [PAPER]' + NL +
    'Size: ' + usd(sizeUsd) + ' @ ' + priceFmt(fill.execPrice) + NL +
    'Slippage: ' + fill.slippagePct.toFixed(2) + '% (impact ' + num(fill.impactPct).toFixed(2) + '%) | Fee: ' + usd(fees, 3) + NL +
    'Score: ' + c.score.toFixed(0) + ' | Buy Ratio: ' + c.buyRatio.toFixed(0) + '% | Liq: ' + usd(entryLiq, 0) + NL +
    'Eta pool: ' + c.ageMin.toFixed(0) + 'm | RugCheck: ' + (meta && meta.verdict ? meta.verdict : 'n/d') +
    (meta && meta.warns && meta.warns.length > 0 ? ' (' + meta.warns.length + ' warn)' : '') + NL +
    'Gas SOL: ' + num(state.gas.sol).toFixed(4));
  gasCheckLow();
  saveState();
  return pos;
}

// USCITA (parziale o totale). pctOfOriginal = percentuale della posizione ORIGINALE (tokensBought).
// opts = { urgent, extraSlipPct, flag }. Ritorna { ok, closed }.
async function executeSell(pos, pctOfOriginal, reason, opts, sid) {
  const o = opts || {};
  if (state.openPositions.indexOf(pos) < 0 || !(pos.tokens > 0)) return { ok: false, closed: false, error: 'NO_POSITION' };
  // idempotenza: un obiettivo (tp1/tp2/tp3) gia eseguito non si ripete
  if (o.flag && pos[o.flag] === true) return { ok: false, closed: false, error: 'DUPLICATE' };
  const urgent = !!o.urgent;
  // NO-BID: per definizione NON esiste una quotazione. Vendere a un ultimo prezzo noto con uno sconto inventato significherebbe
  // simulare un fill che il mercato non offre: la posizione risulta non liquidabile e si riprova a ogni tick.
  if (o.code === 'NOBID') return noteSellFailure(pos, 'NO_ROUTE', 'NO-BID: nessuna quotazione eseguibile', reason);
  if (orderLocks.has(pos.mint)) {
    // un ordine NON urgente cede il passo; uno URGENTE attende la fine dell ordine in corso invece di essere scartato
    if (!urgent) return { ok: false, closed: false, error: 'LOCKED' };
    const free = await waitForLock(pos.mint, 3000);
    if (!free || sessionChanged(sid) || state.openPositions.indexOf(pos) < 0 || !(pos.tokens > 0)) return { ok: false, closed: false, error: 'LOCKED' };
  }
  orderLocks.add(pos.mint);
  try {
    // quantita: percentuale dei token ORIGINALI (nessuna deriva da arrotondamenti ripetuti);
    // se la vendita copre il residuo, o lascia solo polvere, si chiude tutto
    let tokensToSell = floorDec(pos.tokensBought * pctOfOriginal / 100, pos.decimals);
    const dust = Math.max(1 / Math.pow(10, pos.decimals), pos.tokensBought * 1e-6);
    const closing = pctOfOriginal >= num(pos.remainingPct) - 0.0001 || tokensToSell >= pos.tokens - dust;
    if (closing || tokensToSell > pos.tokens) tokensToSell = pos.tokens;
    if (!(tokensToSell > 0)) return { ok: false, closed: false, error: 'IMPORTO_NON_VALIDO' };

    // gas: una uscita deve sempre poter essere pagata (ricarica forzata se serve)
    if (num(state.gas.sol) < worstCaseSol(urgent)) gasTopup(Math.max(GAS_TOPUP_SOL, worstCaseSol(urgent)), 'forzata per una uscita');

    // liquidita REALE se gia misurata (anche 0 = pool svuotata); solo senza alcuna misura si usa quella d ingresso (stima)
    const measured = pos.liqUsd !== null && pos.liqUsd !== undefined && num(pos.lastLiqAt) > 0;
    const liqRef = measured ? Math.max(0, num(pos.liqUsd)) : (num(pos.entryLiqUsd) > 0 ? num(pos.entryLiqUsd) : null);
    const trigger = exitTrigger(pos, reason, o, measured, liqRef);
    const quote = await adapter.getQuote({
      side: 'sell', mint: pos.mint, ticker: pos.ticker, amountTokens: tokensToSell, midPrice: pos.currentPrice,
      liqUsd: liqRef, decimals: pos.decimals, slippageBps: urgent ? URGENT_SLIPPAGE_BPS : EXIT_SLIPPAGE_BPS,
      urgent: urgent, extraSlipPct: o.extraSlipPct, priceAt: pos.lastPriceAt, poolKind: pos.poolKind
    });
    if (sessionChanged(sid) || state.openPositions.indexOf(pos) < 0) return { ok: false, closed: false, error: 'SESSION' };
    if (!quote.ok) return noteSellFailure(pos, quote.error, quote.detail || '', reason);

    const fill = await adapter.execute(quote, { maxAttempts: EXEC_MAX_ATTEMPTS, urgent: urgent, feeFn: txFeeSol });
    if (sessionChanged(sid)) return { ok: false, closed: false, error: 'SESSION' };
    if (state.openPositions.indexOf(pos) < 0) return { ok: false, closed: false, error: 'NO_POSITION' };
    if (!fill.ok) {
      // guasto transitorio (tx scaduta/fallita): costo delle fee imputato, si riprova; NON e impossibilita di vendere
      chargeFailedExit(pos, fill);
      auditLog('trade-exit-failed', Object.assign(passportIdentity(pos), { reason: reason, trigger: trigger, status: fill.status, error: fill.error, attempts: fill.attempts, feeSol: fill.feeSol }));
      pos.lastSellError = 'RETRYABLE_FAILURE';
      addLog('EXEC Vendita ' + pos.ticker + ' ' + fill.status + ' dopo ' + fill.attempts + ' tentativi (' + fill.error + '), riprovo al prossimo tick');
      return { ok: false, closed: false, error: 'RETRYABLE_FAILURE', status: fill.status, retryable: true };
    }
    // riconciliazione: i token venduti devono coincidere con quelli richiesti
    if (Math.abs(fill.tokens - tokensToSell) > Math.max(1e-9, tokensToSell * 1e-9)) {
      chargeFailedExit(pos, fill);
      addLog('SYSTEM Riconciliazione vendita ' + pos.ticker + ' fallita: venduti ' + fill.tokens + ' invece di ' + tokensToSell);
      return { ok: false, closed: false, error: 'RECONCILE' };
    }
    fill.closing = closing;
    const wasUnsellable = pos.sellState === 'UNSELLABLE';
    pos.sellState = 'OK';
    pos.sellFailures = 0;
    pos.unsellableSince = 0;
    pos.lastSellError = '';
    if (wasUnsellable) addLog('EXEC ' + pos.ticker + ' venduta dopo uno stato non liquidabile');
    const closed = applySellFill(pos, fill, reason, Object.assign({}, o, { trigger: trigger }));
    await reconcileTokens(pos.mint, closed ? 0 : pos.tokens, pos.decimals, pos.tokensBought, sid);
    return { ok: true, closed: closed };
  } finally {
    orderLocks.delete(pos.mint);
  }
}

// Unico punto in cui una vendita modifica cassa, token, costo residuo, fee e statistiche.
// Ritorna true se la posizione e stata chiusa.
function applySellFill(pos, fill, reason, o) {
  const gasUsd = chargeGas(fill.feeSol, fill.tipSol);
  const closing = !!fill.closing;
  const tokensSold = closing ? pos.tokens : fill.tokens;
  const soldPct = pos.tokensBought > 0 ? tokensSold / pos.tokensBought * 100 : 0;
  const net = fill.usdNet - gasUsd;
  const fees = fill.ammFeeUsd + gasUsd;

  state.availableCash += net;
  state.feesPaid += fees;
  // uscita d emergenza per rug: la perdita di valore NON e slippage di esecuzione, si contabilizza a parte
  if (o && o.rug) state.rugLossPaid = num(state.rugLossPaid) + fill.slippageUsd;
  else state.slippagePaid += fill.slippageUsd;
  pos.feesUsd += fees;
  pos.slippageUsd += fill.slippageUsd;
  pos.realizedPartialUsd += net;
  // quantita e costo residuo sono DERIVATI dai token rimasti: nessuna deriva cumulativa
  pos.tokens = closing ? 0 : Math.max(0, pos.tokens - tokensSold);
  pos.remainingPct = closing || pos.tokensBought <= 0 ? 0 : round(pos.tokens / pos.tokensBought * 100, 4);
  pos.costBasisRemaining = closing || pos.tokensBought <= 0 ? 0 : pos.outlayUsd * pos.tokens / pos.tokensBought;
  if (o && o.flag) {
    pos[o.flag] = true;
    if (pos.tp3) pos.tp2 = true;
    if (pos.tp2) pos.tp1 = true;
  }
  revalue(pos);
  journalExit(pos, fill, reason, o, { closing: closing, tokensSold: tokensSold, soldPct: soldPct, net: net, gasUsd: gasUsd });

  if (!closing) {
    addLog('TP ' + pos.ticker + ' (' + reason + ') venduto ' + soldPct.toFixed(1) + '%, incassato ' + usd(net) +
      ' (slippage ' + fill.slippagePct.toFixed(2) + '%, impact ' + num(fill.impactPct).toFixed(2) + '%)');
    state.agents.executor = 'TP ' + pos.ticker + ' (' + reason + ')';
    sendTelegramMessage('TP ' + pos.ticker + ' (' + reason + ')' + NL +
      'Venduto ' + soldPct.toFixed(1) + '% | Incassato ' + usd(net) + NL +
      'Residuo: ' + pos.remainingPct.toFixed(1) + '% | Mult: ' + pos.mult.toFixed(2) + 'x');
    saveState();
    return false;
  }

  // chiusura completa: rimborso rent ATA e rilascio riserva gas
  state.gas.sol = num(state.gas.sol) + num(pos.rentSol);
  state.gas.rentLockedSol = Math.max(0, num(state.gas.rentLockedSol) - num(pos.rentSol));
  state.gas.reservedSol = Math.max(0, num(state.gas.reservedSol) - num(pos.gasReserveSol));

  const tradeNet = pos.realizedPartialUsd - pos.outlayUsd;
  const tradePct = pos.sizeUsd > 0 ? tradeNet / pos.sizeUsd * 100 : 0;
  const st = state.stats;
  st.closed++;
  st.realizedPnl += tradeNet;
  st.sumPct = num(st.sumPct) + tradePct;
  if (tradeNet >= 0) {
    st.wins++;
    st.consecutiveLosses = 0;
    st.grossProfit = num(st.grossProfit) + tradeNet;
  } else {
    st.losses++;
    st.consecutiveLosses++;
    st.grossLoss = num(st.grossLoss) + (-tradeNet);
    if (st.consecutiveLosses > num(st.maxConsecutiveLosses)) st.maxConsecutiveLosses = st.consecutiveLosses;
  }

  const heldMin = round((nowMs() - pos.openedAt) / 60000, 1);
  const record = {
    at: nowMs(),
    ticker: pos.ticker,
    mint: pos.mint,
    net: round(tradeNet, 3),
    pnlPct: round(tradePct, 2),
    fees: round(pos.feesUsd, 3),
    reason: reason,
    peakMult: round(pos.peakMult, 2),
    heldMin: heldMin,
    score: pos.entryScore,
    tradeId: pos.id,
    passport: closedPassport(pos)
  };
  if (!st.bestTrade || record.net > st.bestTrade.net) st.bestTrade = { ticker: record.ticker, net: record.net };
  if (!st.worstTrade || record.net < st.worstTrade.net) st.worstTrade = { ticker: record.ticker, net: record.net };
  state.closedTrades.unshift(record);
  if (state.closedTrades.length > CLOSED_MAX) state.closedTrades.length = CLOSED_MAX;
  state.openPositions.splice(state.openPositions.indexOf(pos), 1);
  posRt.delete(pos.id);
  setMintCooldown(pos.mint, reason);

  addLog('EXIT ' + pos.ticker + ' (' + reason + ') Netto: ' + susd(tradeNet) + ' (' + tradePct.toFixed(1) + '%), fee ' + usd(pos.feesUsd, 3) +
    ', picco ' + num(pos.peakMult).toFixed(2) + 'x, durata ' + heldMin.toFixed(1) + ' min, score ingresso ' + num(pos.entryScore).toFixed(0));
  state.agents.executor = 'CHIUSO ' + pos.ticker + ': ' + reason;
  sendTelegramMessage('EXIT ' + pos.ticker + ' (' + reason + ')' + NL +
    'Netto: ' + susd(tradeNet) + ' (' + tradePct.toFixed(1) + '%)' + NL +
    'Fee totali: ' + usd(pos.feesUsd, 3) + ' | Slippage: ' + usd(pos.slippageUsd, 3) + NL +
    'Picco: ' + num(pos.peakMult).toFixed(2) + 'x | Durata: ' + heldMin.toFixed(1) + ' min | Score ingresso: ' + num(pos.entryScore).toFixed(0) + NL +
    'Equity: ' + usd(calcTotalEquity()));
  recordEquityPoint(true);
  gasCheckLow();
  saveState();
  return true;
}

// ============================================================================
// AGENTE 4: EXIT ENGINE (solo decisioni) + POSITION MONITOR (loop veloce)
// ============================================================================
// L exit engine NON vende: produce INTENTI di vendita {pct, reason, urgent, extraSlipPct, flag}
// che il monitor esegue in sequenza tramite executeSell (adapter). I flag tp1/tp2/tp3 si impostano
// SOLO dopo che la vendita e confermata: se la transazione fallisce, al tick dopo si riprova.
//
// RUG PROTECTION a piu livelli (tutti con prezzo e liquidita aggiornati ogni tick in ALERT MODE):
//  1. liquidita assoluta < $2.500 o crollata del 75% rispetto all ingresso
//  2. DRAIN DI LP: per un pool a prodotto costante liq e proporzionale alla radice del prezzo, quindi
//     k = liq / sqrt(prezzo) e costante. Un calo di k oltre il 55% dal massimo recente (o oltre il 40% in
//     una lettura) segnala rimozione di liquidita anche se il prezzo non si muove. Serve conferma su 2 letture.
//  3. CRASH ISTANTANEO: prezzo -50% in un solo tick
//  4. FLASH CRASH: prezzo -35% dal massimo degli ultimi 30s con liquidita sospetta (o dato liquidita
//     vecchio di oltre 60s); -55% basta da solo
//  5. NO-BID: prezzo assente per 30s per quel token mentre gli altri sono quotati
const posRt = new Map();

function kIndex(liq, price) {
  return liq > 0 && price > 0 ? liq / Math.sqrt(price) : 0;
}

// Indice k = liquidita / radice del prezzo: invariante SOLO in un pool a prodotto costante (CPMM).
// Per pool CLMM/DLMM/sconosciuti il segnale NON e disponibile (0). Con quote SOL si usano le grandezze
// espresse in SOL, cosi il movimento di SOL/USD non altera l indice.
function kIndexFor(pos, liq, price) {
  const kind = pos && pos.poolKind ? pos.poolKind : 'CPMM';
  if (kind !== 'CPMM') return 0;
  const l = posOrNull(liq);
  const p = posOrNull(price);
  if (l === null || p === null) return 0;
  if (pos && pos.quoteMint === SOL_MINT) {
    const su = getSolUsd();
    if (su > 0) return (l / su) / Math.sqrt(p / su);
  }
  return kIndex(l, p);
}

function newRuntime(pos) {
  // la liquidita misurata pari a 0 NON viene sostituita con quella d ingresso (k = 0: nessuna baseline inventata)
  const liqNow = nonNegOrNull(pos.liqUsd);
  const px = posOrNull(pos.currentPrice) !== null ? num(pos.currentPrice) : num(pos.entryPrice);
  const k = liqNow !== null ? kIndexFor(pos, liqNow, px) : kIndexFor(pos, num(pos.entryLiqUsd), num(pos.entryPrice));
  return {
    hist: [],
    spike: null,
    fresh: false,
    tickDropPct: 0,
    flashDropPct: 0,
    missSince: 0,
    kHist: k > 0 ? [k] : [],
    kPrev: k,
    drainHits: 0,
    drainRatio: 1,
    alertUntil: 0,
    outageSince: 0,
    // v3.1.0: istante dell ultimo aggiornamento di peakMult (parte dall apertura): serve al time stop intelligente
    lastPeakAt: num(pos.openedAt) || nowMs()
  };
}

// Fotografia serializzabile delle protezioni: un riavvio NON deve azzerare una condizione di rischio gia attivata
function snapshotRuntime(rt) {
  return {
    v: 1,
    hist: rt.hist.slice(-RT_PERSIST_HIST),
    spike: rt.spike || null,
    missSince: num(rt.missSince),
    kHist: rt.kHist.slice(-12),
    kPrev: num(rt.kPrev),
    drainHits: num(rt.drainHits),
    drainRatio: num(rt.drainRatio) || 1,
    alertUntil: num(rt.alertUntil),
    outageSince: num(rt.outageSince),
    lastPeakAt: num(rt.lastPeakAt)
  };
}

function restoreRuntime(pos) {
  const rt = newRuntime(pos);
  const sn = pos && pos.rtSnap;
  if (!sn || typeof sn !== 'object' || sn.v !== 1) return rt;
  if (Array.isArray(sn.hist)) {
    const h = [];
    for (let i = 0; i < sn.hist.length && h.length < RT_PERSIST_HIST; i++) {
      const e = sn.hist[i] || {};
      const t = numOrNull(e.t);
      const p = posOrNull(e.p);
      if (t !== null && p !== null) h.push({ t: t, p: p });
    }
    rt.hist = h;
  }
  if (sn.spike && posOrNull(sn.spike.price) !== null && numOrNull(sn.spike.t) !== null) rt.spike = { price: sn.spike.price, t: sn.spike.t };
  rt.missSince = Math.max(0, num(sn.missSince));
  if (Array.isArray(sn.kHist)) {
    const kh = [];
    for (let j = 0; j < sn.kHist.length; j++) {
      const kv = posOrNull(sn.kHist[j]);
      if (kv !== null) kh.push(kv);
    }
    if (kh.length > 0) rt.kHist = kh.slice(-12);
  }
  const kp = posOrNull(sn.kPrev);
  if (kp !== null) rt.kPrev = kp;
  rt.drainHits = Math.max(0, Math.floor(num(sn.drainHits)));
  const dr = posOrNull(sn.drainRatio);
  rt.drainRatio = dr !== null ? dr : 1;
  rt.alertUntil = Math.max(0, num(sn.alertUntil));
  rt.outageSince = Math.max(0, num(sn.outageSince));
  const lp = posOrNull(sn.lastPeakAt);
  if (lp !== null) rt.lastPeakAt = lp;
  return rt;
}

function snapshotAllRuntimes() {
  for (let i = 0; i < state.openPositions.length; i++) {
    const pos = state.openPositions[i];
    const rt = posRt.get(pos.id);
    if (rt) pos.rtSnap = snapshotRuntime(rt);
  }
}

function getRt(pos) {
  let rt = posRt.get(pos.id);
  if (!rt) {
    rt = restoreRuntime(pos);
    posRt.set(pos.id, rt);
  }
  return rt;
}

// Applica il dato di mercato del tick a una posizione: prezzo (con filtro anti-spike rialzista),
// liquidita (indice k), storico per il flash crash e assenza di quotazione (no-bid).
function ingestTick(pos, d, now, sources, opts) {
  const rt = getRt(pos);
  const globalOutage = !!(opts && opts.globalOutage);
  rt.fresh = false;
  rt.tickDropPct = 0;
  rt.flashDropPct = 0;
  const peakBefore = num(pos.peakMult);
  if (!d) {
    // assenza di quotazione. Durante un BLACKOUT GLOBALE non parte l orologio NO-BID (non e un evento del token):
    // si registra l inizio del blackout e la posizione resta con prezzo non aggiornato (marcatura prudente).
    if (globalOutage) {
      rt.missSince = 0;
      if (!rt.outageSince) rt.outageSince = now;
    } else if (!rt.missSince) {
      rt.missSince = now;
    }
    revalue(pos);
    if (num(pos.peakMult) > peakBefore) rt.lastPeakAt = now;
    return;
  }
  rt.missSince = 0;
  rt.outageSince = 0;
  const prev = pos.currentPrice;
  const gapMs = pos.lastPriceAt > 0 ? now - pos.lastPriceAt : 0;
  const price = d.price;
  let accepted = true;

  // FILTRO ANTI-SPIKE: un rialzo oltre SPIKE_UP_PCT in un solo tick si accetta solo se il tick
  // successivo lo conferma (evita TP e picchi falsi da una quotazione anomala). I cali si accettano subito.
  if (prev > 0 && price > prev * (1 + SPIKE_UP_PCT / 100)) {
    const confirmWindow = 3 * MONITOR_INTERVAL_MS + 5000;
    if (rt.spike && now - rt.spike.t <= confirmWindow && Math.abs(price - rt.spike.price) / rt.spike.price <= 0.25) {
      rt.spike = null;
    } else {
      rt.spike = { price: price, t: now };
      accepted = false;
    }
  } else {
    rt.spike = null;
  }

  if (accepted) {
    if (prev > 0 && price < prev && gapMs <= 30000) rt.tickDropPct = (1 - price / prev) * 100;
    pos.currentPrice = price;
    pos.priceSource = d.source;
    pos.dataQuality = d.quality || 'OK';
    pos.lastPriceAt = now;
    rt.fresh = true;
    rt.hist.push({ t: now, p: price });
    while (rt.hist.length > 0 && (now - rt.hist[0].t > FLASH_WINDOW_MS * 2 || rt.hist.length > 40)) rt.hist.shift();
    let hi = price;
    for (let h = 0; h < rt.hist.length; h++) {
      if (now - rt.hist[h].t <= FLASH_WINDOW_MS && rt.hist[h].p > hi) hi = rt.hist[h].p;
    }
    rt.flashDropPct = hi > 0 ? (1 - price / hi) * 100 : 0;
  }
  sources[d.source] = 1;

  // Liquidita della POOL monitorata. Indice k = liq / sqrt(prezzo): costante solo in un pool CPMM (vedi kIndexFor);
  // per CLMM/DLMM/sconosciuti il segnale di drain e non disponibile, restano i controlli su liquidita assoluta e relativa.
  const dLiq = d.liq === null || d.liq === undefined ? null : nonNegOrNull(d.liq);
  if (dLiq !== null) {
    const k = kIndexFor(pos, dLiq, pos.currentPrice);
    if (k > 0 && rt.kHist.length > 0) {
      let kPeak = 0;
      for (let i = 0; i < rt.kHist.length; i++) if (rt.kHist[i] > kPeak) kPeak = rt.kHist[i];
      const ratio = kPeak > 0 ? k / kPeak : 1;
      const step = rt.kPrev > 0 ? k / rt.kPrev : 1;
      rt.drainRatio = Math.min(ratio, step);
      if (ratio < LIQ_DRAIN_RATIO || step < LIQ_DRAIN_STEP) rt.drainHits++;
      else rt.drainHits = 0;
    }
    if (k > 0) {
      rt.kHist.push(k);
      if (rt.kHist.length > 12) rt.kHist.shift();
      rt.kPrev = k;
    }
    pos.liqUsd = dLiq;
    pos.liqKnown = true;
    pos.lastLiqAt = now;
    if (d.liqSource) pos.liqSource = d.liqSource;
    if (d.pairAddress && !pos.pairAddress) pos.pairAddress = d.pairAddress;
  }

  // una posizione marcata NON LIQUIDABILE torna normale solo con prezzo accettato e liquidita misurata sufficiente
  if (pos.sellState === 'UNSELLABLE' && accepted && dLiq !== null && dLiq >= MIN_SELLABLE_LIQ_USD) {
    pos.sellState = 'OK';
    pos.sellFailures = 0;
    pos.unsellableSince = 0;
    pos.lastSellError = '';
    addLog('EXEC ' + pos.ticker + ' di nuovo liquidabile (liquidita ' + usd(dLiq, 0) + ')');
  }

  if (rt.drainHits >= 1 || rt.flashDropPct >= 20 || rt.tickDropPct >= 20 || rt.missSince > 0) {
    rt.alertUntil = now + ALERT_MODE_MS;
  }
  revalue(pos);
  // v3.1.0: se il picco e stato aggiornato in questo tick, si ricorda quando
  if (num(pos.peakMult) > peakBefore) rt.lastPeakAt = now;
}

// Ritorna null oppure { code, reason } se la posizione va chiusa subito (uscita urgente)
function detectEmergency(pos, rt, now, globalOutage) {
  // liquidita: vale SOLO se misurata (null = mai misurata) e fresca. Zero e un dato reale: pool svuotata.
  const liqFresh = pos.liqUsd !== null && pos.liqUsd !== undefined && pos.lastLiqAt > 0 && now - pos.lastLiqAt <= LIQ_STALE_MS;
  if (liqFresh) {
    const crashedAbs = pos.liqUsd < LIQ_CRASH_ABS_USD;
    const crashedRel = pos.entryLiqUsd > 0 && pos.liqUsd < pos.entryLiqUsd * (1 - LIQ_CRASH_DROP);
    if (crashedAbs || crashedRel) {
      return { code: 'LIQ', reason: 'RUG/ILLIQUIDITA liq ' + usd(pos.liqUsd, 0) + ' (ingresso ' + usd(pos.entryLiqUsd, 0) + ')' };
    }
  }
  if (rt.drainHits >= 2) {
    return { code: 'DRAIN', reason: 'RUG/LP-DRAIN liquidita -' + ((1 - rt.drainRatio) * 100).toFixed(0) + '% oltre l effetto prezzo' };
  }
  if (rt.tickDropPct >= INSTANT_CRASH_PCT) {
    return { code: 'CRASH', reason: 'RUG/CRASH -' + rt.tickDropPct.toFixed(0) + '% in un tick' };
  }
  if (rt.flashDropPct >= FLASH_DROP_PCT) {
    const liqAge = pos.lastLiqAt > 0 ? now - pos.lastLiqAt : Infinity;
    const evidence = rt.drainHits >= 1 || liqAge > 60000;
    if (rt.flashDropPct >= FLASH_EXTREME_PCT || evidence) {
      return {
        code: 'FLASH',
        reason: 'RUG/FLASH-CRASH -' + rt.flashDropPct.toFixed(0) + '% in ' + Math.round(FLASH_WINDOW_MS / 1000) + 's' + (evidence ? ' con liquidita sospetta' : '')
      };
    }
  }
  if (!globalOutage && rt.missSince > 0 && now - rt.missSince >= NO_BID_MS) {
    return { code: 'NOBID', reason: 'RUG/NO-BID prezzo assente da ' + Math.round((now - rt.missSince) / 1000) + 's' };
  }
  return null;
}

// Tier del trailing dai flag persistenti: a ogni scaglione la frazione del picco scende
// (trailing piu largo) ma il floor sale.
// RECUPERO NETTO e BREAK-EVEN NETTO di una posizione.
//  - recoveredUsd = incassi parziali NETTI (gia al netto di fee AMM, slippage e fee di rete) accumulati con TP1/TP2
//  - capitalAtRiskUsd = parte dell esborso totale (size + fee di ingresso) NON ancora recuperata
//  - freeRoll = true solo se gli incassi netti coprono l intero esborso (TP1 a 1,75x NON lo garantisce automaticamente)
//  - mult/mid = prezzo (relativo/assoluto) al quale vendere TUTTO il residuo recupererebbe l esborso residuo, includendo
//    fee AMM, price impact della pool (modello a prodotto costante, profondita ridotta per CLMM), slippage base e fee di rete
//    di uscita. Se la pool non potra mai restituire l importo, feasible = false.
function netBreakEven(pos, liqOverride) {
  const outlay = num(pos.outlayUsd);
  const recovered = num(pos.realizedPartialUsd);
  const res = {
    feasible: false, mid: null, mult: null, requiredUsd: 0, recoveredUsd: recovered,
    recoveredPct: outlay > 0 ? recovered / outlay * 100 : 0, capitalAtRiskUsd: Math.max(0, outlay - recovered), freeRoll: outlay > 0 && recovered >= outlay
  };
  const a = num(pos.tokens);
  if (!(a > 0) || !(num(pos.entryPrice) > 0)) return res;
  const liqRaw = liqOverride !== undefined ? liqOverride : (pos.liqUsd !== null && pos.liqUsd !== undefined ? pos.liqUsd : num(pos.entryLiqUsd));
  const liq = numOrNull(liqRaw);
  if (liq === null || liq <= 0) return res;
  const depth = pos.poolKind && pos.poolKind !== 'CPMM' ? CLMM_DEPTH_FACTOR : 1;
  const Q = liq * depth / 2;
  const fee = FEE_SWAP_PCT / 100;
  const adv = clamp(BASE_SLIPPAGE_PCT / 100, 0, 0.95);
  const gasUsd = txFeeTotalSol(false, 0) * getSolUsd();
  const target = Math.max(0, outlay - recovered) + gasUsd;
  res.requiredUsd = target;
  const denom = (1 - adv) * Q - target;
  if (!(denom > 0)) return res;
  const v = target * Q / denom;
  const mid = v / (a * (1 - fee));
  res.feasible = true;
  res.mid = mid;
  res.mult = mid / pos.entryPrice;
  return res;
}

// volatilita realizzata dai tick recenti (% per minuto, stima con tick ogni ~5s); null se i dati sono insufficienti
function tickVolPct(rt) {
  const h = rt && rt.hist ? rt.hist : [];
  if (h.length < 6) return null;
  const rets = [];
  for (let i = 1; i < h.length; i++) {
    if (h[i - 1].p > 0) rets.push(h[i].p / h[i - 1].p - 1);
  }
  if (rets.length < 5) return null;
  let m = 0;
  for (let i = 0; i < rets.length; i++) m += rets[i];
  m /= rets.length;
  let v = 0;
  for (let i = 0; i < rets.length; i++) v += (rets[i] - m) * (rets[i] - m);
  v /= Math.max(1, rets.length - 1);
  return Math.sqrt(v) * Math.sqrt(12) * 100;
}

// Protezione anticipata del capitale PRIMA di TP1. Varianti (EX.earlyMode), tutte disattivate di default:
//  fixed      = dopo un rialzo di earlyTriggerPct% lo stop sale al break-even NETTO (+ margine)
//  dynamic_be = si arma quando il picco supera il break-even netto con margine doppio (soglia derivata dai costi reali)
//  vol_trail  = trailing anticipato: stop a picco x (1 - K x volatilita), attivo oltre +10%
// La superiorita di una variante NON e dimostrata: serve il confronto su dati storici (vedi backtest/).
function earlyProtectStop(pos, rt) {
  if (EX.earlyMode === 'off') return null;
  const be = netBreakEven(pos);
  const margin = 1 + EX.earlyMarginPct / 100;
  if (EX.earlyMode === 'fixed') {
    if (!be.feasible || pos.peakMult < 1 + EX.earlyTriggerPct / 100) return null;
    return { stop: be.mult * margin, label: 'fissa +' + EX.earlyTriggerPct + '% -> BE netto', be: be.mult };
  }
  if (EX.earlyMode === 'dynamic_be') {
    if (!be.feasible || pos.peakMult < be.mult * (1 + 2 * EX.earlyMarginPct / 100) + 0.05) return null;
    return { stop: be.mult * margin, label: 'BE dinamico', be: be.mult };
  }
  if (EX.earlyMode === 'vol_trail') {
    const sig = tickVolPct(rt);
    if (sig === null || pos.peakMult < 1.10) return null;
    const gap = clamp(EX.earlyVolK * sig / 100, 0.05, 0.30);
    return { stop: pos.peakMult * (1 - gap), label: 'trailing vol ' + (gap * 100).toFixed(0) + '%', be: be.feasible ? be.mult : null };
  }
  return null;
}

function trailTier(pos) {
  if (pos.tp3) return { n: 3, frac: TRAIL3_FRAC, floor: TRAIL3_FLOOR };
  if (pos.tp2) return { n: 2, frac: TRAIL2_FRAC, floor: TRAIL2_FLOOR };
  return { n: 1, frac: TRAIL1_FRAC, floor: TRAIL1_FLOOR };
}

// Regole di uscita asimmetriche valutate con il prezzo piu recente. Ritorna un array di intenti.
// priceFresh = true solo se questo tick ha portato un prezzo accettato per la posizione.
// rtOpt (opzionale) = runtime della posizione: fornisce lastPeakAt al time stop intelligente (se assente si
// usa posRt e, in mancanza, l apertura della posizione).
// GAP: se il prezzo salta oltre TP1 e TP2 nello stesso tick, gli intenti TP1 e TP2 escono in sequenza
// (e l eventuale flag moonbag), calcolati con lo stesso prezzo; il trailing del tick dopo usa lo scaglione nuovo.
function evaluateExits(pos, priceFresh, now, emergency, rtOpt) {
  const intents = [];
  if (emergency) {
    intents.push({ pct: 100, reason: emergency.reason, urgent: true, extraSlipPct: RUG_EXTRA_SLIPPAGE_PCT, flag: null, kind: 'RUG', code: emergency.code });
    return intents;
  }
  if (!priceFresh) return intents;
  const ageMin = (now - pos.openedAt) / 60000;

  // 1) Stop loss secco (uscita urgente: il prezzo sta scendendo)
  if (pos.mult <= EX.stopLoss) {
    intents.push({ pct: 100, reason: 'STOP LOSS -' + Math.round((1 - EX.stopLoss) * 100) + '%', urgent: true, extraSlipPct: 0, flag: null, kind: 'SL' });
    return intents;
  }
  // 1b) Protezione anticipata del capitale (varianti sperimentali, default off): prima di TP1
  if (!pos.tp1 && EX.earlyMode !== 'off') {
    const prot = earlyProtectStop(pos, rtOpt || posRt.get(pos.id) || null);
    if (prot && pos.mult <= prot.stop) {
      intents.push({
        pct: 100, reason: 'PROTEZIONE CAPITALE ' + prot.label + ' ' + prot.stop.toFixed(2) + 'x (picco ' + pos.peakMult.toFixed(2) + 'x)',
        urgent: false, extraSlipPct: 0, flag: null, kind: 'PROTECT'
      });
      return intents;
    }
  }
  // 2) Trailing a scaglioni dopo TP1. Il floor e il MAGGIORE tra il floor lordo del tier e il break-even NETTO reale
  // (fee AMM, impact, slippage, fee di rete): un TP1 che non ha recuperato tutto l esborso non e un free-roll.
  if (pos.tp1) {
    const t = trailTier(pos);
    let floorEff = t.floor;
    let floorTxt = '';
    if (EX.netBeFloor) {
      const be = netBreakEven(pos);
      if (be.feasible && be.mult > floorEff && be.mult < pos.mult) {
        floorEff = be.mult;
        floorTxt = ' [BE netto]';
      }
    }
    const trailStop = Math.max(floorEff, pos.peakMult * t.frac);
    if (pos.mult <= trailStop) {
      intents.push({
        pct: 100,
        reason: 'TRAILING STOP T' + t.n + ' ' + trailStop.toFixed(2) + 'x' + floorTxt + ' (picco ' + pos.peakMult.toFixed(2) + 'x)',
        urgent: false, extraSlipPct: 0, flag: null, kind: 'TRAIL'
      });
      return intents;
    }
  }
  // 3) Take profit scalari, in sequenza anche se il prezzo salta piu soglie insieme
  let tp1Done = pos.tp1;
  let tp2Done = pos.tp2;
  if (!tp1Done && pos.mult >= EX.tp1Mult) {
    intents.push({ pct: EX.tp1Pct, reason: 'TP1 ' + EX.tp1Mult.toFixed(1) + 'x', urgent: false, extraSlipPct: 0, flag: 'tp1', kind: 'TP' });
    tp1Done = true;
  }
  if (!tp2Done && tp1Done && pos.mult >= EX.tp2Mult) {
    intents.push({ pct: EX.tp2Pct, reason: 'TP2 ' + EX.tp2Mult.toFixed(1) + 'x', urgent: false, extraSlipPct: 0, flag: 'tp2', kind: 'TP' });
    tp2Done = true;
  }
  // TP3: nessuna vendita. Il residuo corre libero con trailing T3, senza tetto massimo
  if (!pos.tp3 && tp2Done && pos.mult >= EX.tp3Mult) {
    intents.push({ pct: 0, reason: 'MOONBAG', urgent: false, extraSlipPct: 0, flag: 'tp3', kind: 'FLAG' });
  }
  // 4) Time stop intelligente: dopo timeStopMin minuti sotto timeStopMult senza TP1 libera lo slot, MA solo se
  // il prezzo non e in pareggio o sopra e il picco non e stato aggiornato di recente (rt.lastPeakAt)
  if (intents.length === 0 && ageMin >= EX.timeStopMin && pos.mult < EX.timeStopMult && !pos.tp1) {
    const rtTs = rtOpt || posRt.get(pos.id) || null;
    const lastPeakAt = rtTs && num(rtTs.lastPeakAt) > 0 ? num(rtTs.lastPeakAt) : num(pos.openedAt);
    const holdByMult = pos.mult >= EX.timeStopHoldMult;
    const holdByPeak = now - lastPeakAt < TIME_STOP_PEAK_FRESH_MS;
    if (!holdByMult && !holdByPeak) {
      intents.push({ pct: 100, reason: 'TIME STOP ' + EX.timeStopMin + 'm', urgent: false, extraSlipPct: 0, flag: null, kind: 'TIME' });
    }
  }
  return intents;
}

function applyFlag(pos, flag) {
  if (flag === 'tp3') {
    pos.tp3 = true;
    pos.tp2 = true;
    pos.tp1 = true;
    addLog('MOONBAG ' + pos.ticker + ' oltre ' + TP3_MULT.toFixed(1) + 'x: residuo ' + num(pos.remainingPct).toFixed(1) +
      '% libero, trailing ' + Math.round(TRAIL3_FRAC * 100) + '% del picco (floor ' + TRAIL3_FLOOR.toFixed(2) + 'x)');
    sendTelegramMessage('MOONBAG ' + pos.ticker + NL +
      'Oltre ' + TP3_MULT.toFixed(1) + 'x | Mult: ' + pos.mult.toFixed(2) + 'x' + NL +
      'Residuo ' + num(pos.remainingPct).toFixed(1) + '% con trailing ' + Math.round(TRAIL3_FRAC * 100) + '% del picco (floor ' + TRAIL3_FLOOR.toFixed(2) + 'x)');
    saveState();
  } else {
    pos[flag] = true;
  }
}

// Esegue gli intenti di una posizione in ordine. Si ferma al primo ordine fallito o alla chiusura.
async function runExitIntents(pos, intents, sid) {
  for (let i = 0; i < intents.length; i++) {
    if (state.sessionId !== sid || state.openPositions.indexOf(pos) < 0) return;
    const it = intents[i];
    if (it.pct <= 0) {
      if (it.flag) applyFlag(pos, it.flag);
      continue;
    }
    const res = await executeSell(pos, it.pct, it.reason, { urgent: it.urgent, extraSlipPct: it.extraSlipPct, flag: it.flag, rug: it.kind === 'RUG', code: it.code, kind: it.kind }, sid);
    if (!res.ok || res.closed) return;
  }
}

// ============================================================================
// LOOP VELOCE: POSITION MONITOR (ogni 5s, solo con posizioni aperte)
// ============================================================================
let isMonitorRunning = false;
let isScannerRunning = false;
let shuttingDown = false;
let lastBooksCheckAt = 0;

// Registro dei reset della baseline giornaliera (ogni reset e tracciato e finisce nell audit trail)
function logBaselineReset(reason, fromEq, toEq, by) {
  if (!state.baselineLog) state.baselineLog = [];
  state.baselineLog.unshift({ t: nowMs(), reason: reason, from: round(num(fromEq), 4), to: round(num(toEq), 4), by: by || 'sistema' });
  if (state.baselineLog.length > 50) state.baselineLog.length = 50;
  auditLog('baseline-reset', { reason: reason, from: round(num(fromEq), 4), to: round(num(toEq), 4), by: by || 'sistema' });
}

function setPause(code, reason) {
  state.status = 'PAUSED';
  state.pauseCode = code;
  state.pauseReason = reason;
  auditLog('pause', { code: code, reason: reason });
}

function checkDrawdown() {
  const now = nowMs();
  const eq = calcTotalEquity();
  if (eq > state.peakEquity) state.peakEquity = eq;

  // Baseline giornaliera: si rinnova SOLO con il passare del tempo (24h) e ogni reset e registrato.
  // Ne /riprendi ne il rollover riattivano il bot; /riprendi non azzera MAI il drawdown giornaliero.
  if (!(num(state.dayStartEquity) > 0) || now - num(state.dayStartAt) >= DAY_MS) {
    logBaselineReset(num(state.dayStartEquity) > 0 ? 'rollover 24h' : 'inizializzazione', state.dayStartEquity, eq, 'sistema');
    state.dayStartEquity = eq;
    state.dayStartAt = now;
  }

  // Livello 2 - HARD FLOOR (% di startEquity): pausa definitiva, solo /reset sblocca
  const floorUsd = state.startEquity * HARD_FLOOR_PCT / 100;
  if (!state.hardHalt && eq < floorUsd) {
    state.hardHalt = true;
    setPause('HARD_FLOOR', 'HARD FLOOR: equity ' + usd(eq) + ' < ' + usd(floorUsd) + ' (' + HARD_FLOOR_PCT + '% di ' + usd(state.startEquity) + ')');
    addLog('SYSTEM Bot in PAUSA DEFINITIVA: ' + state.pauseReason);
    sendTelegramMessage('HARD FLOOR RAGGIUNTO' + NL + state.pauseReason + NL +
      'Pausa definitiva: nuovi ingressi bloccati, le posizioni aperte restano monitorate. Solo /reset ripristina il bot.');
    saveState();
    return;
  }

  // Livello 1 - DAILY DRAWDOWN: pausa manuale, si riprende solo con /riprendi quando il limite non e piu violato
  const ddDay = state.dayStartEquity > 0 ? (eq - state.dayStartEquity) / state.dayStartEquity * 100 : 0;
  if (state.status === 'ACTIVE' && ddDay <= -DAILY_DD_PCT) {
    setPause('DAILY_DD', 'Daily drawdown ' + ddDay.toFixed(1) + '% (limite -' + DAILY_DD_PCT + '%, base ' + usd(state.dayStartEquity) + ')');
    addLog('SYSTEM Bot messo in PAUSA: ' + state.pauseReason);
    sendTelegramMessage('STOP DAILY DRAWDOWN' + NL + state.pauseReason + NL +
      'Nuovi ingressi sospesi, le posizioni restano monitorate. /riprendi funziona solo dopo il rinnovo della baseline (24h) o se il limite non e piu violato.');
    saveState();
    return;
  }

  // Serie di perdite consecutive: pausa dopo CONSEC_LOSS_PAUSE perdite (dalla base impostata dall ultimo /riprendi)
  if (CONSEC_LOSS_PAUSE > 0 && state.status === 'ACTIVE') {
    const base = Math.min(num(state.lossStreakBase), num(state.stats.consecutiveLosses));
    if (num(state.stats.consecutiveLosses) - base >= CONSEC_LOSS_PAUSE) {
      setPause('LOSS_STREAK', num(state.stats.consecutiveLosses) + ' perdite consecutive (limite ' + CONSEC_LOSS_PAUSE + ')');
      state.pausedAt = now;
      addLog('SYSTEM Bot messo in PAUSA: ' + state.pauseReason);
      sendTelegramMessage('PAUSA PER SERIE DI PERDITE' + NL + state.pauseReason + NL + 'Riprendi con /riprendi dopo aver rivisto la strategia (attesa minima ' + Math.round(LOSS_STREAK_COOLDOWN_MS / 60000) + ' min).');
      saveState();
    }
  }
}

// /riprendi: NON modifica la baseline giornaliera. Rifiuta se il blocco e definitivo, se il kill switch e attivo o se il
// limite che ha causato la pausa e ancora violato. Ogni esito e nell audit trail.
function resumeBot(by) {
  const now = nowMs();
  const who = by || 'sconosciuto';
  if (state.hardHalt) {
    auditLog('resume-refused', { by: who, why: 'hard floor' });
    return { ok: false, message: 'Blocco definitivo (HARD FLOOR): solo /reset puo ripristinare il bot.' };
  }
  if (state.killSwitch) {
    auditLog('resume-refused', { by: who, why: 'kill switch' });
    return { ok: false, message: 'Kill switch attivo: usa /unkill per disattivarlo, poi /riprendi.' };
  }
  if (state.status === 'ACTIVE') return { ok: true, message: 'Il bot e gia attivo.' };
  const eq = calcTotalEquity();
  if (state.pauseCode === 'DAILY_DD') {
    const ddDay = state.dayStartEquity > 0 ? (eq - state.dayStartEquity) / state.dayStartEquity * 100 : 0;
    if (ddDay <= -DAILY_DD_PCT) {
      const waitMin = Math.max(0, Math.ceil((num(state.dayStartAt) + DAY_MS - now) / 60000));
      auditLog('resume-refused', { by: who, why: 'daily drawdown ancora violato', ddDay: round(ddDay, 2), waitMin: waitMin });
      return { ok: false, message: 'Daily drawdown ancora violato (' + ddDay.toFixed(1) + '%, limite -' + DAILY_DD_PCT + '%). La baseline giornaliera si rinnova tra ' + waitMin + ' min: /riprendi non la azzera.' };
    }
  }
  if (state.pauseCode === 'LOSS_STREAK') {
    const left = num(state.pausedAt) + LOSS_STREAK_COOLDOWN_MS - now;
    if (left > 0) {
      auditLog('resume-refused', { by: who, why: 'attesa dopo serie di perdite', leftMs: left });
      return { ok: false, message: 'Pausa per serie di perdite: attendi ancora ' + Math.ceil(left / 60000) + ' min prima di riprendere.' };
    }
    state.lossStreakBase = num(state.stats.consecutiveLosses);
  }
  const prev = state.pauseReason;
  state.status = 'ACTIVE';
  state.pauseReason = '';
  state.pauseCode = '';
  auditLog('resume', { by: who, previousReason: prev, equity: round(eq, 4), baseline: round(num(state.dayStartEquity), 4) });
  saveState();
  return { ok: true, message: 'Bot riattivato. La baseline giornaliera NON e stata modificata (' + usd(state.dayStartEquity) + ').' };
}

// Controllo periodico della contabilita: cassa attesa dai registri contro cassa reale
function booksHealthCheck() {
  const now = nowMs();
  if (now - lastBooksCheckAt < 10 * 60 * 1000) return;
  lastBooksCheckAt = now;
  const b = reconcileBooks();
  if (!b.ok) addLog('SYSTEM RECONCILE deriva cassa ' + usd(b.drift, 4) + ' (attesa ' + usd(b.expectedCash, 4) + ', reale ' + usd(b.cash, 4) + ')');
}

async function monitorPositions(sid) {
  const mints = state.openPositions.map(function (p) { return p.mint; });
  const pairsByMint = {};
  const now0 = nowMs();
  let alert = false;
  for (let i = 0; i < state.openPositions.length; i++) {
    const p0 = state.openPositions[i];
    // si monitora SEMPRE la pool dell ingresso (indirizzo salvato nella posizione)
    if (p0.pairAddress) pairsByMint[p0.mint] = p0.pairAddress;
    const r0 = posRt.get(p0.id);
    if (r0 && r0.alertUntil > now0) alert = true;
  }
  const data = await fetchMonitorData(mints, alert, pairsByMint);
  if (sessionChanged(sid)) return;

  const now = nowMs();
  const tradesBefore = state.stats.closed;
  const openBefore = state.openPositions.length;
  const sources = {};
  // blackout GLOBALE dei provider (non e l assenza di quotazione di un solo token): vedi assessMarketHealth
  const health = assessMarketHealth(data, now);
  const globalOutage = health.globalOutage;

  // 1) fase sincrona: dati -> prezzi -> intenti (nessun await, stato sempre coerente)
  const snapshot = state.openPositions.slice();
  const plans = [];
  for (let i = 0; i < snapshot.length; i++) {
    const pos = snapshot[i];
    ingestTick(pos, data.get(pos.mint), now, sources, { globalOutage: globalOutage });
    const rt = getRt(pos);
    pos.dataState = positionDataState(pos, rt, now, globalOutage);
    const emergency = detectEmergency(pos, rt, now, globalOutage);
    const intents = evaluateExits(pos, rt.fresh, now, emergency, rt);
    if (intents.length > 0) plans.push({ pos: pos, intents: intents });
  }

  // 2) fase di esecuzione: ordini in sequenza, con revalidazione dopo ogni await
  for (let j = 0; j < plans.length; j++) {
    if (sessionChanged(sid)) return;
    await runExitIntents(plans[j].pos, plans[j].intents, sid);
  }
  if (sessionChanged(sid)) return;

  // 3) posizioni NON LIQUIDABILI da troppo tempo: chiusura contabile senza fill (perdita distinta dalle perdite di mercato)
  if (UNSELLABLE_WRITEOFF_MIN > 0) {
    const open = state.openPositions.slice();
    for (let k = 0; k < open.length; k++) {
      const p = open[k];
      if (p.sellState === 'UNSELLABLE' && num(p.unsellableSince) > 0 && now - p.unsellableSince >= UNSELLABLE_WRITEOFF_MIN * 60000) {
        writeOffPosition(p, 'non liquidabile da ' + Math.round((now - p.unsellableSince) / 60000) + ' min (' + (p.lastSellError || 'n/d') + ')');
      }
    }
  }

  const srcText = Object.keys(sources).join('+') || 'nessun prezzo';
  let alertCount = 0;
  for (let a = 0; a < state.openPositions.length; a++) {
    const r1 = posRt.get(state.openPositions[a].id);
    if (r1 && r1.alertUntil > now) alertCount++;
  }
  state.agents.executor = 'Monitor ' + state.openPositions.length + ' posizioni | prezzi: ' + srcText + (alertCount > 0 ? ' | ALERT rug ' + alertCount : '') +
    (globalOutage ? ' | BLACKOUT DATI' : '');
  checkDrawdown();
  recordEquityPoint(state.stats.closed !== tradesBefore || state.openPositions.length !== openBefore);
  gasCheckLow();
  saveStateIfDue();
}

// Manutenzione periodica, indipendente da scanner e monitor.
// Il monitor non parte senza posizioni; lo scanner storico usciva subito se lo status non era ACTIVE.
// Senza questa funzione un bot in pausa e flat non rinnovava la baseline e non salvava lo stato.
function housekeeping() {
  if (shuttingDown || instanceStandby) return;
  checkDrawdown();
  recordEquityPoint(false);
  booksHealthCheck();
  gasCheckLow();
  saveStateIfDue();
}

async function monitorTick() {
  if (shuttingDown || isMonitorRunning || instanceStandby) return;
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
  if (shuttingDown || instanceStandby) return;
  // Anche in pausa e senza posizioni: altrimenti la baseline delle 24h non si rinnova mai
  // e /riprendi resta rifiutato per sempre dopo che le posizioni sono state chiuse.
  if (!isScannerRunning) housekeeping();
  if (shuttingDown || isScannerRunning || instanceStandby) return;
  if (state.status !== 'ACTIVE') return;
  if (state.openPositions.length + entriesInFlight >= MAX_POSITIONS) {
    state.agents.scanner = 'Slot pieni (' + state.openPositions.length + '/' + MAX_POSITIONS + ') - Monitoraggio';
    return;
  }
  isScannerRunning = true;
  const sid = state.sessionId;
  try {
    await refreshSolPriceIfStale();
    if (sessionChanged(sid)) return;
    // salute dei dati di mercato: senza posizioni il monitor non gira, quindi si usa una sonda leggera (solo Jupiter/SOL)
    if (state.openPositions.length === 0) {
      const probe = await fetchMonitorData([], false, {});
      if (sessionChanged(sid)) return;
      assessMarketHealth(probe, nowMs(), { idle: true });
    }
    const blocked = entryBlockReason();
    if (blocked) {
      state.agents.scanner = 'Ingressi sospesi: ' + blocked;
      return;
    }
    const scan = await runScannerAgent();
    if (sessionChanged(sid)) return;
    const candidates = scan.candidates;
    let rugChecks = 0;
    const deferred = [];
    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      if (shuttingDown || sessionChanged(sid)) break;
      if (state.status !== 'ACTIVE' || state.openPositions.length + entriesInFlight >= MAX_POSITIONS) break;
      // blocchi GLOBALI: nessun candidato successivo potrebbe entrare
      if (entryBlockReason() || updateSizerBlock()) break;
      if (state.openPositions.some(function (p) { return p.mint === cand.mint; })) continue;
      if (isMintBanned(cand.mint, nowMs())) continue;

      // il limite conta solo le verifiche NUOVE: chi ha gia una verifica valida per la sua pool resta valutabile
      const key = poolKeyOf(cand);
      const cached = key ? rugCache.get(key) : null;
      if (key && !(cached && cached.until > nowMs())) {
        if (rugChecks >= MAX_RUGCHECKS_PER_SCAN) {
          deferred.push(cand);
          continue;
        }
        rugChecks++;
      }
      const rug = await runRugCheckAgent(cand);
      if (sessionChanged(sid) || state.status !== 'ACTIVE' || state.openPositions.length + entriesInFlight >= MAX_POSITIONS) break;
      if (!rug.pass || rug.poolKey !== key) continue;
      stageBySource(cand.mint, 'rugPass');

      const sz = evaluateSizer(cand, rug);
      if (sz.size <= 0) {
        bump(state.funnel.reasons, 'SIZE');
        bump(state.funnel.sizeReasons, sz.code);
        if (sz.scope === 'global') break;
        noteSizerReject(cand, sz);   // riguarda SOLO questo candidato: si passa al successivo
        continue;
      }
      entriesInFlight++;
      try {
        const opened = await executeBuy(cand, sz.size, rug, sid, { sizer: sz });
        if (opened && !sessionChanged(sid)) stageBySource(cand.mint, 'entries');
      } finally {
        entriesInFlight--;
      }
    }
    if (sessionChanged(sid)) return;
    if (deferred.length > 0) {
      state.funnel.rugDeferred = num(state.funnel.rugDeferred) + deferred.length;
      addLog('WAIT ' + deferred.length + ' candidati rinviati: limite di ' + MAX_RUGCHECKS_PER_SCAN + ' nuove verifiche RugCheck per scansione (primo: ' + deferred[0].ticker + ', score ' + num(deferred[0].score).toFixed(0) + ')');
    }
    updateSizerBlock();
    checkDrawdown();
    recordEquityPoint(false);
    booksHealthCheck();
    saveStateIfDue();
  } catch (err) {
    console.error('[SCANNER] Errore nel ciclo:', err);
  } finally {
    isScannerRunning = false;
  }
}

// ============================================================================
// PWA: icone, manifest e service worker (nessun file esterno, generati in memoria)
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
// SERVER HTTP E API REST (retrocompatibile: /api/state e /api/reset invariati, solo campi aggiunti)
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

// confronto a tempo costante senza rivelare la lunghezza: si confrontano gli hash SHA-256
function safeEqual(a, b) {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}

// ---- v3.2.0: sicurezza API (fail-closed) ----
const ALLOW_INSECURE_DASHBOARD = envBool('ALLOW_INSECURE_DASHBOARD', false);
const ALLOW_QUERY_TOKEN = envBool('ALLOW_QUERY_TOKEN', false);
const PREVIEW_EMBED = envBool('PREVIEW_EMBED', false);
const CORS_ORIGINS = envStr('CORS_ORIGINS').split(',').map(function (x) { return x.trim(); }).filter(function (x) { return x.length > 0; });
const TRUST_PROXY = envBool('TRUST_PROXY', !!process.env.RENDER);
const API_RATE_LIMIT_PER_MIN = Math.max(10, Math.floor(envNum('API_RATE_LIMIT_PER_MIN', 180)));
const AUTH_FAIL_LIMIT = 8;
const AUTH_FAIL_WINDOW_MS = 60000;
const AUTH_LOCK_MS = 5 * 60000;
const RESET_COOLDOWN_MS = Math.max(0, envNum('RESET_COOLDOWN_S', 15)) * 1000;
const SECURITY_HEADERS = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
if (!PREVIEW_EMBED) SECURITY_HEADERS['X-Frame-Options'] = 'DENY';
// PREVIEW_EMBED serve solo all anteprima incorporata: di default il frame resta negato (anti-clickjacking).
const HTML_CSP = PREVIEW_EMBED
  ? "default-src 'self'; script-src 'self' 'unsafe-inline' https://grok.com; style-src 'self' 'unsafe-inline' https://grok.com; img-src 'self' data: https://grok.com; connect-src 'self' https://grok.com; frame-ancestors *; base-uri 'none'; form-action 'self'"
  : "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
const authFails = new Map();
const apiHits = new Map();
let resetInFlight = false;
let lastResetAt = 0;

function clientIp(req) {
  if (TRUST_PROXY) {
    const xf = String((req.headers && req.headers['x-forwarded-for']) || '').split(',')[0].trim();
    if (xf) return xf.slice(0, 64);
  }
  return String((req.socket && req.socket.remoteAddress) || 'unknown').slice(0, 64);
}

function prune(map, now) {
  if (map.size < 500) return;
  map.forEach(function (v, k) {
    const arr = Array.isArray(v) ? v : (v.stamps || []);
    if ((arr.length === 0 || now - arr[arr.length - 1] > 10 * 60000) && !(v.lockedUntil > now)) map.delete(k);
  });
}

// limite di richieste per IP sull API (finestra mobile di 60s)
function apiRateLimited(ip, now) {
  let arr = apiHits.get(ip);
  if (!arr) {
    arr = [];
    apiHits.set(ip, arr);
  }
  while (arr.length > 0 && now - arr[0] > 60000) arr.shift();
  arr.push(now);
  prune(apiHits, now);
  return arr.length > API_RATE_LIMIT_PER_MIN;
}

function recordAuthFail(ip, now) {
  let f = authFails.get(ip);
  if (!f) {
    f = { stamps: [], lockedUntil: 0 };
    authFails.set(ip, f);
  }
  while (f.stamps.length > 0 && now - f.stamps[0] > AUTH_FAIL_WINDOW_MS) f.stamps.shift();
  f.stamps.push(now);
  if (f.stamps.length >= AUTH_FAIL_LIMIT) {
    f.lockedUntil = now + AUTH_LOCK_MS;
    f.stamps = [];
    auditLog('auth-lockout', { ip: ip, minutes: AUTH_LOCK_MS / 60000 });
  }
  prune(authFails, now);
}

// Decisione di autenticazione. FAIL-CLOSED: senza DASHBOARD_TOKEN le API sono bloccate (503), salvo ALLOW_INSECURE_DASHBOARD=1
// (solo sviluppo locale). Il token si legge dall header Authorization: Bearer; nella query string solo con ALLOW_QUERY_TOKEN=1.
// Un token ASSENTE non conta come tentativo fallito (la dashboard non bloccata dal proprio polling); un token errato si.
function authDecision(req) {
  const ip = clientIp(req);
  const now = nowMs();
  const f = authFails.get(ip);
  if (f && f.lockedUntil > now) {
    return { ok: false, status: 429, error: 'Troppi tentativi non validi: riprova piu tardi.', retryAfterS: Math.ceil((f.lockedUntil - now) / 1000) };
  }
  if (!DASHBOARD_TOKEN) {
    if (ALLOW_INSECURE_DASHBOARD) return { ok: true, insecure: true };
    return { ok: false, status: 503, code: 'AUTH_NOT_CONFIGURED', error: 'Autenticazione non configurata: imposta la variabile DASHBOARD_TOKEN (solo in sviluppo locale ALLOW_INSECURE_DASHBOARD=1).' };
  }
  const authHeader = String(req.headers['authorization'] || '');
  let token = authHeader.indexOf('Bearer ') === 0 ? authHeader.slice(7).trim() : '';
  if (!token && ALLOW_QUERY_TOKEN) token = queryParam(req.url, 'token');
  if (token && safeEqual(token, DASHBOARD_TOKEN)) {
    authFails.delete(ip);
    return { ok: true };
  }
  if (token) recordAuthFail(ip, now);
  return { ok: false, status: 401, error: 'Non autorizzato: token non valido o mancante.' };
}

function checkAuth(req) {
  return authDecision(req).ok;
}

// CORS: nessuna intestazione di default (stessa origine). Solo origini elencate in CORS_ORIGINS; '*' solo se scritto esplicitamente.
function corsHeadersFor(req) {
  const h = {};
  const origin = String((req && req.headers && req.headers['origin']) || '');
  if (origin && (CORS_ORIGINS.indexOf(origin) >= 0 || CORS_ORIGINS.indexOf('*') >= 0)) {
    h['Access-Control-Allow-Origin'] = CORS_ORIGINS.indexOf('*') >= 0 ? '*' : origin;
    h['Vary'] = 'Origin';
    h['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    h['Access-Control-Allow-Headers'] = 'Content-Type, Authorization';
  }
  return h;
}

// sendJson(res, status, payload, req?, extra?): req serve solo per le intestazioni CORS
function sendJson(res, statusCode, payload, req, extra) {
  const headers = Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, SECURITY_HEADERS, req && typeof req === 'object' ? corsHeadersFor(req) : {}, extra || {});
  res.writeHead(statusCode, headers);
  res.end(JSON.stringify(payload));
}


// Posizione per l API: tutti i campi originali (nomi, tipi, significato) piu campi di liquidabilita e recupero NETTO.
// Lo snapshot interno del runtime (rtSnap) non viene esposto.
function publicPosition(p) {
  const now = nowMs();
  const out = Object.assign({}, p);
  delete out.rtSnap;
  const be = netBreakEven(p);
  const age = priceAgeMs(p, now);
  const rt = posRt.get(p.id);
  out.priceAgeMs = Number.isFinite(age) ? Math.round(age) : null;
  out.priceStale = isPriceStale(p, now);
  out.liquidatable = p.sellState !== 'UNSELLABLE' && !(p.liqUsd === 0 && num(p.lastLiqAt) > 0);
  out.markUsd = round(positionMarkUsd(p, now), 4);
  out.dataState = positionDataState(p, rt || null, now, state.marketHealth && state.marketHealth.state === 'OUTAGE');
  out.netBreakEvenMult = be.feasible ? round(be.mult, 4) : null;
  out.recoveredUsd = round(be.recoveredUsd, 4);
  out.recoveredPct = round(be.recoveredPct, 2);
  out.capitalAtRiskUsd = round(be.capitalAtRiskUsd, 4);
  out.freeRoll = be.freeRoll;
  return out;
}

// Invarianti contabili: cassa, identita dell equity, conservazione dei token, costo residuo
function accountingInvariants() {
  const issues = [];
  let sumPnl = 0;
  const now = nowMs();
  for (let i = 0; i < state.openPositions.length; i++) {
    const p = state.openPositions[i];
    if (!(num(p.tokens) >= 0)) issues.push(p.ticker + ': token negativi');
    if (num(p.tokens) > num(p.tokensBought) + 1e-9) issues.push(p.ticker + ': token residui > token acquistati (token creati dal nulla)');
    const frac = num(p.tokensBought) > 0 ? num(p.tokens) / num(p.tokensBought) : 0;
    if (Math.abs(num(p.costBasisRemaining) - num(p.outlayUsd) * frac) > Math.max(1e-6, num(p.outlayUsd) * 1e-6)) issues.push(p.ticker + ': costo residuo incoerente');
    sumPnl += num(p.realizedPartialUsd) + positionMarkUsd(p, now) - num(p.outlayUsd);
  }
  const eq = calcTotalEquity();
  const expectedEq = num(state.startEquity) + num(state.stats.realizedPnl) - num(state.stats.orphanFeesUsd) + sumPnl;
  const identityDrift = eq - expectedEq;
  if (Math.abs(identityDrift) > 0.01) issues.push('identita equity violata: deriva ' + identityDrift.toFixed(4));
  const b = reconcileBooks();
  if (!b.ok) issues.push('deriva di cassa ' + b.drift);
  return { identityDrift: round(identityDrift, 6), invariantsOk: issues.length === 0, issues: issues.slice(0, 10) };
}

function buildStateResponse() {
  const equity = calcTotalEquity();
  const unrealizedPnl = calcUnrealizedPnl();
  const pnl = equity - state.startEquity;
  const pnlPct = state.startEquity > 0 ? pnl / state.startEquity * 100 : 0;
  const drawdownPct = state.peakEquity > 0 ? Math.min(0, (equity - state.peakEquity) / state.peakEquity * 100) : 0;
  const winRate = state.stats.closed > 0 ? state.stats.wins / state.stats.closed * 100 : 0;
  const f = state.funnel;

  return {
    ok: true,
    serverTime: nowMs(),
    standby: instanceStandby,
    instanceId: INSTANCE_ID,
    version: VERSION,
    mode: EXECUTION_MODE.toUpperCase(),
    dashboardAuth: DASHBOARD_TOKEN ? 'token' : (ALLOW_INSECURE_DASHBOARD ? 'insecure' : 'closed'),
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
    rugLossPaid: round(state.rugLossPaid, 4),
    writeOffLossPaid: round(state.writeOffLossPaid, 4),
    paperOnly: true,
    strategy: {
      name: 'Apex Protect',
      book: 'free-roll 1.75x / 3.5x / moonbag',
      earlyProtect: EX.earlyMode,
      earlyTriggerPct: EX.earlyTriggerPct,
      timeStopMin: EX.timeStopMin,
      note: 'Dopo un picco di +' + EX.earlyTriggerPct + '% lo stop sale al pareggio netto. I runner oltre TP1 restano liberi.'
    },
    pauseCode: state.pauseCode,
    marketHealth: Object.assign({}, state.marketHealth),
    risk: {
      killSwitch: !!state.killSwitch,
      hardHalt: !!state.hardHalt,
      riskPerTradePct: RISK_PER_TRADE_PCT,
      maxOpenRiskPct: MAX_OPEN_RISK_PCT,
      maxExposurePct: MAX_EXPOSURE_PCT,
      openRiskUsd: round(openRiskUsd(), 4),
      exposureUsd: round(exposureUsd(), 4),
      feeDragPct: state.startEquity > 0 ? round(num(state.feesPaid) / state.startEquity * 100, 2) : 0,
      maxFeeDragPct: MAX_FEE_DRAG_PCT,
      consecutiveLossPause: CONSEC_LOSS_PAUSE,
      baselineEquity: round(num(state.dayStartEquity), 4),
      baselineAt: num(state.dayStartAt),
      nextBaselineRolloverAt: num(state.dayStartAt) + DAY_MS,
      baselineLog: (state.baselineLog || []).slice(0, 10),
      entryBlock: entryBlockReason(),
      sizerBlock: sizerGlobalBlock(),
      lastSizerReject: state.lastSizerReject || null
    },
    candidates: scoreAudit.slice(0, 12),
    config: {
      maxPositions: MAX_POSITIONS,
      sizePct: SIZE_PCT,
      ddStopPct: DAILY_DD_PCT,
      hardFloorPct: HARD_FLOOR_PCT,
      feeNetworkUsd: round(txFeeTotalSol(false, 0) * getSolUsd(), 5),
      feeSwapPct: FEE_SWAP_PCT,
      monitorIntervalMs: MONITOR_INTERVAL_MS,
      scanIntervalMs: SCAN_INTERVAL_MS,
      minEntryScore: MIN_ENTRY_SCORE,
      filters: {
        minLiqUsd: MIN_LIQ_USD,
        minPoolAgeMin: MIN_POOL_AGE_MIN,
        maxPoolAgeMin: MAX_POOL_AGE_MIN,
        minVol5mUsd: MIN_VOL5M_USD,
        minTurnover5m: MIN_TURNOVER_5M,
        minTx5m: MIN_TX_5M,
        minBuyRatioHard: MIN_BUY_RATIO_HARD,
        minVolAccelHard: MIN_VOL_ACCEL_HARD,
        minM5ChangePct: MIN_M5_CHANGE_PCT,
        maxM5ChangePct: MAX_M5_CHANGE_PCT,
        maxH1ChangePct: MAX_H1_CHANGE_PCT,
        maxFdvLiqHard: MAX_FDV_LIQ_HARD,
        maxAvgTxLiqFrac: MAX_AVG_TX_LIQ_FRAC,
        maxTurnover5m: MAX_TURNOVER_5M,
        honeyMinTx: HONEY_MIN_TX,
        honeyMaxSellPct: HONEY_MAX_SELL_PCT,
        minEntryScore: MIN_ENTRY_SCORE,
        rugMaxTop1Pct: RUG_MAX_TOP1_PCT,
        rugMaxTop10Pct: RUG_MAX_TOP10_PCT,
        rugMinLpLockedPct: RUG_MIN_LP_LOCKED_PCT,
        rugMaxPoints: RUG_MAX_POINTS,
        rugMaxScore: RUG_MAX_SCORE
      },
      exits: {
        stopLossMult: STOP_LOSS_MULT,
        tp1Mult: TP1_MULT,
        tp1Pct: TP1_PCT,
        tp2Mult: TP2_MULT,
        tp2Pct: TP2_PCT,
        tp3Mult: TP3_MULT,
        timeStopMin: TIME_STOP_MIN,
        timeStopMult: TIME_STOP_MULT,
        earlyProtectMode: EX.earlyMode,
        trailNetBeFloor: EX.netBeFloor
      },
      execution: {
        mode: EXECUTION_MODE.toUpperCase(),
        baseFeeSol: BASE_FEE_SOL,
        priorityFeeSol: PRIORITY_FEE_SOL,
        jitoTipSol: JITO_TIP_SOL,
        urgentFeeMult: URGENT_FEE_MULT,
        retryFeeEscalation: RETRY_FEE_ESCALATION,
        maxAttempts: EXEC_MAX_ATTEMPTS,
        baseSlippagePct: BASE_SLIPPAGE_PCT,
        entrySlippageBps: ENTRY_SLIPPAGE_BPS,
        exitSlippageBps: EXIT_SLIPPAGE_BPS,
        urgentSlippageBps: URGENT_SLIPPAGE_BPS,
        ataRentSol: ATA_RENT_SOL,
        solUsd: round(getSolUsd(), 2)
      }
    },
    agents: state.agents,
    openPositions: state.openPositions.map(publicPosition),
    closedTrades: state.closedTrades.slice(0, 50),
    equityHistory: sampleHistory(state.equityHistory, 400),
    logs: state.logs.slice(0, 50),
    stats: Object.assign({}, state.stats, {
      winRate: round(winRate, 1),
      uptimeMs: nowMs() - START_TIME
    }),
    analytics: computeAnalytics(),
    funnel: Object.assign({}, f, {
      sinceMs: nowMs() - f.since,
      gatePassPct: f.evaluated > 0 ? round(f.passedGates / f.evaluated * 100, 2) : 0,
      scorePassPct: f.evaluated > 0 ? round(f.passedScore / f.evaluated * 100, 2) : 0,
      reasonsTop: topEntries(f.reasons, 8),
      recent: state.recentRejects.slice(0, 20)
    }),
    gas: {
      sol: round(state.gas.sol, 6),
      freeSol: round(gasFreeSol(), 6),
      reservedSol: round(state.gas.reservedSol, 6),
      rentLockedSol: round(state.gas.rentLockedSol, 6),
      spentSol: round(state.gas.spentSol, 6),
      tipsSol: round(state.gas.tipsSol, 6),
      topupSol: round(state.gas.topupSol, 6),
      topups: state.gas.topups,
      exitReservePerPositionSol: round(exitReserveSol(), 6),
      solUsd: round(getSolUsd(), 2)
    },
    books: Object.assign(reconcileBooks(), accountingInvariants()),
    network: networkTelemetry()
  };
}

function handleRequest(req, res) {
  const rawUrl = String(req.url || '/');
  if (rawUrl.length > 2048) {
    sendJson(res, 414, { ok: false, error: 'URL troppo lunga.' }, req);
    return;
  }
  const urlPath = rawUrl.split('?')[0];
  const method = String(req.method || 'GET').toUpperCase();
  if (typeof req.on === 'function') req.on('error', function () { /* richiesta interrotta dal client */ });

  // /health e pubblico e NON espone informazioni operative (niente stato, posizioni o saldi)
  if (urlPath === '/health') {
    sendJson(res, 200, { ok: true, instanceId: INSTANCE_ID, version: VERSION, mode: 'PAPER', standby: instanceStandby }, req);
    return;
  }

  if (method === 'OPTIONS') {
    res.writeHead(204, Object.assign({ 'Cache-Control': 'no-store' }, SECURITY_HEADERS, corsHeadersFor(req)));
    res.end();
    return;
  }

  if ((method === 'GET' || method === 'HEAD') && (urlPath === '/' || urlPath === '/index.html')) {
    fs.readFile(HTML_FILE, 'utf8', function (err, html) {
      if (err) {
        res.writeHead(500, Object.assign({ 'Content-Type': 'text/plain; charset=utf-8' }, SECURITY_HEADERS));
        res.end('Errore: file index.html non trovato nella root del progetto.');
        return;
      }
      res.writeHead(200, Object.assign({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', 'Content-Security-Policy': HTML_CSP }, SECURITY_HEADERS));
      res.end(html);
    });
    return;
  }

  if (method === 'GET' && urlPath === '/manifest.json') {
    res.writeHead(200, Object.assign({ 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'no-cache' }, SECURITY_HEADERS));
    res.end(MANIFEST_JSON);
    return;
  }

  if (method === 'GET' && urlPath === '/sw.js') {
    res.writeHead(200, Object.assign({ 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-cache' }, SECURITY_HEADERS));
    res.end(SERVICE_WORKER_JS);
    return;
  }

  if (method === 'GET' && (urlPath === '/icon-192.png' || urlPath === '/icon-512.png' || urlPath === '/favicon.ico')) {
    res.writeHead(200, Object.assign({ 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' }, SECURITY_HEADERS));
    res.end(urlPath === '/icon-512.png' ? ICON_512_PNG : ICON_192_PNG);
    return;
  }

  if (urlPath.startsWith('/api/')) {
    const ip = clientIp(req);
    if (apiRateLimited(ip, nowMs())) {
      sendJson(res, 429, { ok: false, error: 'Troppe richieste: rallenta.' }, req, { 'Retry-After': '30' });
      return;
    }
    const auth = authDecision(req);
    if (!auth.ok) {
      const extra = auth.retryAfterS ? { 'Retry-After': String(auth.retryAfterS) } : undefined;
      const body = { ok: false, error: auth.error };
      if (auth.code) body.code = auth.code;
      sendJson(res, auth.status, body, req, extra);
      return;
    }

    if (method === 'GET' && urlPath === '/api/state') {
      sendJson(res, 200, buildStateResponse(), req);
      return;
    }

    if (method === 'POST' && urlPath === '/api/reset') {
      const ct = String(req.headers['content-type'] || '').toLowerCase();
      if (ct.indexOf('application/json') !== 0) {
        sendJson(res, 415, { ok: false, error: 'Serve Content-Type application/json.' }, req);
        return;
      }
      // protezione da richieste duplicate: un solo reset alla volta e non piu di uno ogni RESET_COOLDOWN_MS
      if (resetInFlight || (lastResetAt > 0 && nowMs() - lastResetAt < RESET_COOLDOWN_MS)) {
        sendJson(res, 429, { ok: false, error: 'Reset gia in corso o appena eseguito: attendi qualche secondo.' }, req, { 'Retry-After': '15' });
        return;
      }
      const chunks = [];
      let size = 0;
      let tooBig = false;
      req.on('data', function (chunk) {
        size += chunk.length;
        if (size > 1e4) {
          tooBig = true;
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', async function () {
        if (tooBig) {
          sendJson(res, 413, { ok: false, error: 'Corpo della richiesta troppo grande.' }, req);
          return;
        }
        let parsed;
        try {
          parsed = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        } catch (err) {
          sendJson(res, 400, { ok: false, error: 'Richiesta JSON non valida.' }, req);
          return;
        }
        if (!parsed || typeof parsed !== 'object' || parsed.confirm !== 'RESET') {
          sendJson(res, 400, { ok: false, error: 'Conferma RESET mancante.' }, req);
          return;
        }
        if (resetInFlight) {
          sendJson(res, 429, { ok: false, error: 'Reset gia in corso.' }, req);
          return;
        }
        resetInFlight = true;
        try {
          const oldEq = calcTotalEquity();
          // il riepilogo pre-reset non deve mai bloccare l API: attesa massima 4 secondi, poi si prosegue
          await Promise.race([
            sendTelegramMessage(
              'GEMINI BOT - BACKUP PRE-RESET (' + INSTANCE_ID + ')' + NL +
              'Equity finale: ' + usd(oldEq) + NL +
              'Trade chiusi: ' + state.stats.closed + ' (' + state.stats.wins + 'W / ' + state.stats.losses + 'L)' + NL +
              'PnL Realizzato: ' + usd(state.stats.realizedPnl) + NL +
              'Fee pagate: ' + usd(state.feesPaid)
            ),
            sleepFn(4000)
          ]);
          resetSession('dashboard (' + ip + ')');
          lastResetAt = nowMs();
          sendJson(res, 200, { ok: true }, req);
        } catch (err) {
          sendJson(res, 500, { ok: false, error: 'Reset non riuscito.' }, req);
        } finally {
          resetInFlight = false;
        }
      });
      return;
    }
    sendJson(res, 404, { ok: false, error: 'Endpoint non trovato.' }, req);
    return;
  }

  res.writeHead(404, Object.assign({ 'Content-Type': 'text/plain; charset=utf-8' }, SECURITY_HEADERS));
  res.end('404 Not Found');
}

const server = http.createServer(handleRequest);

// ============================================================================
// AVVIO, SCHEDULER E SPEGNIMENTO PULITO
// ============================================================================
let monitorTimer = null;
let scannerTimer = null;
let tgTimer = null;

// ---------------------------------------------------------------------------
// LOCK DI ISTANZA: un solo processo alla volta puo gestire lo stesso portafoglio simulato e lo stesso file di stato.
//  - file data/instance.lock con battito (creazione esclusiva 'wx'; scaduto se il battito e vecchio o il processo e morto)
//  - opzionale: lock su Redis (UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN) per istanze su macchine diverse
// Un istanza senza lock resta in STANDBY: nessun ordine, nessun salvataggio, nessun polling Telegram. /health risponde.
// Il salvataggio atomico NON sostituisce questa protezione.
// ---------------------------------------------------------------------------
const LOCK_FILE = path.join(DATA_DIR, 'instance.lock');
const LOCK_STALE_MS = Math.max(15000, envNum('LOCK_STALE_S', 45) * 1000);
const LOCK_HEARTBEAT_MS = 10000;
const HOST_ID = process.env.RENDER_INSTANCE_ID || process.env.HOSTNAME || 'local';
const UPSTASH_URL = envStr('UPSTASH_REDIS_REST_URL');
const UPSTASH_TOKEN = envStr('UPSTASH_REDIS_REST_TOKEN');
const REDIS_LOCK_KEY = 'gemini-bot:instance-lock';
let instanceStandby = false;
let lockTimer = null;
let lockFailStreak = 0;

function readLockFile() {
  try {
    return JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8'));
  } catch (e) {
    return null;
  }
}

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return !!e && e.code === 'EPERM';
  }
}

function lockRecord(startedAt) {
  const now = nowMs();
  return JSON.stringify({ instance: INSTANCE_ID, pid: process.pid, host: HOST_ID, startedAt: startedAt || now, heartbeatAt: now });
}

// Acquisizione sincrona del lock su file. ok = true se il lock e nostro (nuovo, rinnovato o preso da un proprietario scaduto)
function acquireFileLock() {
  ensureDataDir();
  const now = nowMs();
  try {
    fs.writeFileSync(LOCK_FILE, lockRecord(now), { flag: 'wx' });
    return { ok: true };
  } catch (e) {
    if (!e || e.code !== 'EEXIST') return { ok: false, error: 'lock non scrivibile: ' + (e && e.message ? e.message : 'errore') };
  }
  const cur = readLockFile();
  if (cur && cur.instance === INSTANCE_ID) {
    writeFileAtomic(LOCK_FILE, lockRecord(num(cur.startedAt)));
    return { ok: true };
  }
  const age = cur ? now - num(cur.heartbeatAt) : Infinity;
  const sameHost = !!cur && cur.host === HOST_ID;
  const ownerAlive = sameHost && cur.pid ? pidAlive(cur.pid) : true;
  if (cur && age < LOCK_STALE_MS && ownerAlive) return { ok: false, owner: cur };
  try {
    fs.unlinkSync(LOCK_FILE);
  } catch (e2) {
    // gia rimosso da un altro processo
  }
  try {
    fs.writeFileSync(LOCK_FILE, lockRecord(now), { flag: 'wx' });
    return { ok: true, tookOver: true };
  } catch (e3) {
    return { ok: false, owner: readLockFile() };
  }
}

async function redisCmd(args) {
  const data = await fetchJson(UPSTASH_URL, 5000, { 'Authorization': 'Bearer ' + UPSTASH_TOKEN }, { method: 'POST', key: 'redis-lock', body: args });
  return data && typeof data === 'object' ? data.result : undefined;
}

async function acquireRedisLock() {
  const r = await redisCmd(['SET', REDIS_LOCK_KEY, INSTANCE_ID, 'NX', 'PX', String(LOCK_STALE_MS)]);
  if (r === 'OK') return { ok: true };
  const cur = await redisCmd(['GET', REDIS_LOCK_KEY]);
  if (cur === INSTANCE_ID) {
    await redisCmd(['PEXPIRE', REDIS_LOCK_KEY, String(LOCK_STALE_MS)]);
    return { ok: true };
  }
  return { ok: false, owner: cur };
}

async function acquireInstanceLock() {
  const f = acquireFileLock();
  if (!f.ok) return { ok: false, via: 'file', owner: f.owner || null, error: f.error || '' };
  if (UPSTASH_URL && UPSTASH_TOKEN) {
    // fail-closed: se Redis e configurato ma non raggiungibile, non si puo escludere un altra istanza
    const r = await acquireRedisLock();
    if (!r.ok) return { ok: false, via: 'redis', owner: r.owner || null };
  }
  return { ok: true };
}

function releaseInstanceLock() {
  try {
    const cur = readLockFile();
    if (cur && cur.instance === INSTANCE_ID) fs.unlinkSync(LOCK_FILE);
  } catch (e) {
    // best effort
  }
  if (UPSTASH_URL && UPSTASH_TOKEN) {
    redisCmd(['GET', REDIS_LOCK_KEY]).then(function (cur) {
      if (cur === INSTANCE_ID) return redisCmd(['DEL', REDIS_LOCK_KEY]);
      return null;
    }).catch(function () { /* best effort */ });
  }
}

function enterStandby(why) {
  if (instanceStandby) return;
  instanceStandby = true;
  addLog('SYSTEM STANDBY: ' + why + ' - questa istanza non fa trading ne scrive lo stato');
  auditLog('standby', { why: why });
}

// battito periodico: l istanza attiva rinnova il lock; quella in standby tenta di subentrare (ricaricando lo stato)
async function lockLoop() {
  if (shuttingDown) return;
  try {
    const r = await acquireInstanceLock();
    if (instanceStandby) {
      if (r.ok) {
        instanceStandby = false;
        lockFailStreak = 0;
        loadState();
        addLog('SYSTEM Lock acquisito: istanza ATTIVA (stato ricaricato dal disco)');
        auditLog('lock-acquired', {});
      }
    } else if (r.ok) {
      lockFailStreak = 0;
    } else {
      enterStandby('lock persa a favore di un altra istanza (' + (r.via || 'file') + ')');
    }
  } catch (err) {
    // errore transitorio (es. Redis): si resta attivi per qualche battito, poi si cede (fail-closed)
    lockFailStreak++;
    if (!instanceStandby && lockFailStreak >= 3) enterStandby('lock non verificabile da ' + lockFailStreak + ' battiti: ' + redact(err && err.message ? err.message : 'errore'));
  }
}

// ---------------------------------------------------------------------------
// VALIDAZIONE DELLA CONFIGURAZIONE (all avvio): valori fuori intervallo o logicamente incompatibili fermano il servizio
// ---------------------------------------------------------------------------
function collectConfig() {
  return {
    START_EQUITY: START_EQUITY, SIZE_PCT: SIZE_PCT, MIN_TRADE_USD: MIN_TRADE_USD, MAX_POSITIONS: MAX_POSITIONS,
    STOP_LOSS_MULT: EX.stopLoss, TP1_MULT: EX.tp1Mult, TP1_PCT: EX.tp1Pct, TP2_MULT: EX.tp2Mult, TP2_PCT: EX.tp2Pct, TP3_MULT: EX.tp3Mult,
    HARD_FLOOR_PCT: HARD_FLOOR_PCT, DAILY_DD_PCT: DAILY_DD_PCT, RISK_PER_TRADE_PCT: RISK_PER_TRADE_PCT, MAX_OPEN_RISK_PCT: MAX_OPEN_RISK_PCT,
    MAX_EXPOSURE_PCT: MAX_EXPOSURE_PCT, MIN_ENTRY_SCORE: MIN_ENTRY_SCORE, MIN_LIQ_USD: MIN_LIQ_USD, MAX_SIZE_LIQ_FRAC: MAX_SIZE_LIQ_FRAC,
    RUG_MIN_LP_LOCKED_PCT: RUG_MIN_LP_LOCKED_PCT, PRICE_STALE_MS: PRICE_STALE_MS, MONITOR_INTERVAL_MS: MONITOR_INTERVAL_MS,
    SCAN_INTERVAL_MS: SCAN_INTERVAL_MS, QUOTE_TTL_MS: QUOTE_TTL_MS, EXEC_MAX_ATTEMPTS: EXEC_MAX_ATTEMPTS,
    DASHBOARD_TOKEN_SET: !!DASHBOARD_TOKEN, ALLOW_INSECURE_DASHBOARD: ALLOW_INSECURE_DASHBOARD, ALLOW_QUERY_TOKEN: ALLOW_QUERY_TOKEN,
    TG_TOKEN_SET: !!TG_BOT_TOKEN, TG_CHAT_ID: TG_CHAT_ID, TG_ALLOWED_USERS: TG_ALLOWED_USER_IDS.length,
    EXECUTION_MODE_REQUESTED: EXECUTION_MODE_REQUESTED, CORS_WILDCARD: CORS_ORIGINS.indexOf('*') >= 0,
    TRUST_OVERRIDES_LP: envBool('RUG_TRUST_OVERRIDES_LP', false),
    RUG_FULL_REPORT_OFF: !envBool('RUG_FULL_REPORT', true), ACCEL_CREDIT_SET: envStr('ACCEL_UNKNOWN_CREDIT') !== ''
  };
}

function validateConfigValues(c) {
  const errors = [];
  const warnings = [];
  function range(name, v, lo, hi) {
    if (!(Number.isFinite(v) && v >= lo && v <= hi)) errors.push(name + '=' + v + ' fuori intervallo [' + lo + ', ' + hi + ']');
  }
  range('STOP_LOSS_MULT', c.STOP_LOSS_MULT, 0.3, 0.99);
  if (!(c.TP1_MULT > 1)) errors.push('TP1_MULT deve essere > 1');
  if (!(c.TP2_MULT > c.TP1_MULT)) errors.push('TP2_MULT deve essere > TP1_MULT');
  if (!(c.TP3_MULT > c.TP2_MULT)) errors.push('TP3_MULT deve essere > TP2_MULT');
  range('TP1_PCT', c.TP1_PCT, 1, 99);
  range('TP2_PCT', c.TP2_PCT, 1, 99);
  if (c.TP1_PCT + c.TP2_PCT >= 100) errors.push('TP1_PCT + TP2_PCT deve essere < 100 (serve un residuo per il moonbag)');
  range('SIZE_PCT', c.SIZE_PCT, 0.005, 1);
  range('HARD_FLOOR_PCT', c.HARD_FLOOR_PCT, 1, 99);
  range('DAILY_DD_PCT', c.DAILY_DD_PCT, 1, 90);
  range('MAX_POSITIONS', c.MAX_POSITIONS, 1, 20);
  range('RUG_MIN_LP_LOCKED_PCT', c.RUG_MIN_LP_LOCKED_PCT, 0, 100);
  range('MAX_SIZE_LIQ_FRAC', c.MAX_SIZE_LIQ_FRAC, 0.0005, 0.2);
  if (!(c.START_EQUITY > 0)) errors.push('START_EQUITY deve essere > 0');
  else if (c.MIN_TRADE_USD >= c.START_EQUITY) errors.push('MIN_TRADE_USD (' + c.MIN_TRADE_USD + ') deve essere inferiore a START_EQUITY (' + c.START_EQUITY + ')');
  if (c.PRICE_STALE_MS < 2 * c.MONITOR_INTERVAL_MS) errors.push('PRICE_STALE_MS deve essere almeno il doppio di MONITOR_INTERVAL_MS');
  if (c.SCAN_INTERVAL_MS < 5000) errors.push('SCAN_INTERVAL_MS minimo 5000');
  if (c.EXEC_MAX_ATTEMPTS < 1) errors.push('EXEC_MAX_ATTEMPTS deve essere >= 1');
  if (c.EXECUTION_MODE_REQUESTED !== 'paper') warnings.push('EXECUTION_MODE=' + c.EXECUTION_MODE_REQUESTED + ' sara RIFIUTATO: il bot resta in PAPER TRADING');
  if (c.START_EQUITY * c.SIZE_PCT < c.MIN_TRADE_USD) warnings.push('SIZE_PCT x START_EQUITY e inferiore a MIN_TRADE_USD: il bot non potrebbe mai entrare');
  if (c.RISK_PER_TRADE_PCT * c.MAX_POSITIONS > c.MAX_OPEN_RISK_PCT * 1.5) warnings.push('RISK_PER_TRADE_PCT x MAX_POSITIONS supera MAX_OPEN_RISK_PCT: il limite aggregato ridurra le size');
  if (c.MIN_ENTRY_SCORE < 40) warnings.push('MIN_ENTRY_SCORE molto basso (' + c.MIN_ENTRY_SCORE + '): il filtro di qualita e debole');
  if (!c.DASHBOARD_TOKEN_SET && !c.ALLOW_INSECURE_DASHBOARD) warnings.push('DASHBOARD_TOKEN non impostato: le API /api/* risponderanno 503 (fail-closed) finche non lo imposti');
  if (c.ALLOW_INSECURE_DASHBOARD) warnings.push('ALLOW_INSECURE_DASHBOARD attivo: API SENZA autenticazione (solo sviluppo locale)');
  if (c.ALLOW_QUERY_TOKEN) warnings.push('ALLOW_QUERY_TOKEN attivo: il token in URL finisce in log e cronologia (sconsigliato)');
  if (c.CORS_WILDCARD) warnings.push('CORS_ORIGINS contiene * : qualunque sito puo leggere le API (serve comunque il token)');
  if (c.TG_TOKEN_SET && !c.TG_CHAT_ID) warnings.push('TG_BOT_TOKEN impostato senza TG_CHAT_ID: Telegram disattivato');
  if (c.TG_TOKEN_SET && c.TG_CHAT_ID && String(c.TG_CHAT_ID).charAt(0) === '-' && c.TG_ALLOWED_USERS === 0) warnings.push('TG_CHAT_ID e un gruppo ma TG_ALLOWED_USER_IDS e vuoto: nessun comando sara accettato');
  if (c.TRUST_OVERRIDES_LP) warnings.push('RUG_TRUST_OVERRIDES_LP e IGNORATO: la sicurezza della LP non dipende piu dal nome del DEX');
  if (c.RUG_FULL_REPORT_OFF) warnings.push('RUG_FULL_REPORT=0 e IGNORATO: senza il report completo la pool non e verificabile');
  if (c.ACCEL_CREDIT_SET) warnings.push('ACCEL_UNKNOWN_CREDIT e IGNORATO: un dato sconosciuto vale 0 punti');
  return { errors: errors, warnings: warnings };
}

function validateConfig() {
  return validateConfigValues(collectConfig());
}

function gracefulShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(NL + '[SYSTEM] Ricevuto ' + signal + ', fermo i loop e salvo lo stato...');
  if (monitorTimer) clearInterval(monitorTimer);
  if (scannerTimer) clearInterval(scannerTimer);
  if (tgTimer) clearInterval(tgTimer);
  if (lockTimer) clearInterval(lockTimer);
  // lo stato e sempre coerente (modifiche sincrone): anche allo scadere del timeout si salva prima di uscire
  const killer = setTimeout(function () {
    saveState();
    releaseInstanceLock();
    process.exit(0);
  }, 8000);
  const waitLoops = setInterval(function () {
    if (!isMonitorRunning && !isScannerRunning && entriesInFlight === 0 && orderLocks.size === 0) {
      clearInterval(waitLoops);
      clearTimeout(killer);
      saveState();
      releaseInstanceLock();
      server.close(function () { process.exit(0); });
      if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
      setTimeout(function () { process.exit(0); }, 700);
    }
  }, 100);
}

async function startup() {
  const cfg = validateConfig();
  for (let i = 0; i < cfg.warnings.length; i++) console.warn('[CONFIG] ' + cfg.warnings[i]);
  if (cfg.errors.length > 0) {
    for (let j = 0; j < cfg.errors.length; j++) console.error('[CONFIG] ERRORE: ' + cfg.errors[j]);
    console.error('[CONFIG] Configurazione non valida: il servizio non parte.');
    process.exit(1);
    return;
  }
  // PAPER e vincolante: l adapter deve essere quello paper
  if (!adapter || adapter.getMode() !== 'PAPER') {
    console.error('[SYSTEM] Adapter di esecuzione non PAPER: avvio rifiutato.');
    process.exit(1);
    return;
  }
  let lock = { ok: false };
  try {
    lock = await acquireInstanceLock();
  } catch (err) {
    lock = { ok: false, via: 'redis', error: redact(err && err.message ? err.message : 'errore') };
  }
  if (lock.ok) {
    loadState();
    addLog('SYSTEM v' + VERSION + ' Apex Protect: early ' + EX.earlyMode + ' dopo +' + EX.earlyTriggerPct +
      '%, time stop ' + EX.timeStopMin + 'm, TP1 ' + EX.tp1Mult + 'x / ' + EX.tp1Pct + '% (paper, nessuna tx reale)');
  } else {
    instanceStandby = true;
    console.warn('[SYSTEM] Lock di istanza NON acquisito (' + (lock.via || 'file') + '): STANDBY, nessun trading finche l altra istanza non termina.');
  }
  if (EXECUTION_MODE_REQUESTED !== 'paper') {
    addLog('SYSTEM EXECUTION_MODE=' + EXECUTION_MODE_REQUESTED + ' RIFIUTATO: il bot resta in PAPER TRADING');
  }
  if (KILL_SWITCH_ENV && !instanceStandby) {
    state.killSwitch = true;
    setPause('KILL', 'KILL SWITCH attivo (variabile KILL_SWITCH)');
  }

  server.requestTimeout = 30000;
  server.headersTimeout = 15000;
  server.keepAliveTimeout = 5000;
  server.maxHeadersCount = 60;
  server.listen(PORT, '0.0.0.0', function () {
    console.log('====================================================');
    console.log(' GEMINI BOT v' + VERSION + ' [PAPER] ATTIVO SULLA PORTA ' + PORT + ' (Istanza: ' + INSTANCE_ID + ')' + (instanceStandby ? ' [STANDBY]' : ''));
    console.log(' Auth Token: ' + (DASHBOARD_TOKEN ? 'ATTIVO' : (ALLOW_INSECURE_DASHBOARD ? 'DISATTIVO (ALLOW_INSECURE_DASHBOARD)' : 'MANCANTE: API bloccate (fail-closed)')));
    console.log(' Monitor ' + (MONITOR_INTERVAL_MS / 1000) + 's | Scanner ' + (SCAN_INTERVAL_MS / 1000) + 's | Prezzi: Jupiter + DexScreener (pool specifica)');
    console.log(' Discovery: Jupiter recent/trending + DexScreener profiles/boosts + GeckoTerminal new' + (CG_API_KEY ? ' (chiave Demo)' : ' (senza chiave)') + ' | Score minimo ' + MIN_ENTRY_SCORE);
    console.log('====================================================');

    monitorTimer = setInterval(monitorTick, MONITOR_INTERVAL_MS);
    scannerTimer = setInterval(scannerTick, SCAN_INTERVAL_MS);
    lockTimer = setInterval(lockLoop, LOCK_HEARTBEAT_MS);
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
    console.error('[SYSTEM] unhandledRejection:', redact(r && r.message ? r.message : String(r)));
  });
}



function assertTest(cond, msg) {
  if (!cond) throw new Error(msg);
}

function mockCall(method, url) {
  return new Promise(function (resolve) {
    const res = {
      status: 0,
      body: '',
      writeHead: function (code) { this.status = code; },
      end: function (b) { this.body = b == null ? '' : String(b); resolve(this); }
    };
    const req = { method: method, url: url, headers: {}, socket: { remoteAddress: '127.0.0.1' }, on: function () {} };
    handleRequest(req, res);
  });
}

async function runSelfTest() {
  const fails = [];
  function check(name, fn) {
    try { fn(); console.log('  ok  ' + name); }
    catch (err) { fails.push(name + ': ' + (err && err.message ? err.message : err)); console.error('  FAIL ' + name + ' — ' + (err && err.message ? err.message : err)); }
  }
  async function checkA(name, fn) {
    try { await fn(); console.log('  ok  ' + name); }
    catch (err) { fails.push(name + ': ' + (err && err.message ? err.message : err)); console.error('  FAIL ' + name + ' — ' + (err && err.message ? err.message : err)); }
  }

  check('versione 4', function () { assertTest(VERSION === '4.0.0', VERSION); });
  check('solo paper', function () { assertTest(EXECUTION_MODE === 'paper', EXECUTION_MODE); assertTest(createExecutionAdapter().getMode() === 'PAPER', 'adapter'); });
  check('config valida', function () {
    const c = validateConfig();
    assertTest(c.errors.length === 0, c.errors.join('; '));
  });
  check('early protect default fixed', function () { assertTest(EX.earlyMode === 'fixed', EX.earlyMode); assertTest(EX.timeStopMin === 45, String(EX.timeStopMin)); });
  check('numOrNull distingue zero e mancante', function () {
    assertTest(numOrNull(0) === 0, 'zero');
    assertTest(numOrNull(null) === null && numOrNull(undefined) === null && numOrNull('') === null, 'mancanti');
    assertTest(numOrNull(true) === null && numOrNull({}) === null && numOrNull('no') === null, 'non numeri');
    assertTest(numOrNull('1.5') === 1.5, 'stringa');
    assertTest(nonNegOrNull(-1) === null && posOrNull(0) === null && posOrNull(2) === 2, 'segno');
  });
  check('mint', function () {
    assertTest(isMint(SOL_MINT) === true, 'sol');
    assertTest(isMint('not-a-mint') === false, 'corto');
    assertTest(isMint('0'.repeat(40)) === false, 'zero non base58');
  });
  check('cpmm conserva il prodotto e rifiuta input vuoti', function () {
    const out = cpmmOut(1000, 1000, 10, 0.0025);
    assertTest(out > 9 && out < 10, 'out ' + out);
    assertTest(cpmmOut(0, 100, 1, 0) === 0 && cpmmOut(100, 100, 0, 0) === 0, 'vuoti');
    const r = poolReserves(40000, 0.001, 'CPMM');
    assertTest(r && r.quoteUsd === 20000 && Math.abs(r.tokens - 20000000) < 1, JSON.stringify(r));
    assertTest(poolReserves(null, 1, 'CPMM') === null, 'liq mancante');
  });
  check('punteggio finito e gate', function () {
    const now = nowMs();
    const good = {
      baseToken: { symbol: 'APEX', name: 'Apex' },
      quoteToken: { address: SOL_MINT, symbol: 'SOL' },
      priceUsd: '0.001',
      liquidity: { usd: 40000 },
      volume: { m5: 8000, h1: 22000 },
      txns: { m5: { buys: 42, sells: 18 } },
      priceChange: { m5: 8.5, h1: 22 },
      pairCreatedAt: now - 40 * 60000,
      fdv: 120000,
      marketCap: 90000,
      pairAddress: 'Pair' + '1'.repeat(32),
      dexId: 'pumpswap'
    };
    const ev = evaluatePair('Mint' + '1'.repeat(32), good, now, null, null);
    assertTest(ev.ok === true, ev.reason || ev.code || 'non ok');
    assertTest(ev.cand.score >= 55 && ev.cand.score <= 100, 'score ' + (ev.cand && ev.cand.score));
    const dead = Object.assign({}, good, { liquidity: { usd: 100 } });
    const ev2 = evaluatePair('Mint' + '2'.repeat(32), dead, now, null, null);
    assertTest(ev2.ok === false && ev2.code === 'LIQ', ev2.code + ' ' + ev2.reason);
    const sc = scorePair(pairMetrics(good, now), null, null);
    assertTest(Number.isFinite(sc.score) && sc.score >= 0 && sc.score <= 100, String(sc.score));
    const dirty = pairMetrics(good, now);
    dirty.accel = NaN;
    dirty.buyRatio = NaN;
    const sc2 = scorePair(dirty, null, null);
    assertTest(Number.isFinite(sc2.score), 'nan score');
  });
  check('rugcheck fail-closed', function () {
    const pass = classifyRugReport({ risks: [], lpLockedPct: 100, score: 1 }, { ageMin: 40, dex: 'pumpswap', mint: 'abc', pairAddress: 'p' });
    assertTest(pass.verdict === 'PASS', pass.verdict + ' ' + pass.pendingWhy);
    const block = classifyRugReport({
      risks: [{ name: 'Mint Authority still enabled', level: 'danger' }],
      lpLockedPct: 100
    }, { ageMin: 40, dex: 'pumpswap', mint: 'abc', pairAddress: 'p' });
    assertTest(block.verdict === 'BLOCK' && block.fatal.indexOf('MINT_AUTH') >= 0, block.verdict + ' ' + block.fatal.join(','));
    const bad = classifyRugReport({ nope: true }, {});
    assertTest(bad.verdict === 'ERROR', bad.verdict);
    const unlocked = classifyRugReport({
      risks: [{ name: 'LP not locked', level: 'danger', value: '100%' }],
      lpLockedPct: 0
    }, { ageMin: 40, dex: 'pumpswap', mint: 'abc', pairAddress: 'p' });
    assertTest(unlocked.verdict === 'BLOCK', unlocked.verdict + ' ' + unlocked.fatal.join(','));
  });
  check('uscite: stop, protezione, time stop, runner', function () {
    const now = nowMs();
    function pos(over) {
      return Object.assign({
        id: 'p1', mult: 1, peakMult: 1, tp1: false, tp2: false, tp3: false,
        openedAt: now - 5 * 60000, outlayUsd: 10, realizedPartialUsd: 0,
        tokens: 10000, entryPrice: 0.001, liqUsd: 40000, entryLiqUsd: 40000,
        poolKind: 'CPMM', remainingPct: 100
      }, over);
    }
    const sl = evaluateExits(pos({ mult: 0.79, peakMult: 1.4 }), true, now, null, null);
    assertTest(sl.length === 1 && sl[0].kind === 'SL', JSON.stringify(sl));
    const hold = evaluateExits(pos({ mult: 1.40, peakMult: 1.40 }), true, now, null, null);
    assertTest(hold.length === 0, 'non deve vendere sul picco ' + JSON.stringify(hold));
    const prot = evaluateExits(pos({ mult: 1.02, peakMult: 1.40 }), true, now, null, null);
    assertTest(prot.length === 1 && prot[0].kind === 'PROTECT', JSON.stringify(prot));
    const young = evaluateExits(pos({ mult: 1.02, peakMult: 1.10 }), true, now, null, null);
    assertTest(young.length === 0, 'picco sotto soglia ' + JSON.stringify(young));
    const ts = evaluateExits(pos({ mult: 0.95, peakMult: 0.99, openedAt: now - 50 * 60000 }), true, now, null, null);
    assertTest(ts.length === 1 && ts[0].kind === 'TIME', JSON.stringify(ts));
    const green = evaluateExits(pos({ mult: 1.01, peakMult: 1.05, openedAt: now - 50 * 60000 }), true, now, null, null);
    assertTest(green.length === 0, 'pareggio non esce di time stop ' + JSON.stringify(green));
    const tp = evaluateExits(pos({ mult: 1.80, peakMult: 1.80 }), true, now, null, null);
    assertTest(tp.length === 1 && tp[0].kind === 'TP' && tp[0].flag === 'tp1' && tp[0].pct === EX.tp1Pct, JSON.stringify(tp));
    const saved = setExitConfig({});
    setExitConfig({ earlyMode: 'off' });
    const off = evaluateExits(pos({ mult: 1.02, peakMult: 1.40 }), true, now, null, null);
    assertTest(off.length === 0, 'off non protegge ' + JSON.stringify(off));
    setExitConfig(saved);
    const rug = evaluateExits(pos({ mult: 0.4, peakMult: 1.1 }), true, now, { code: 'LIQ', reason: 'RUG' }, null);
    assertTest(rug.length === 1 && rug[0].kind === 'RUG' && rug[0].urgent === true, JSON.stringify(rug));
  });
  check('libri coerenti a sessione nuova', function () {
    const prev = state;
    state = createInitialState();
    const inv = accountingInvariants();
    const b = reconcileBooks();
    assertTest(inv.invariantsOk === true, (inv.issues || []).join('; '));
    assertTest(b.ok === true, 'drift ' + b.drift);
    assertTest(calcTotalEquity() === state.startEquity, 'equity');
    state = prev;
  });
  check('break-even netto sopra 1', function () {
    const be = netBreakEven({
      outlayUsd: 10, realizedPartialUsd: 0, tokens: 10000, entryPrice: 0.001,
      liqUsd: 40000, poolKind: 'CPMM'
    });
    assertTest(be.feasible === true && be.mult > 1 && be.mult < 1.2, JSON.stringify(be));
  });
  check('emergency su pool svuotata', function () {
    const now = nowMs();
    const pos = { liqUsd: 100, entryLiqUsd: 40000, lastLiqAt: now - 1000 };
    const rt = { drainHits: 0, tickDropPct: 0, flashDropPct: 0, missSince: 0 };
    const em = detectEmergency(pos, rt, now, false);
    assertTest(em && em.code === 'LIQ', JSON.stringify(em));
    const fresh = detectEmergency({ liqUsd: 30000, entryLiqUsd: 40000, lastLiqAt: now }, rt, now, false);
    assertTest(fresh === null, JSON.stringify(fresh));
  });

  await checkA('http health, pagina e api chiuse senza token', async function () {
    const h = await mockCall('GET', '/health');
    assertTest(h.status === 200 && h.body.indexOf('"ok":true') >= 0, h.status + ' ' + h.body.slice(0, 80));
    const page = await mockCall('GET', '/');
    assertTest(page.status === 200 && page.body.indexOf('Gemini') >= 0 && page.body.indexOf('id="kp"') >= 0, 'html ' + page.status);
    const api = await mockCall('GET', '/api/state');
    assertTest(api.status === 503, 'atteso 503 fail-closed, avuto ' + api.status);
  });

  if (fails.length) {
    console.error('SELFTEST FAIL ' + fails.length);
    process.exit(1);
  }
  console.log('SELFTEST PASS');
}

if (require.main === module) {
  if (process.argv.indexOf('--selftest') >= 0) {
    runSelfTest().catch(function (err) {
      console.error('SELFTEST FAIL', err && err.stack ? err.stack : err);
      process.exit(1);
    });
  } else {
    startup().catch(function (err) {
      console.error('[SYSTEM] Avvio non riuscito:', redact(err && err.message ? err.message : String(err)));
      process.exit(1);
    });
  }
} else {
  module.exports = {
    getState: function () { return state; },
    setState: function (s) { state = s; },
    setAdapter: function (a) { adapter = a; },
    createInitialState: createInitialState,
    loadState: loadState,
    monitorTick: monitorTick,
    scannerTick: scannerTick,
    monitorPositions: monitorPositions,
    handleRequest: handleRequest,
    pollTelegramCommands: pollTelegramCommands,
    dropTelegramPending: dropTelegramPending,
    sendTelegramMessage: sendTelegramMessage,
    cleanupSeenMints: cleanupSeenMints,
    calcTotalEquity: calcTotalEquity,
    buildStateResponse: buildStateResponse,
    publicPosition: publicPosition,
    accountingInvariants: accountingInvariants,
    buildStatusText: buildStatusText,
    buildFunnelText: buildFunnelText,
    computeAnalytics: computeAnalytics,
    cooldowns: cooldowns,
    saveState: saveState,
    isRunning: function () { return { monitor: isMonitorRunning, scanner: isScannerRunning }; },
    // --- funzioni interne esposte per i test ---
    setClock: setClock,
    setMarketFeed: setMarketFeed,
    setSolPrice: setSolPrice,
    isMint: isMint,
    QUOTE_OK: QUOTE_OK,
    CLOSED_MAX: CLOSED_MAX,
    discoverySrc: discoverySrc,
    addLog: addLog,
    LiveSolanaExecutionAdapter: LiveSolanaExecutionAdapter,
    createExecutionAdapter: createExecutionAdapter,
    EXECUTION_MODE: EXECUTION_MODE,
    EXECUTION_MODE_REQUESTED: EXECUTION_MODE_REQUESTED,
    orderLocks: orderLocks,
    setSolUsdForTests: function (v) { setSolPrice(v); },
    chargeFailedEntry: chargeFailedEntry,
    chargeFailedExit: chargeFailedExit,
    rejectExec: rejectExec,
    getSolUsd: getSolUsd,
    refreshSolPriceIfStale: refreshSolPriceIfStale,
    validateConfigValues: validateConfigValues,
    validateConfig: validateConfig,
    collectConfig: collectConfig,
    acquireInstanceLock: acquireInstanceLock,
    acquireFileLock: acquireFileLock,
    releaseInstanceLock: releaseInstanceLock,
    lockLoop: lockLoop,
    enterStandby: enterStandby,
    isStandby: function () { return instanceStandby; },
    setStandby: function (v) { instanceStandby = !!v; },
    authDecision: authDecision,
    checkAuth: checkAuth,
    safeEqual: safeEqual,
    corsHeadersFor: corsHeadersFor,
    handleTelegramCommand: handleTelegramCommand,
    tgAuthorized: tgAuthorized,
    apiRateLimited: apiRateLimited,
    LOCK_FILE: LOCK_FILE,
    DATA_DIR: DATA_DIR,
    STATE_FILE: STATE_FILE,
    EX: EX,
    setExitConfig: setExitConfig,
    netBreakEven: netBreakEven,
    earlyProtectStop: earlyProtectStop,
    tickVolPct: tickVolPct,
    estimateLossPct: estimateLossPct,
    openRiskUsd: openRiskUsd,
    exposureUsd: exposureUsd,
    resumeBot: resumeBot,
    logBaselineReset: logBaselineReset,
    setPause: setPause,
    networkTelemetry: networkTelemetry,
    fetchJson: fetchJson,
    netStats: netStats,
    setSleep: setSleep,
    sessionChanged: sessionChanged,
    noteSellFailure: noteSellFailure,
    writeOffPosition: writeOffPosition,
    freshEntryPrice: freshEntryPrice,
    dsPairs: dsPairs,
    assessMarketHealth: assessMarketHealth,
    entryBlockReason: entryBlockReason,
    positionDataState: positionDataState,
    cpmmOut: cpmmOut,
    poolReserves: poolReserves,
    nowMs: nowMs,
    numOrNull: numOrNull,
    nonNegOrNull: nonNegOrNull,
    posOrNull: posOrNull,
    positionMarkUsd: positionMarkUsd,
    isPriceStale: isPriceStale,
    snapshotRuntime: snapshotRuntime,
    restoreRuntime: restoreRuntime,
    kIndexFor: kIndexFor,
    auditLog: auditLog,
    redact: redact,
    writeFileAtomic: writeFileAtomic,
    pairMetrics: pairMetrics,
    scorePair: scorePair,
    evaluatePair: evaluatePair,
    classifyRugReport: classifyRugReport,
    classifyPoolKind: classifyPoolKind,
    classifyNoPair: classifyNoPair,
    scoreAudit: scoreAudit,
    stageBySource: stageBySource,
    discoveryPool: discoveryPool,
    noPairAttempts: noPairAttempts,
    rescanGap: rescanGap,
    enrichRugWithFullReport: enrichRugWithFullReport,
    classifyMintAccount: classifyMintAccount,
    applyOnchainCheck: applyOnchainCheck,
    extractPoolLp: extractPoolLp,
    normRiskName: normRiskName,
    matchRugAlias: matchRugAlias,
    RUG_RISK_ALIASES: RUG_RISK_ALIASES,
    pendingPolicy: pendingPolicy,
    rugResult: rugResult,
    setMintCooldown: setMintCooldown,
    runRugCheckAgent: runRugCheckAgent,
    runSizerAgent: runSizerAgent,
    computeSize: computeSize,
    evaluateSizer: evaluateSizer,
    sizerGlobalBlock: sizerGlobalBlock,
    updateSizerBlock: updateSizerBlock,
    poolKeyOf: poolKeyOf,
    runScannerAgent: runScannerAgent,
    discoverMints: discoverMints,
    evaluateExits: evaluateExits,
    detectEmergency: detectEmergency,
    ingestTick: ingestTick,
    getRt: getRt,
    posRt: posRt,
    rugCache: rugCache,
    executeBuy: executeBuy,
    executeSell: executeSell,
    applyBuyFill: applyBuyFill,
    applySellFill: applySellFill,
    ExecutionAdapter: ExecutionAdapter,
    PaperExecutionAdapter: PaperExecutionAdapter,
    LiveSolanaExecutionAdapter: LiveSolanaExecutionAdapter,
    reconcileBooks: reconcileBooks,
    auditPosition: auditPosition,
    normalizePosition: normalizePosition,
    revalue: revalue,
    resetSession: resetSession,
    checkDrawdown: checkDrawdown,
    housekeeping: housekeeping,
    gasTopup: gasTopup,
    gasFreeSol: gasFreeSol,
    txFeeSol: txFeeSol,
    worstCaseSol: worstCaseSol,
    exitReserveSol: exitReserveSol,
    setSolPrice: setSolPrice,
    dsTokens: dsTokens,
    jupiterPrices: jupiterPrices,
    fetchMonitorData: fetchMonitorData,
    ENDPOINT_GAP_MS: ENDPOINT_GAP_MS,
    parsePctText: parsePctText,
    parseJupTokens: parseJupTokens,
    backoff429: backoff429,
    entriesInFlight: function () { return entriesInFlight; }
  };
}
