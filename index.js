```javascript
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

// ============================================================================
// CONFIGURAZIONE E VARIABILI D'AMBIENTE
// ============================================================================
const PORT = parseInt(process.env.PORT || '3000', 10);
const DASHBOARD_TOKEN = (process.env.DASHBOARD_TOKEN || '').trim();
const START_EQUITY = parseFloat(process.env.START_EQUITY || '100');
const MAX_POSITIONS = parseInt(process.env.MAX_POSITIONS || '2', 10);
const SIZE_PCT = parseFloat(process.env.SIZE_PCT || '0.30'); // 30% dell'equity
const DD_STOP_PCT = parseFloat(process.env.DD_STOP_PCT || '30'); // Stop automatico a -30% DD
const FEE_NETWORK_USD = parseFloat(process.env.FEE_NETWORK_USD || '0.005'); // Fee gas Solana simulata
const FEE_SWAP_PCT = parseFloat(process.env.FEE_SWAP_PCT || '0.25'); // 0.25% swap fee (Raydium/Jupiter)
const SCAN_INTERVAL_MS = parseInt(process.env.SCAN_INTERVAL_MS || '15000', 10);

// Opzionali: Notifiche Telegram per backup e alert
const TG_BOT_TOKEN = (process.env.TG_BOT_TOKEN || '').trim();
const TG_CHAT_ID = (process.env.TG_CHAT_ID || '').trim();

const DATA_DIR = path.join(__dirname, 'data');
const STATE_FILE = path.join(DATA_DIR, 'state.json');
const HTML_FILE = path.join(__dirname, 'index.html');

const INSTANCE_ID = crypto.randomBytes(3).toString('hex').toUpperCase();
const START_TIME = Date.now();

// ============================================================================
// PERSISTENZA DELLO STATO E INIZIALIZZAZIONE
// ============================================================================
function ensureDataDir() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
  } catch (err) {
    console.error('[STORAGE] Errore creazione directory data:', err.message);
  }
}

function createInitialState() {
  const now = Date.now();
  return {
    status: 'ACTIVE',
    pauseReason: '',
    startEquity: START_EQUITY,
    availableCash: START_EQUITY,
    peakEquity: START_EQUITY,
    feesPaid: 0,
    openPositions: [],
    closedTrades: [],
    equityHistory: [{ t: now, equity: START_EQUITY }],
    logs: [
      { t: now, m: `SYSTEM Avvio istanza ${INSTANCE_ID} con equity iniziale $${START_EQUITY.toFixed(2)}` }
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
      sizer: `Base ${Math.round(SIZE_PCT * 100)}% equity`,
      executor: 'Monitoraggio prezzi attivo',
      logger: 'Audit trail attivo',
      equity: `Start $${START_EQUITY.toFixed(2)}`
    },
    seenMints: {} // Evita rientri immediati sullo stesso token
  };
}

let state = createInitialState();

function loadState() {
  ensureDataDir();
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.availableCash === 'number') {
        state = Object.assign(createInitialState(), parsed);
        addLog(`SYSTEM Stato ripristinato da disco (Equity: $${calcTotalEquity().toFixed(2)})`);
      }
    }
  } catch (err) {
    console.error('[STORAGE] Errore caricamento stato, uso stato pulito:', err.message);
  }
}

function saveState() {
  ensureDataDir();
  try {
    const tmpFile = STATE_FILE + '.tmp';
    fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tmpFile, STATE_FILE);
  } catch (err) {
    console.error('[STORAGE] Errore salvataggio stato:', err.message);
  }
}

function addLog(msg) {
  state.logs.unshift({ t: Date.now(), m: msg });
  if (state.logs.length > 100) {
    state.logs.length = 100;
  }
  state.agents.logger = `Ultimo: ${msg.split(' ')[0]} (${new Date().toLocaleTimeString('it-IT')})`;
}

// ============================================================================
// CALCOLI FINANZIARI E METRICHE
// ============================================================================
function calcUnrealizedPnl() {
  let unrealized = 0;
  for (const pos of state.openPositions) {
    unrealized += pos.pnlUsd;
  }
  return unrealized;
}

function calcTotalEquity() {
  let lockedValue = 0;
  for (const pos of state.openPositions) {
    lockedValue += pos.currentValueUsd;
  }
  return state.availableCash + lockedValue;
}

function recordEquityPoint() {
  const eq = calcTotalEquity();
  if (eq > state.peakEquity) {
    state.peakEquity = eq;
  }
  const now = Date.now();
  const lastPt = state.equityHistory[state.equityHistory.length - 1];
  // Registra un punto ogni 60 secondi oppure se c'è stata una variazione significativa
  if (!lastPt || now - lastPt.t >= 60000 || Math.abs(eq - lastPt.equity) >= 0.05) {
    state.equityHistory.push({ t: now, equity: Number(eq.toFixed(4)) });
    if (state.equityHistory.length > 300) {
      state.equityHistory.shift();
    }
  }
  const pnl = eq - state.startEquity;
  const pnlPct = state.startEquity > 0 ? (pnl / state.startEquity) * 100 : 0;
  state.agents.equity = `$${eq.toFixed(2)} (${pnl >= 0 ? '+' : ''}${pnlPct.toFixed(1)}%)`;
}

// ============================================================================
// INTEGRAZIONI API ESTERNE (DEXSCREENER, RUGCHECK, TELEGRAM)
// ============================================================================
async function fetchJson(url, timeoutMs = 7000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctl.signal,
      headers: { 'Accept': 'application/json', 'User-Agent': 'GeminiBot/1.0' }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function sendTelegramMessage(text) {
  if (!TG_BOT_TOKEN || !TG_CHAT_ID) return;
  try {
    await fetch(`https://api.telegram.org/bot${TG_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: TG_CHAT_ID,
        text: text.slice(0, 4000)
      })
    });
  } catch (err) {
    console.error('[TELEGRAM] Errore invio messaggio:', err.message);
  }
}

// ============================================================================
// PIPELINE AUTONOMA DEI 6 AGENTI
// ============================================================================

// AGENTE 1: SCANNER (Cerca token trending su Solana via DexScreener)
async function runScannerAgent() {
  state.stats.cycles++;
  state.agents.scanner = `Ciclo #${state.stats.cycles} - Scansione DexScreener...`;
  try {
    const profiles = await fetchJson('https://api.dexscreener.com/token-boosts/latest/v1');
    if (!Array.isArray(profiles)) return [];

    // Filtra solo token Solana non ancora processati di recente
    const now = Date.now();
    const solMints = [];
    for (const item of profiles) {
      if (item.chainId === 'solana' && item.tokenAddress) {
        const lastSeen = state.seenMints[item.tokenAddress] || 0;
        if (now - lastSeen > 30 * 60 * 1000) { // Cooldown 30 min per mint
          solMints.push(item.tokenAddress);
        }
      }
      if (solMints.length >= 10) break;
    }

    if (solMints.length === 0) {
      state.agents.scanner = `Ciclo #${state.stats.cycles}: nessun nuovo boost Solana`;
      return [];
    }

    // Recupera dati di mercato dettagliati per i mint trovati
    const pairsData = await fetchJson(`https://api.dexscreener.com/latest/dex/tokens/${solMints.join(',')}`);
    const pairs = Array.isArray(pairsData.pairs) ? pairsData.pairs : [];

    // Raggruppa per baseToken prendendo la pool con maggiore liquidità
    const bestPairs = new Map();
    for (const p of pairs) {
      if (p.chainId !== 'solana' || !p.baseToken || !p.baseToken.address) continue;
      const addr = p.baseToken.address;
      const liq = Number(p.liquidity?.usd || 0);
      if (!bestPairs.has(addr) || liq > Number(bestPairs.get(addr).liquidity?.usd || 0)) {
        bestPairs.set(addr, p);
      }
    }

    const candidates = [];
    for (const [mint, p] of bestPairs.entries()) {
      state.stats.scanned++;
      state.seenMints[mint] = now;

      const ticker = p.baseToken.symbol || 'UNKNOWN';
      const priceUsd = parseFloat(p.priceUsd || '0');
      const liqUsd = Number(p.liquidity?.usd || 0);
      const vol5m = Number(p.volume?.m5 || 0);
      const txns5m = p.txns?.m5 || { buys: 0, sells: 0 };
      const buys = Number(txns5m.buys || 0);
      const sells = Number(txns5m.sells || 0);
      const totalTx = buys + sells;
      const buyRatio = totalTx > 0 ? (buys / totalTx) * 100 : 0;
      const priceChange5m = Number(p.priceChange?.m5 || 0);

      // Gate: 2+ segnali (liquidità >= $15k, volume 5m >= $2k, momentum positivo) e buy ratio >= 70%
      let signals = 0;
      if (liqUsd >= 15000) signals++;
      if (vol5m >= 2000) signals++;
      if (priceChange5m > 2) signals++;

      if (priceUsd <= 0 || signals < 2 || buyRatio < 70 || totalTx < 5) {
        state.stats.filtered++;
        addLog(`FILTERED ${ticker} scartato (sig: ${signals}/3, buyRatio: ${buyRatio.toFixed(0)}%, liq: $${Math.round(liqUsd)})`);
        continue;
      }

      candidates.push({
        mint,
        ticker,
        dex: p.dexId || 'solana',
        priceUsd,
        liqUsd,
        buyRatio,
        signals
      });
    }

    state.agents.scanner = `Trovati ${candidates.length} candidati su ${bestPairs.size} pool`;
    return candidates;
  } catch (err) {
    state.agents.scanner = `Errore API: ${err.message}`;
    return [];
  }
}

// AGENTE 2: RUG CHECK (Fail-Closed tramite API RugCheck.xyz)
async function runRugCheckAgent(candidate) {
  state.agents.rug = `Analisi ${candidate.ticker}...`;
  try {
    const report = await fetchJson(`https://api.rugcheck.xyz/v1/tokens/${candidate.mint}/report/summary`, 6000);
    // RugCheck restituisce score e array risks. Fail-closed se score alto o rischi "danger"
    const score = Number(report.score || 0);
    const risks = Array.isArray(report.risks) ? report.risks : [];
    const hasDanger = risks.some(r => String(r.level || '').toLowerCase() === 'danger');

    if (hasDanger || score > 2500) {
      state.stats.rugBlocks++;
      state.agents.rug = `BLOCKED ${candidate.ticker} (score ${score})`;
      addLog(`SKIP ${candidate.ticker} bloccato da RugCheck (score: ${score}, danger: ${hasDanger})`);
      return false;
    }

    state.agents.rug = `PASS ${candidate.ticker} (score ${score})`;
    return true;
  } catch (err) {
    // Fail-closed: se l'API RugCheck non risponde o va in timeout, si scarta il token
    state.stats.rugBlocks++;
    state.agents.rug = `FAIL-CLOSED su ${candidate.ticker}`;
    addLog(`SKIP ${candidate.ticker} RugCheck non raggiungibile (${err.message})`);
    return false;
  }
}

// AGENTE 3: SIZER (Calcolo size posizione e gestione drawdown)
function runSizerAgent() {
  const eq = calcTotalEquity();
  const ddPct = state.peakEquity > 0 ? ((eq - state.peakEquity) / state.peakEquity) * 100 : 0;

  if (ddPct <= -DD_STOP_PCT) {
    state.status = 'PAUSED';
    state.pauseReason = `Drawdown limite raggiunto (${ddPct.toFixed(1)}%)`;
    addLog(`SYSTEM Bot in PAUSA automatica: ${state.pauseReason}`);
    return 0;
  }

  let effectivePct = SIZE_PCT;
  if (state.stats.consecutiveLosses >= 2) {
    effectivePct = SIZE_PCT / 2; // Dimezza la size dopo 2 loss consecutive
  }

  let targetUsd = eq * effectivePct;
  // Riserva le fee di ingresso
  const maxAffordable = state.availableCash - FEE_NETWORK_USD;
  if (targetUsd > maxAffordable) {
    targetUsd = maxAffordable;
  }

  if (targetUsd < 2) {
    state.agents.sizer = 'Cassa insufficiente (< $2)';
    return 0;
  }

  state.agents.sizer = `Size $${targetUsd.toFixed(2)} (${Math.round(effectivePct * 100)}% eq)`;
  return Number(targetUsd.toFixed(2));
}

// AGENTE 4: EXECUTOR (Apertura, Ladder TP1/TP2 e Stop Loss)
function openPosition(candidate, sizeUsd) {
  const swapFee = sizeUsd * (FEE_SWAP_PCT / 100);
  const totalFee = FEE_NETWORK_USD + swapFee;
  const netInvested = sizeUsd - swapFee;

  state.availableCash -= (sizeUsd + FEE_NETWORK_USD);
  state.feesPaid += totalFee;

  const pos = {
    id: crypto.randomBytes(4).toString('hex'),
    mint: candidate.mint,
    ticker: candidate.ticker,
    dex: candidate.dex,
    entryPrice: candidate.priceUsd,
    currentPrice: candidate.priceUsd,
    sizeUsd: sizeUsd,
    costBasisRemaining: netInvested,
    currentValueUsd: netInvested,
    remainingPct: 100,
    mult: 1.0,
    pnlUsd: -totalFee,
    pnlPct: (-totalFee / sizeUsd) * 100,
    feesUsd: totalFee,
    tp1: false,
    tp2: false,
    openedAt: Date.now()
  };

  state.openPositions.push(pos);
  state.agents.executor = `APERTO ${pos.ticker} @ $${pos.entryPrice.toFixed(6)}`;
  addLog(`ENTER ${pos.ticker} size $${sizeUsd.toFixed(2)} @ $${pos.entryPrice.toFixed(6)} (buyRatio ${candidate.buyRatio.toFixed(0)}%)`);
}

function closePartialOrFullPosition(posIndex, pctToClose, reason) {
  const pos = state.openPositions[posIndex];
  const fraction = pctToClose / pos.remainingPct;
  const grossProceeds = pos.currentValueUsd * fraction;
  const swapFee = grossProceeds * (FEE_SWAP_PCT / 100);
  const totalFee = FEE_NETWORK_USD + swapFee;
  const netProceeds = Math.max(0, grossProceeds - totalFee);

  state.availableCash += netProceeds;
  state.feesPaid += totalFee;
  pos.feesUsd += totalFee;

  if (pctToClose >= pos.remainingPct) {
    // Chiusura totale
    const finalNetPnl = (state.availableCash - (state.availableCash - netProceeds)) - pos.costBasisRemaining - totalFee;
    // Calcolo preciso del PnL netto sull'intero trade
    const totalReturned = netProceeds + (pos.realizedPartialUsd || 0);
    const tradeNetPnl = totalReturned - pos.sizeUsd;
    const tradePnlPct = (tradeNetPnl / pos.sizeUsd) * 100;

    state.stats.closed++;
    state.stats.realizedPnl += tradeNetPnl;

    if (tradeNetPnl >= 0) {
      state.stats.wins++;
      state.stats.consecutiveLosses = 0;
    } else {
      state.stats.losses++;
      state.stats.consecutiveLosses++;
    }

    const tradeRecord = {
      at: Date.now(),
      ticker: pos.ticker,
      mint: pos.mint,
      net: Number(tradeNetPnl.toFixed(3)),
      pnlPct: Number(tradePnlPct.toFixed(2)),
      fees: Number(pos.feesUsd.toFixed(3)),
      reason
    };

    if (!state.stats.bestTrade || tradeRecord.net > state.stats.bestTrade.net) {
      state.stats.bestTrade = { ticker: tradeRecord.ticker, net: tradeRecord.net };
    }
    if (!state.stats.worstTrade || tradeRecord.net < state.stats.worstTrade.net) {
      state.stats.worstTrade = { ticker: tradeRecord.ticker, net: tradeRecord.net };
    }

    state.closedTrades.unshift(tradeRecord);
    if (state.closedTrades.length > 50) state.closedTrades.length = 50;

    state.openPositions.splice(posIndex, 1);
    addLog(`EXIT ${pos.ticker} (${reason}) Netto: ${tradeNetPnl >= 0 ? '+' : ''}$${tradeNetPnl.toFixed(2)} (${tradePnlPct.toFixed(1)}%)`);
    state.agents.executor = `CHIUSO ${pos.ticker}: ${reason}`;
  } else {
    // Presa di profitto parziale (Ladder TP)
    pos.costBasisRemaining *= (1 - fraction);
    pos.currentValueUsd *= (1 - fraction);
    pos.remainingPct -= pctToClose;
    pos.realizedPartialUsd = (pos.realizedPartialUsd || 0) + netProceeds;

    addLog(`TP ${pos.ticker} (${reason}) venduto ${pctToClose}%, incassato $${netProceeds.toFixed(2)}`);
    state.agents.executor = `TP ${pos.ticker} (${reason})`;
  }
}

async function updateOpenPositions() {
  if (state.openPositions.length === 0) {
    state.agents.executor = 'Nessuna posizione da gestire';
    return;
  }

  try {
    const mints = state.openPositions.map(p => p.mint).join(',');
    const data = await fetchJson(`https://api.dexscreener.com/latest/dex/tokens/${mints}`);
    const pairs = Array.isArray(data.pairs) ? data.pairs : [];

    const priceMap = new Map();
    for (const p of pairs) {
      if (p.chainId === 'solana' && p.baseToken?.address && p.priceUsd) {
        const addr = p.baseToken.address;
        const liq = Number(p.liquidity?.usd || 0);
        if (!priceMap.has(addr) || liq > priceMap.get(addr).liq) {
          priceMap.set(addr, { price: parseFloat(p.priceUsd), liq });
        }
      }
    }

    // Iterazione inversa per permettere la rimozione sicura delle posizioni chiuse
    for (let i = state.openPositions.length - 1; i >= 0; i--) {
      const pos = state.openPositions[i];
      const market = priceMap.get(pos.mint);
      if (!market || market.price <= 0) continue;

      pos.currentPrice = market.price;
      pos.mult = pos.currentPrice / pos.entryPrice;
      pos.currentValueUsd = pos.costBasisRemaining * pos.mult;

      const totalEstimatedReturn = pos.currentValueUsd + (pos.realizedPartialUsd || 0);
      pos.pnlUsd = totalEstimatedReturn - pos.sizeUsd;
      pos.pnlPct = (pos.pnlUsd / pos.sizeUsd) * 100;

      const ageMinutes = (Date.now() - pos.openedAt) / 60000;

      // 1. Stop Loss (-25% dall'entry)
      if (pos.mult <= 0.75) {
        closePartialOrFullPosition(i, pos.remainingPct, 'STOP LOSS -25%');
        continue;
      }

      // 2. Trailing Stop se TP1 è già stato colpito e ritraccia sotto 1.35x
      if (pos.tp1 && pos.mult <= 1.35) {
        closePartialOrFullPosition(i, pos.remainingPct, 'TRAILING STOP 1.35x');
        continue;
      }

      // 3. TP1 a 2.0x (Vende 50% della posizione iniziale)
      if (!pos.tp1 && pos.mult >= 2.0) {
        pos.tp1 = true;
        closePartialOrFullPosition(i, 50, 'TP1 2.0x');
        continue;
      }

      // 4. TP2 a 4.0x (Vende un ulteriore 30%, lasciando 20% moonbag)
      if (pos.tp1 && !pos.tp2 && pos.mult >= 4.0) {
        pos.tp2 = true;
        closePartialOrFullPosition(i, 30, 'TP2 4.0x');
        continue;
      }

      // 5. Moonbag Take Profit a 8.0x (Chiude tutto)
      if (pos.mult >= 8.0) {
        closePartialOrFullPosition(i, pos.remainingPct, 'TP3 MOONBAG 8.0x');
        continue;
      }

      // 6. Time Stop: se dopo 45 minuti non ha fatto almeno +15%, chiude per liberare slot
      if (ageMinutes >= 45 && pos.mult < 1.15 && !pos.tp1) {
        closePartialOrFullPosition(i, pos.remainingPct, 'TIME STOP 45m');
        continue;
      }
    }
  } catch (err) {
    state.agents.executor = `Errore aggiornamento prezzi: ${err.message}`;
  }
}

// CICLO PRINCIPALE DEL MOTORE DI TRADING
let isLoopRunning = false;
async function tradingTick() {
  if (isLoopRunning) return;
  isLoopRunning = true;

  try {
    // Aggiorna sempre le posizioni aperte (anche se in PAUSED, per proteggere il capitale)
    await updateOpenPositions();

    // Verifica drawdown complessivo
    const eq = calcTotalEquity();
    const ddPct = state.peakEquity > 0 ? ((eq - state.peakEquity) / state.peakEquity) * 100 : 0;
    if (state.status === 'ACTIVE' && ddPct <= -DD_STOP_PCT) {
      state.status = 'PAUSED';
      state.pauseReason = `Drawdown limite superato (${ddPct.toFixed(1)}%)`;
      addLog(`SYSTEM Bot messo in PAUSA: ${state.pauseReason}`);
    }

    // Se attivo e ci sono slot disponibili, scansiona nuovi ingressi
    if (state.status === 'ACTIVE' && state.openPositions.length < MAX_POSITIONS) {
      const candidates = await runScannerAgent();
      for (const cand of candidates) {
        if (state.openPositions.length >= MAX_POSITIONS) break;
        if (state.openPositions.some(p => p.mint === cand.mint)) continue;

        const isSafe = await runRugCheckAgent(cand);
        if (!isSafe) continue;

        const sizeUsd = runSizerAgent();
        if (sizeUsd <= 0) break;

        openPosition(cand, sizeUsd);
      }
    } else if (state.status === 'ACTIVE') {
      state.agents.scanner = `Slot pieni (${state.openPositions.length}/${MAX_POSITIONS}) - Monitoraggio`;
    }

    recordEquityPoint();
    saveState();
  } catch (err) {
    console.error('[ENGINE] Errore nel ciclo principale:', err);
  } finally {
    isLoopRunning = false;
  }
}

// ============================================================================
// GENERAZIONE ICONA PNG E ASSET PWA DINAMICI
// ============================================================================
function generateSolidPng(width, height, r, g, b) {
  // Genera un PNG valido 100% nativo senza librerie esterne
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
  ihdr[8] = 8; // Bit depth
  ihdr[9] = 2; // Color type: Truecolor RGB

  const rowSize = 1 + width * 3;
  const raw = Buffer.alloc(rowSize * height);
  for (let y = 0; y < height; y++) {
    raw[y * rowSize] = 0; // Filter None
    for (let x = 0; x < width; x++) {
      const idx = y * rowSize + 1 + x * 3;
      // Bordo verde smeraldo (#34d399) e sfondo scuro (#0d1321)
      const isBorder = x < 16 || x >= width - 16 || y < 16 || y >= height - 16;
      raw[idx] = isBorder ? 52 : r;
      raw[idx + 1] = isBorder ? 211 : g;
      raw[idx + 2] = isBorder ? 153 : b;
    }
  }

  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

const ICON_192_PNG = generateSolidPng(192, 192, 13, 19, 33);

const MANIFEST_JSON = JSON.stringify({
  name: 'Gemini Bot - Live Dashboard',
  short_name: 'Gemini Bot',
  start_url: '/',
  display: 'standalone',
  background_color: '#060911',
  theme_color: '#060911',
  icons: [
    { src: '/icon-192.png', sizes: '192x192', type: 'image/png' }
  ]
}, null, 2);

const SERVICE_WORKER_JS = `
self.addEventListener('install', (e) => {
  self.skipWaiting();
});
self.addEventListener('activate', (e) => {
  e.waitUntil(clients.claim());
});
self.addEventListener('fetch', (e) => {
  if (e.request.url.includes('/api/')) return;
  e.respondWith(
    fetch(e.request).catch(() => caches.match(e.request))
  );
});
`;

// ============================================================================
// SERVER HTTP E API REST
// ============================================================================
function checkAuth(req) {
  if (!DASHBOARD_TOKEN) return true;
  const authHeader = req.headers['authorization'] || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  return token === DASHBOARD_TOKEN;
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function buildStateResponse() {
  const equity = calcTotalEquity();
  const unrealizedPnl = calcUnrealizedPnl();
  const pnl = equity - state.startEquity;
  const pnlPct = state.startEquity > 0 ? (pnl / state.startEquity) * 100 : 0;
  const drawdownPct = state.peakEquity > 0 ? ((equity - state.peakEquity) / state.peakEquity) * 100 : 0;
  const winRate = state.stats.closed > 0 ? (state.stats.wins / state.stats.closed) * 100 : 0;

  return {
    serverTime: Date.now(),
    instanceId: INSTANCE_ID,
    storage: 'JSON File (data/state.json)',
    status: state.status,
    pauseReason: state.pauseReason,
    equity: Number(equity.toFixed(4)),
    startEquity: state.startEquity,
    availableCash: Number(state.availableCash.toFixed(4)),
    peakEquity: Number(state.peakEquity.toFixed(4)),
    pnl: Number(pnl.toFixed(4)),
    pnlPct: Number(pnlPct.toFixed(2)),
    unrealizedPnl: Number(unrealizedPnl.toFixed(4)),
    drawdownPct: Number(drawdownPct.toFixed(2)),
    feesPaid: Number(state.feesPaid.toFixed(4)),
    config: {
      maxPositions: MAX_POSITIONS,
      sizePct: SIZE_PCT,
      ddStopPct: DD_STOP_PCT,
      feeNetworkUsd: FEE_NETWORK_USD,
      feeSwapPct: FEE_SWAP_PCT
    },
    agents: state.agents,
    openPositions: state.openPositions,
    closedTrades: state.closedTrades,
    equityHistory: state.equityHistory,
    logs: state.logs.slice(0, 50),
    stats: {
      ...state.stats,
      winRate: Number(winRate.toFixed(1)),
      uptimeMs: Date.now() - START_TIME
    }
  };
}

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  // 1. Frontend HTML
  if (req.method === 'GET' && (urlPath === '/' || urlPath === '/index.html')) {
    fs.readFile(HTML_FILE, 'utf8', (err, html) => {
      if (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Errore: file index.html non trovato nella root del progetto.');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
    });
    return;
  }

  // 2. Asset PWA
  if (req.method === 'GET' && urlPath === '/manifest.json') {
    res.writeHead(200, { 'Content-Type': 'application/manifest+json; charset=utf-8' });
    res.end(MANIFEST_JSON);
    return;
  }

  if (req.method === 'GET' && urlPath === '/sw.js') {
    res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
    res.end(SERVICE_WORKER_JS);
    return;
  }

  if (req.method === 'GET' && urlPath === '/icon-192.png') {
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' });
    res.end(ICON_192_PNG);
    return;
  }

  // 3. Healthcheck pubblico (utile per Render/Railway/Fly.io)
  if (req.method === 'GET' && urlPath === '/health') {
    sendJson(res, 200, { ok: true, instanceId: INSTANCE_ID, status: state.status });
    return;
  }

  // 4. API Protette
  if (urlPath.startsWith('/api/')) {
    if (!checkAuth(req)) {
      sendJson(res, 401, { error: 'Non autorizzato: token non valido o mancante.' });
      return;
    }

    if (req.method === 'GET' && urlPath === '/api/state') {
      sendJson(res, 200, buildStateResponse());
      return;
    }

    if (req.method === 'POST' && urlPath === '/api/reset') {
      let body = '';
      req.on('data', chunk => {
        body += chunk;
        if (body.length > 1e4) req.destroy();
      });
      req.on('end', async () => {
        try {
          const parsed = JSON.parse(body || '{}');
          if (parsed.confirm !== 'RESET') {
            sendJson(res, 400, { error: 'Conferma RESET mancante.' });
            return;
          }

          // Backup su Telegram prima del reset (se configurato)
          const oldEq = calcTotalEquity();
          await sendTelegramMessage(
            `🔄 GEMINI BOT - BACKUP PRE-RESET (${INSTANCE_ID})\n` +
            `Equity finale: $${oldEq.toFixed(2)}\n` +
            `Trade chiusi: ${state.stats.closed} (${state.stats.wins}W / ${state.stats.losses}L)\n` +
            `PnL Realizzato: $${state.stats.realizedPnl.toFixed(2)}`
          );

          state = createInitialState();
          addLog('SYSTEM Sessione resettata manualmente dall\'utente.');
          saveState();

          sendJson(res, 200, { ok: true });
        } catch (err) {
          sendJson(res, 400, { error: 'Richiesta JSON non valida.' });
        }
      });
      return;
    }
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('404 Not Found');
});

// ============================================================================
// AVVIO SERVER E SCHEDULER
// ============================================================================
loadState();

server.listen(PORT, '0.0.0.0', () => {
  console.log(`====================================================`);
  console.log(` GEMINI BOT ATTIVO SULLA PORTA ${PORT} (Istanza: ${INSTANCE_ID})`);
  console.log(` Auth Token: ${DASHBOARD_TOKEN ? 'ATTIVO' : 'DISATTIVO (Accesso libero)'}`);
  console.log(`====================================================`);

  // Primo tick immediato e poi intervallo regolare
  tradingTick();
  setInterval(tradingTick, SCAN_INTERVAL_MS);
});

// Gestione chiusura pulita (SIGTERM / SIGINT)
function gracefulShutdown(signal) {
  console.log(`\n[SYSTEM] Ricevuto ${signal}, salvataggio stato in corso...`);
  saveState();
  server.close(() => {
    process.exit(0);
  });
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
```