<!DOCTYPE html>
<!--
Gemini Bot v4.0 Apex Protect - dashboard autocontenuta (zero dipendenze esterne), servita da GET / di index.js.
Dati: GET /api/state ogni 3s con header Authorization: Bearer <token>. Token da ?token= (poi tolto dall'URL) o da localStorage.
Reset: POST /api/reset con {"confirm":"RESET"} dopo doppia conferma. PWA: /manifest.json, /icon-192.png, /sw.js.
Campi letti da buildStateResponse(): equity, startEquity, peakEquity, availableCash, pnl, pnlPct, unrealizedPnl, drawdownPct,
feesPaid, slippagePaid, config, openPositions, closedTrades, equityHistory, logs, stats, analytics, funnel, gas, books, network.
Opzionali: marketHealth, risk, candidates, paperOnly, standby, passport, dashboardAuth.
In errore di rete il polling rallenta (backoff fino a 30s). La dashboard degrada se i campi nuovi mancano.
-->
<html lang="it">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#060911">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<title>Gemini Bot — Apex Protect</title>
<link rel="manifest" href="/manifest.json">
<link rel="icon" href="/icon-192.png">
<link rel="apple-touch-icon" href="/icon-192.png">
<style>
:root{
  --bg:#080b10; --cd:#10161f; --cd2:#0c121a; --bd:#243044; --tx:#e7edf5; --mu:#8b97ab;
  --g:#3dd68c; --r:#f07178; --a:#e6b450; --b:#7eb6ff;
  --mono:"IBM Plex Mono","ui-monospace","Cascadia Code",Menlo,Consolas,monospace;
  --sans:"Avenir Next","Segoe UI","Trebuchet MS",sans-serif;
}
*{box-sizing:border-box}
html{background:var(--bg)}
body{margin:0;padding:0 12px calc(20px + env(safe-area-inset-bottom));background:var(--bg);color:var(--tx);font:13px/1.45 var(--sans)}
header{position:sticky;top:0;z-index:5;margin:0 -12px 8px;padding:calc(10px + env(safe-area-inset-top)) 12px 10px;display:flex;flex-wrap:wrap;gap:8px;align-items:center;background:rgba(8,11,16,.92);border-bottom:1px solid var(--bd);backdrop-filter:blur(8px)}
h1{margin:0;font-size:16px;letter-spacing:.02em;font-weight:650}
h1 span{color:var(--g)}
h2{margin:0 0 8px;font-size:11px;font-weight:650;letter-spacing:.08em;text-transform:uppercase;color:var(--mu)}
.lead{margin:0 0 12px;color:var(--mu);font-size:12.5px;max-width:78ch}
.bd{display:inline-flex;align-items:center;min-height:22px;padding:1px 8px;border:1px solid var(--bd);border-radius:99px;font:11px var(--mono);white-space:nowrap}
.ok{color:var(--g);border-color:#1f6f55}.er{color:var(--r);border-color:#7f2d2d}.wn{color:var(--a);border-color:#7a5a12}.in{color:var(--b);border-color:#1f4a7a}
.sp{flex:1;min-width:8px}
button,input{background:var(--cd);color:var(--tx);border:1px solid var(--bd);border-radius:8px;padding:8px 12px;font:12px var(--mono);min-height:44px}
button{cursor:pointer}button.rs{color:var(--r);border-color:#7f2d2d}
button:hover{border-color:#3a4d6a}
button:focus-visible,input:focus-visible{outline:2px solid var(--g);outline-offset:1px}
#tkw{display:flex;gap:6px;align-items:center}#tkw[hidden],.bn[hidden],.nt[hidden]{display:none}
input{width:148px}
.bn{margin:0 0 10px;padding:10px 12px;border:1px solid #7f2d2d;border-radius:10px;background:#2a1215;color:#fecaca}
.g{display:grid;gap:10px;margin-bottom:10px}
.kp{grid-template-columns:repeat(auto-fit,minmax(160px,1fr))}
.t2{grid-template-columns:repeat(auto-fit,minmax(min(100%,360px),1fr))}
.pg{grid-template-columns:repeat(auto-fill,minmax(260px,1fr))}
.cd{min-width:0;padding:12px 14px;background:linear-gradient(180deg,var(--cd),var(--cd2));border:1px solid var(--bd);border-radius:12px}
.mb{margin-bottom:10px}
.l,.s{color:var(--mu);font-size:11px}
.s,.v,.kv b,td{font-family:var(--mono);font-variant-numeric:tabular-nums}
.v{margin:2px 0 0;font-size:20px;font-weight:600;letter-spacing:-.02em}
.up{color:var(--g)}.dn{color:var(--r)}.am{color:var(--a)}.mu{color:var(--mu)}
.tr{height:5px;margin:6px 0;overflow:hidden;background:#162033;border-radius:3px}.tr i{display:block;height:100%;background:var(--g)}
.kv{display:grid;grid-template-columns:auto 1fr;gap:4px 12px}.kv span{color:var(--mu)}.kv b{font-weight:500;text-align:right}
.hd{display:flex;justify-content:space-between;align-items:baseline;gap:8px}
.ad{margin-top:4px;font:10px/1.5 var(--mono);color:var(--mu);word-break:break-all}td.pp{white-space:normal;word-break:break-all;font-size:10px}
.tg{padding:0 6px;border:1px solid var(--bd);border-radius:4px;font:10px var(--mono);color:var(--mu)}.tg.on{color:var(--g);border-color:#1f6f55;background:#0c2a22}
.pl{display:flex;flex-wrap:wrap;gap:6px;align-items:center}.pl>div{flex:1;min-width:72px;padding:6px 8px;border:1px solid var(--bd);border-radius:8px;background:#0c121a}.pl b{display:block;font:600 17px var(--mono)}
.br{display:grid;grid-template-columns:54px 1fr 40px;gap:6px;align-items:center;margin:3px 0;font:11px var(--mono)}.br i{display:block;height:8px;border-radius:3px;background:var(--r);opacity:.8}
#cw{position:relative}#cv{display:block;width:100%;height:230px;touch-action:pan-y}
#tip{position:absolute;display:none;padding:4px 7px;background:#0a0f1c;border:1px solid var(--bd);border-radius:6px;font:11px var(--mono);white-space:nowrap;pointer-events:none}
.sc{overflow-x:auto;-webkit-overflow-scrolling:touch}table{width:100%;border-collapse:collapse;font-size:12px}
th{padding:4px 6px;border-bottom:1px solid var(--bd);color:var(--mu);font-weight:550;text-align:left;white-space:nowrap}
td{padding:4px 6px;border-bottom:1px solid #152033;white-space:nowrap}td.w{min-width:150px;max-width:340px;white-space:normal}
tr.hl td{color:var(--a)}
#lg{max-height:290px;overflow:auto;font:11px/1.55 var(--mono);word-break:break-word}#lg div{padding:2px 0;border-bottom:1px solid #121a28}
.nt{position:fixed;left:50%;bottom:calc(14px + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:9;padding:8px 14px;background:var(--cd);border:1px solid;border-radius:8px;font:12px var(--mono);max-width:calc(100% - 24px)}
@media(max-width:480px){.v{font-size:17px}input{width:100%}body{padding-left:12px;padding-right:12px}.br{grid-template-columns:minmax(0,72px) minmax(0,1fr) 36px}.kv{grid-template-columns:minmax(0,1fr) minmax(0,1.2fr)}.kv b{overflow-wrap:anywhere}}
@media (prefers-reduced-motion: reduce){*{transition:none!important}}
</style>
</head>
<body>
<header>
<h1><span>Gemini</span> Bot</h1><span id="ver" class="bd in">v-</span><span id="book" class="bd ok" title="Libro di uscite">Apex Protect</span><span id="iid" class="bd" title="instanceId">-</span><span id="mode" class="bd wn">-</span><span id="st" class="bd">-</span><span id="bk" class="bd">libri -</span><span id="cn" class="bd wn" role="status" aria-live="polite">connessione...</span>
<span class="sp"></span>
<span id="tkw" hidden><input id="tk" type="password" placeholder="token" autocomplete="off"><button id="tks">Salva</button></span>
<button id="tkb" title="Imposta token">Token</button><button id="rs" class="rs">Reset Sessione</button>
</header>
<div id="bn" class="bn" hidden></div>
<div id="nt" class="nt" hidden></div>
<main>
<p id="lead" class="lead">Paper trading su Solana: prezzi di mercato reali, esecuzioni solo simulate. Nessun wallet, nessuna transazione.</p>
<div id="kp" class="g kp"></div>
<section class="cd mb"><h2>Equity</h2><div id="cw"><svg id="cv" role="img" aria-label="Curva equity"></svg><div id="tip"></div></div></section>
<div class="g t2">
<section class="cd"><h2>Performance quant</h2><div id="qt"></div></section>
<section class="cd"><h2>Wallet gas e rete</h2><div id="gs"></div></section>
</div>
<section class="mb"><h2>Posizioni aperte <span id="pn" class="mu"></span></h2><div id="ps" class="g pg" style="margin:0"></div></section>
<div class="g t2">
<section class="cd"><h2>Funnel scanner</h2><div id="fn"></div></section>
<section class="cd"><h2>RugCheck e quasi-ingressi</h2><div id="rg"></div></section>
</div>
<div class="g t2">
<section class="cd"><h2>Salute dati e provider</h2><div id="hl"></div></section>
<section class="cd"><h2>Rischio, baseline e ordini</h2><div id="rk"></div></section>
</div>
<section class="cd mb"><h2>Diagnostica candidati (perche questo punteggio)</h2><div id="dg" class="sc"></div></section>
<section class="cd mb"><h2>Ultimi scarti</h2><div id="rj" class="sc"></div></section>
<div class="g t2">
<section class="cd"><h2>Trade chiusi</h2><div id="ct" class="sc"></div></section>
<section class="cd"><h2>Log eventi</h2><div id="lg"></div></section>
</div>
</main>
<script>
(function () {
'use strict';
var K = 'gb_token', CL = 6, CR = 58, tok = '', cs = 'init', lastOk = 0, busy = 0, timer = 0, pts = [], st0 = 0, hovX = -1, failStreak = 0;
var LC = { ENTER: '#34d399', EXIT: '#fbbf24', TP: '#6ee7b7', MOONBAG: '#a78bfa', SKIP: '#7e8ba3', FILTERED: '#64748b', SYSTEM: '#60a5fa', GAS: '#fb923c', RUGCHECK: '#f87171', EXEC: '#f472b6', SCAN: '#94a3b8', WAIT: '#94a3b8', SIZER: '#fbbf24' };
function $(i) { return document.getElementById(i); }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
function N(v) { v = Number(v); return isFinite(v) ? v : 0; }
function F(v, d) { v = Number(v); return isFinite(v) ? v.toFixed(d == null ? 2 : d) : '-'; }
function U(v, s) { v = Number(v); if (!isFinite(v)) return '-'; var a = Math.abs(v); return (v < 0 ? '-' : s && v > 0 ? '+' : '') + '$' + a.toFixed(a < 100 ? 3 : 2); }
function L(v) { return '$' + Math.round(N(v)).toLocaleString('en-US'); }
function P(v, d) { v = Number(v); return isFinite(v) ? (v > 0 ? '+' : '') + v.toFixed(d == null ? 2 : d) + '%' : '-'; }
function C(v) { v = Number(v); return v > 0 ? 'up' : v < 0 ? 'dn' : ''; }
function hm(t) { var d = new Date(N(t)); return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2) + ':' + ('0' + d.getSeconds()).slice(-2); }
function tl(t) { var d = new Date(N(t)); return ('0' + d.getDate()).slice(-2) + '/' + ('0' + (d.getMonth() + 1)).slice(-2) + ' ' + hm(t).slice(0, 5); }
function dur(ms) { var s = Math.max(0, Math.floor(N(ms) / 1000)), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return h ? h + 'h ' + m + 'm' : m ? m + 'm ' + (s % 60) + 's' : s + 's'; }
function kv(r) { return '<div class="kv">' + r.map(function (x) { return '<span>' + x[0] + '</span><b class="' + (x[2] || '') + '">' + x[1] + '</b>'; }).join('') + '</div>'; }
// valore di mercato: mancante = n/d, mai zero inventato
function M(v) { return v === null || v === undefined || !isFinite(Number(v)) ? 'n/d' : '$' + Math.round(Number(v)).toLocaleString('en-US'); }
function srcl(s) { s = String(s || ''); return /pairs/.test(s) ? 'DexScreener pool' : /tokens/.test(s) ? 'DexScreener token' : s; }
function datum(d) { return !d || d.value === null || d.value === undefined ? 'n/d' : M(d.value) + (d.at ? '<br><span class="s" title="' + esc(d.source) + ' (ora di ricezione)">' + esc(srcl(d.source)) + ' ' + hm(d.at) + '</span>' : ''); }
// Passaporto Operativo: identita (mint, pool, DEX) e valori di mercato all'ingresso
function passp(p) {
  var pp = p.passport || {}, lq = pp.liquidityUsd || (p.entryLiqUsd === null || p.entryLiqUsd === undefined ? null : { value: p.entryLiqUsd });
  return '<div class="l" style="margin-top:8px">Passaporto</div>' +
    kv([['Market cap ingresso', datum(pp.marketCapUsd)], ['FDV ingresso', datum(pp.fdvUsd)], ['Liquidita ingresso', datum(lq)], ['DEX', esc(pp.dex || p.dexId || p.dex || 'n/d')]]) +
    '<div class="ad">mint ' + esc(p.mint || 'n/d') + '<br>pool ' + esc(pp.pairAddress || p.pairAddress || 'n/d') + '<br>trade ' + esc(p.id || 'n/d') + '</div>';
}
function trdp(t) {
  var pp = t.passport || {}, v = function (d) { return !d || d.value === null || d.value === undefined ? 'n/d' : M(d.value) + (d.at ? ' (' + esc(srcl(d.source)) + ' ' + hm(d.at) + ')' : ''); };
  return '<tr><td colspan="8" class="pp mu">mint ' + esc(t.mint || 'n/d') + ' | pool ' + esc(pp.pairAddress || 'n/d') + ' | ' + esc(pp.dex || 'DEX n/d') +
    '<br>MC ' + v(pp.marketCapUsd) + ' | FDV ' + v(pp.fdvUsd) + ' | Liq ' + v(pp.liquidityUsd) + '</td></tr>';
}
function note(m, ok) { var n = $('nt'); n.textContent = m; n.className = 'nt ' + (ok ? 'ok' : 'er'); n.hidden = false; setTimeout(function () { n.hidden = true; }, 4000); }

try {
  var q = new URLSearchParams(location.search).get('token');
  if (q) { tok = q; try { localStorage.setItem(K, q); } catch (e) {} history.replaceState(null, '', location.pathname + location.hash); }
  else tok = localStorage.getItem(K) || '';
} catch (e) {}

function api(p, o) {
  o = o || {}; o.cache = 'no-store';
  if (tok) { o.headers = o.headers || {}; o.headers['Authorization'] = 'Bearer ' + tok; }
  return fetch(p, o);
}

function head(j) {
  var b = j.books || {}, ok = j.status === 'ACTIVE', hard = /HARD FLOOR/i.test(j.pauseReason || ''), bn = $('bn'), s = $('st'), k = $('bk');
  $('ver').textContent = 'v' + j.version; $('iid').textContent = j.instanceId; $('mode').textContent = j.mode + ' \u00b7 simulato'; $('mode').title = 'PAPER TRADING: nessuna operazione reale, nessun wallet, nessuna chiave. I prezzi sono dati di mercato reali, le esecuzioni sono simulate.';
  var sy = j.strategy || {}, ex = (j.config && j.config.exits) || {}, book = $('book'), lead = $('lead');
  if (book) { book.textContent = sy.name || 'Apex Protect'; book.title = (sy.book || '') + (sy.note ? ' — ' + sy.note : ''); }
  if (lead) lead.textContent = sy.note ? ('Paper only. ' + sy.note + ' Time stop ' + (ex.timeStopMin != null ? ex.timeStopMin : sy.timeStopMin) + ' min se il trade non parte.') : 'Paper trading su Solana: prezzi di mercato reali, esecuzioni solo simulate. Nessun wallet, nessuna transazione.';
  s.textContent = j.status + (!ok && j.pauseReason ? ' - ' + String(j.pauseReason).slice(0, 32) : '');
  s.className = 'bd ' + (ok ? 'ok' : 'er'); s.title = j.pauseReason || '';
  k.textContent = b.ok ? 'libri OK' : 'drift ' + U(b.drift, 1); k.className = 'bd ' + (b.ok ? 'ok' : 'er');
  k.title = 'cassa ' + F(b.cash, 4) + ' | attesa ' + F(b.expectedCash, 4) + ' | drift ' + F(b.drift, 4);
  var msgs = [], rk = j.risk || {}, mh = j.marketHealth || {}, sz = rk.sizerBlock;
  if (sz && ok) {
    s.textContent = j.status + ' \u00b7 sizer bloccato'; s.className = 'bd wn'; s.title = sz.reason || '';
    msgs.push('<b>Nessun ingresso possibile (Sizer)</b>: ' + esc(sz.category) + ' - ' + esc(sz.reason));
  }
  if (!ok) msgs.push('<b>' + (hard ? 'Blocco definitivo (hard floor)' : 'Bot in pausa') + '</b>' + (j.pauseReason ? ': ' + esc(j.pauseReason) : '') + '<br>' +
    (hard ? 'Sblocco solo con Reset Sessione o /reset su Telegram.' : 'Riattivabile con /riprendi su Telegram (non azzera il drawdown giornaliero).'));
  if (rk.killSwitch) msgs.push('<b>KILL SWITCH attivo</b>: nessun nuovo ingresso. Le uscite continuano. /unkill su Telegram.');
  if (mh.state && mh.state !== 'OK') msgs.push('<b>Dati di mercato: ' + esc(mh.state) + '</b>' + (mh.reason ? ' - ' + esc(mh.reason) : '') + '<br>Nuovi ingressi bloccati; le posizioni con prezzo non aggiornato non sono presentate come liquidabili.');
  if (j.standby) msgs.push('<b>Istanza in STANDBY</b>: un\'altra istanza detiene il lock, questa non fa trading.');
  if (j.dashboardAuth === 'insecure') msgs.push('<b>Autenticazione disattivata</b>: ALLOW_INSECURE_DASHBOARD e attivo. Va bene solo in anteprima locale; se il processo e raggiungibile da altri imposta DASHBOARD_TOKEN.');
  if (!msgs.length) { bn.hidden = true; return; }
  bn.hidden = false;
  bn.innerHTML = msgs.join('<hr style=\"border:0;border-top:1px solid #334155;margin:6px 0\">');
}

function kpi(j) {
  var a = j.analytics || {}, s = j.stats || {}, c = j.config || {}, dd = N(a.dayDdPct), lm = N(a.dayLimitPct),
    u = lm < 0 ? Math.min(1, Math.max(0, dd / lm)) : 0,
    cards = [
      ['Equity', U(j.equity), 'start ' + U(j.startEquity) + ' | picco ' + U(j.peakEquity), C(N(j.equity) - N(j.startEquity))],
      ['PnL totale', U(j.pnl, 1), P(j.pnlPct), C(j.pnl)],
      ['PnL non realizzato', U(j.unrealizedPnl, 1), 'realizzato ' + U(s.realizedPnl, 1), C(j.unrealizedPnl)],
      ['Cassa disponibile', U(j.availableCash), 'posizioni ' + (j.openPositions || []).length + '/' + N(c.maxPositions), ''],
      ['Drawdown da picco', P(j.drawdownPct), 'hard floor ' + U(a.floorUsd) + ' (' + N(c.hardFloorPct) + '%) | margine ' + U(a.floorMarginUsd), C(j.drawdownPct)],
      ['Drawdown giornaliero', P(a.dayDdPct), 'limite ' + P(lm, 0) + ' | residuo ' + U(a.dayResidualUsd) + ' (' + F(a.dayResidualPct, 1) + '%)', C(dd)]
    ];
  $('kp').innerHTML = cards.map(function (x, i) {
    return '<div class="cd"><div class="l">' + x[0] + '</div><div class="v ' + x[3] + '">' + x[1] + '</div><div class="s">' + x[2] + '</div>' +
      (i === 5 ? '<div class="tr"><i style="width:' + (u * 100) + '%;background:' + (u > 0.75 ? 'var(--r)' : u > 0.5 ? 'var(--a)' : 'var(--g)') + '"></i></div>' : '') + '</div>';
  }).join('');
}

function chart(j) {
  pts = (j.equityHistory || []).filter(function (p) { return p && isFinite(p.t) && isFinite(p.equity); });
  st0 = N(j.startEquity); draw();
}

function draw() {
  var cv = $('cv'), w = cv.clientWidth, h = cv.clientHeight || 230, i;
  if (!w || !h) return;
  cv.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
  function txt(x, y, t, fill, anchor) {
    return '<text x="' + x + '" y="' + y + '" fill="' + fill + '" font-size="10" font-family="ui-monospace, Menlo, Consolas, monospace"' + (anchor ? ' text-anchor="' + anchor + '"' : '') + '>' + esc(t) + '</text>';
  }
  if (pts.length < 2) {
    cv.innerHTML = txt(10, 22, 'In attesa di dati equity...', '#8b97ab');
    $('tip').style.display = 'none';
    return;
  }
  var T = 10, B = 20, pw = w - CL - CR, ph = h - T - B, t0 = pts[0].t, t1 = pts[pts.length - 1].t, mn = st0, mx = st0;
  for (i = 0; i < pts.length; i++) { mn = Math.min(mn, pts[i].equity); mx = Math.max(mx, pts[i].equity); }
  var pd = (mx - mn) * 0.12 || Math.abs(mx) * 0.01 || 1; mn -= pd; mx += pd;
  function X(t) { return CL + (t1 > t0 ? (t - t0) / (t1 - t0) : 0) * pw; }
  function Y(v) { return T + (mx - v) / (mx - mn) * ph; }
  var up = pts[pts.length - 1].equity >= st0, col = up ? '#3dd68c' : '#f07178';
  var parts = [];
  for (i = 0; i < 4; i++) {
    var gy = T + ph * i / 3;
    parts.push('<line x1="' + CL + '" y1="' + gy + '" x2="' + (CL + pw) + '" y2="' + gy + '" stroke="#1a2738" stroke-width="1"/>');
    parts.push(txt(CL + pw + 4, gy + 3, (mx - (mx - mn) * i / 3).toFixed(3), '#8b97ab'));
  }
  var d = 'M' + X(pts[0].t) + ',' + (T + ph);
  for (i = 0; i < pts.length; i++) d += ' L' + X(pts[i].t) + ',' + Y(pts[i].equity);
  var area = d + ' L' + X(t1) + ',' + (T + ph) + ' Z';
  var gid = 'eqg';
  parts.push('<defs><linearGradient id="' + gid + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + col + '" stop-opacity="0.28"/><stop offset="1" stop-color="' + col + '" stop-opacity="0"/></linearGradient></defs>');
  parts.push('<path d="' + area + '" fill="url(#' + gid + ')"/>');
  var line = '';
  for (i = 0; i < pts.length; i++) line += (i ? ' L' : 'M') + X(pts[i].t) + ',' + Y(pts[i].equity);
  parts.push('<path d="' + line + '" fill="none" stroke="' + col + '" stroke-width="1.6" stroke-linejoin="round"/>');
  parts.push('<line x1="' + CL + '" y1="' + Y(st0) + '" x2="' + (CL + pw) + '" y2="' + Y(st0) + '" stroke="#8b97ab" stroke-width="1" stroke-dasharray="4 4"/>');
  parts.push(txt(CL + 4, Math.max(12, Y(st0) - 4), 'start ' + st0.toFixed(2), '#8b97ab'));
  parts.push(txt(CL, h - 6, tl(t0), '#8b97ab'));
  parts.push(txt(CL + pw, h - 6, tl(t1), '#8b97ab', 'end'));
  var tp = $('tip');
  if (hovX < 0) { cv.innerHTML = parts.join(''); tp.style.display = 'none'; return; }
  var tt = t0 + (hovX - CL) / pw * (t1 - t0), b = 0, dd = 1e18;
  for (i = 0; i < pts.length; i++) { var dlt = Math.abs(pts[i].t - tt); if (dlt < dd) { dd = dlt; b = i; } }
  var qp = pts[b], hx = X(qp.t), hy = Y(qp.equity), dl = qp.equity - st0;
  parts.push('<line x1="' + hx + '" y1="' + T + '" x2="' + hx + '" y2="' + (T + ph) + '" stroke="#475569" stroke-width="1"/>');
  parts.push('<circle cx="' + hx + '" cy="' + hy + '" r="3.5" fill="' + col + '"/>');
  cv.innerHTML = parts.join('');
  tp.innerHTML = tl(qp.t) + '<br><b>' + U(qp.equity) + '</b> <span class="' + C(dl) + '">' + U(dl, 1) + '</span>';
  tp.style.display = 'block'; tp.style.left = Math.min(Math.max(0, hx + 10), w - tp.offsetWidth) + 'px'; tp.style.top = '4px';
}

function quant(j) {
  var a = j.analytics || {}, s = j.stats || {};
  $('qt').innerHTML = kv([
    ['Win rate', F(a.winRate, 1) + '% (' + N(s.wins) + 'W / ' + N(s.losses) + 'L su ' + N(a.closed) + ')'],
    ['Profit factor', esc(a.profitFactorText)],
    ['Expectancy', U(a.expectancyUsd, 1) + ' / ' + P(a.expectancyPct), C(a.expectancyUsd)],
    ['Payoff', F(a.payoff, 2)],
    ['Avg win', U(a.avgWin), 'up'],
    ['Avg loss', '-' + U(a.avgLoss), 'dn'],
    ['Serie perdite', N(s.consecutiveLosses) + ' (max ' + N(a.maxConsecutiveLosses) + ')', N(s.consecutiveLosses) >= 2 ? 'am' : ''],
    ['Fee totali', U(j.feesPaid)],
    ['Slippage totale', U(j.slippagePaid)],
    ['Libri (invarianti)', (j.books && j.books.invariantsOk === false) ? 'INCOERENTI: ' + esc(((j.books.issues || [])[0]) || '') : 'coerenti', (j.books && j.books.invariantsOk === false) ? 'dn' : 'up']
  ]);
}

function gasn(j) {
  var g = j.gas || {}, n = j.network || {}, ks = Object.keys(n);
  $('gs').innerHTML = kv([
    ['SOL totale', F(g.sol, 4) + ' (' + U(N(g.sol) * N(g.solUsd)) + ')'],
    ['SOL libero', F(g.freeSol, 4), 'up'],
    ['Vincolato', F(N(g.reservedSol) + N(g.rentLockedSol), 4) + ' (riserva ' + F(g.reservedSol, 4) + ' + rent ' + F(g.rentLockedSol, 4) + ')'],
    ['Speso', F(g.spentSol, 4) + ' (tip ' + F(g.tipsSol, 4) + ')']
  ]) + '<div class="sc" style="margin-top:8px"><table><tr><th>Endpoint</th><th>Call</th><th>OK</th><th>Err</th><th>429</th><th>Cooldown</th></tr>' +
    ks.map(function (k) {
      var e = n[k], cd = N(e.cooldownMs);
      return '<tr class="' + (cd > 0 ? 'hl' : '') + '"><td>' + esc(k) + '</td><td>' + N(e.calls) + '</td><td>' + N(e.ok) + '</td><td>' + N(e.err) + '</td><td class="' + (N(e.rl429) > 0 ? 'dn' : 'mu') + '">' + N(e.rl429) + '</td><td>' + (cd > 0 ? F(cd / 1000, 0) + 's' : '-') + '</td></tr>';
    }).join('') + '</table></div>';
}

function flags(p) {
  var o = [];
  if (p.liquidatable === false) o.push('<span class="bd er" title="Nessuna vendita simulata: valore marcato a 0">NON LIQUIDABILE</span>');
  if (p.priceStale) o.push('<span class="bd wn" title="Il prezzo non e aggiornato: nessun profitto riconosciuto">PREZZO NON AGGIORNATO' + (p.priceAgeMs ? ' ' + Math.round(p.priceAgeMs / 1000) + 's' : '') + '</span>');
  if (p.dataState && p.dataState !== 'FRESH' && p.dataState !== 'STALE_PRICE' && p.dataState !== 'UNSELLABLE') o.push('<span class="bd wn">' + esc(p.dataState) + '</span>');
  return o.length ? '<div style="margin:4px 0">' + o.join(' ') + '</div>' : '';
}

function poss(j) {
  var a = j.openPositions || [], now = N(j.serverTime) || Date.now();
  $('pn').textContent = '(' + a.length + '/' + N((j.config || {}).maxPositions) + ')';
  $('ps').innerHTML = a.length ? a.map(function (p) {
    var ld = (p.entryLiqUsd === null || p.entryLiqUsd === undefined || !(N(p.entryLiqUsd) > 0) || p.liqUsd === null || p.liqUsd === undefined) ? null : (N(p.liqUsd) / N(p.entryLiqUsd) - 1) * 100,
      tg = ['tp1', 'tp2', 'tp3'].map(function (k) { return '<span class="tg' + (p[k] ? ' on' : '') + '">' + (k === 'tp3' ? 'MOONBAG' : k.toUpperCase()) + '</span>'; }).join(' ');
    return '<div class="cd"><div class="hd"><b>' + esc(p.ticker) + '</b><span class="s ' + C(N(p.mult) - 1) + '">' + F(p.mult, 2) + 'x (picco ' + F(p.peakMult, 2) + 'x)</span></div>' +
      '<div class="v ' + C(p.pnlUsd) + '">' + U(p.pnlUsd, 1) + ' <span class="s ' + C(p.pnlPct) + '">' + P(p.pnlPct) + '</span></div><div>' + tg + '</div>' +
      '<div class="tr"><i style="width:' + Math.max(0, Math.min(100, N(p.remainingPct))) + '%"></i></div>' +
      flags(p) +
      kv([['Residuo', F(p.remainingPct, 0) + '%'], ['Size / valore', U(p.sizeUsd) + ' / ' + (p.priceStale || p.liquidatable === false ? '<span class="am">' + U(p.markUsd) + ' (prudente)</span>' : U(p.currentValueUsd))],
        ['Liquidita', (p.liqUsd === null || p.liqUsd === undefined ? 'n/d' : L(p.liqUsd)) + ' vs ' + (p.entryLiqUsd === null || p.entryLiqUsd === undefined ? 'n/d' : L(p.entryLiqUsd)) + ' (' + (ld === null ? 'n/d' : P(ld, 0)) + ')', ld !== null && ld < -30 ? 'dn' : ''],
        ['Pareggio netto', p.netBreakEvenMult ? F(p.netBreakEvenMult, 2) + 'x' : 'n/d'],
        ['Recuperato / a rischio', F(p.recoveredPct, 0) + '% / ' + U(p.capitalAtRiskUsd) + (p.freeRoll ? ' (free-roll)' : '')],
        ['Score ingresso', F(p.entryScore, 1)], ['Aperta da', dur(now - N(p.openedAt))]]) + passp(p) + '</div>';
  }).join('') : '<div class="cd s">Nessuna posizione aperta</div>';
}

function kinds(o) {
  var ks = Object.keys(o || {});
  return ks.length ? ks.map(function (k) { return esc(k) + ' ' + N(o[k]); }).join(', ') : 'nessuno';
}

function bySrc(f) {
  var b = f.bySource || {}, ks = Object.keys(b);
  if (!ks.length) return '';
  return '<div class="sc" style="margin:6px 0"><table><tr><th>Sorgente</th><th>Contr.</th><th>Senza coppia</th><th>Gate</th><th>Score</th><th>Rug ok</th><th>Ingressi</th></tr>' + ks.map(function (k) {
    var x = b[k];
    return '<tr><td>' + esc(k) + '</td><td>' + N(x.checked) + '</td><td>' + N(x.noPair) + '</td><td>' + N(x.gateOk) + '</td><td>' + N(x.scoreOk) + '</td><td>' + N(x.rugPass) + '</td><td>' + N(x.entries) + '</td></tr>';
  }).join('') + '</table></div>';
}

function fun(j) {
  var f = j.funnel || {}, rt = f.reasonsTop || [], mx = rt.length ? N(rt[0][1]) || 1 : 1,
    st = [['Controllati', f.checked === undefined ? N(f.evaluated) + N(f.noPair) : f.checked, ''], ['Con coppia', f.evaluated, ''], ['Gate ok', f.passedGates, F(f.gatePassPct, 1) + '%'], ['Score ok', f.passedScore, F(f.scorePassPct, 1) + '%'], ['Ingressi', f.entries, '']];
  $('fn').innerHTML = '<div class="pl">' + st.map(function (x, i) {
    return (i ? '<span class="mu">&rsaquo;</span>' : '') + '<div><b>' + N(x[1]) + '</b><span class="s">' + x[0] + (x[2] ? ' ' + x[2] : '') + '</span></div>';
  }).join('') + '</div>' +
    '<div class="s" style="margin:6px 0">controllati = con coppia + senza coppia (non e un rapporto) | scan ' + N(f.scans) + ' | mint visti ' + N(f.sightings) + ' (nuovi ' + N(f.discovered) + ') | senza coppia ' + N(f.noPair) + ' [' + kinds(f.noPairKinds) + '] | rivalutazioni ' + N(f.reevaluations) + ' | exec rifiutate ' + N(f.execReject) + ' | da ' + dur(f.sinceMs) + '</div>' + bySrc(f) +
    '<div class="l" style="margin-top:8px">Motivi di scarto (primo gate fallito)</div>' +
    (rt.length ? rt.map(function (r) {
      return '<div class="br"><span>' + esc(r[0]) + '</span><div><i style="width:' + (N(r[1]) / mx * 100) + '%"></i></div><span style="text-align:right">' + N(r[1]) + '</span></div>';
    }).join('') : '<div class="s">nessuno scarto registrato</div>');
}

function rug(j) {
  var f = j.funnel || {}, l = f.last || {}, rr = f.rugReasons || {}, nr = l.near || [],
    ks = Object.keys(rr).sort(function (a, b) { return N(rr[b]) - N(rr[a]); }).slice(0, 6);
  $('rg').innerHTML = '<div class="pl">' + [['Pass', f.rugPass, 'up'], ['Block', f.rugBlock, 'dn'], ['Pending', f.rugPending, 'am'], ['Errori', f.rugError, N(f.rugError) > 0 ? 'dn' : '']].map(function (x) {
    return '<div><b class="' + x[2] + '">' + N(x[1]) + '</b><span class="s">' + x[0] + '</span></div>';
  }).join('') + '</div>' +
    '<div class="s" style="margin-top:6px">pending: token unici ' + N(f.rugPendingUnique) + ' | scaduti ' + N(f.rugPendingExpired) + ' | risolti ' + N(f.rugPendingResolved) + '</div>' +
    '<div class="l" style="margin-top:8px">Pending per motivo</div><div class="s">' + kinds(f.rugPendingWhy) + '</div>' +
    '<div class="l" style="margin-top:8px">Errori RugCheck per tipo</div><div class="s">' + kinds(f.rugErrKinds) + '</div>' +
    '<div class="l" style="margin-top:8px">Motivi fatali RugCheck</div>' + (ks.length ? kv(ks.map(function (k) { return [esc(k), N(rr[k])]; })) : '<div class="s">nessuno</div>') +
    '<div class="l" style="margin-top:8px">Ultimo ciclo' + (l.at ? ' (' + hm(l.at) + ')' : '') + '</div>' +
    '<div class="s">pool ' + N(l.found) + ' | nuovi ' + N(l.fresh) + ' | valutati ' + N(l.evaluated) + ' | candidati ' + N(l.candidates) + ' | miglior score ' + F(l.bestScore, 0) + '</div>' +
    '<div class="l" style="margin-top:8px">Quasi-ingressi</div>' +
    (nr.length ? nr.map(function (x) { return '<div class="s am">' + esc(x) + '</div>'; }).join('') : '<div class="s">nessuno</div>');
}

function rej(j) {
  var r = (j.funnel || {}).recent || [];
  $('rj').innerHTML = r.length ? '<table><tr><th>Ora</th><th>Token</th><th>Codice</th><th>Motivo</th></tr>' + r.map(function (x) {
    return '<tr><td class="mu">' + hm(x.t) + '</td><td>' + esc(x.ticker) + '</td><td class="am">' + esc(x.code) + '</td><td class="w mu">' + esc(x.reason) + '</td></tr>';
  }).join('') + '</table>' : '<div class="s">nessuno scarto recente</div>';
}

function trd(j) {
  var c = j.closedTrades || [];
  $('ct').innerHTML = c.length ? '<table><tr><th>Ora</th><th>Token</th><th>Net</th><th>%</th><th>Picco</th><th>Min</th><th>Score</th><th>Uscita</th></tr>' + c.slice(0, 30).map(function (t) {
    return '<tr><td class="mu">' + hm(t.at) + '</td><td>' + esc(t.ticker) + '</td><td class="' + C(t.net) + '">' + U(t.net, 1) + '</td><td class="' + C(t.pnlPct) + '">' + P(t.pnlPct, 1) + '</td><td>' + F(t.peakMult, 2) + 'x</td><td>' + F(t.heldMin, 1) + '</td><td>' + F(t.score, 0) + '</td><td class="w mu">' + esc(t.reason) + '</td></tr>' + trdp(t);
  }).join('') + '</table>' : '<div class="s">nessun trade chiuso</div>';
}

function lgs(j) {
  $('lg').innerHTML = (j.logs || []).map(function (l) {
    var m = String(l.m || ''), i = m.indexOf(' '), t = i > 0 ? m.slice(0, i) : m;
    return '<div><span class="mu">' + hm(l.t) + '</span> <b style="color:' + (LC[t] || '#cbd5e1') + '">' + esc(t) + '</b>' + esc(i > 0 ? m.slice(i) : '') + '</div>';
  }).join('') || '<div class="s">nessun log</div>';
}

function health(j) {
  var mh = j.marketHealth || {}, n = j.network || {}, ks = Object.keys(n), cls = mh.state === 'OK' ? 'up' : (mh.state === 'RECOVERING' ? 'am' : 'dn');
  var ps = (j.openPositions || []), stale = ps.filter(function (p) { return p.priceStale; }).length, uns = ps.filter(function (p) { return p.liquidatable === false; }).length;
  $('hl').innerHTML = kv([
    ['Dati di mercato', esc(mh.state || 'n/d') + (mh.reason ? ' - ' + esc(mh.reason) : ''), cls],
    ['Provider degradati', (mh.degraded && mh.degraded.length) ? esc(mh.degraded.join(', ')) : 'nessuno', (mh.degraded && mh.degraded.length) ? 'am' : ''],
    ['Posizioni con prezzo non aggiornato', stale, stale ? 'am' : ''],
    ['Posizioni non liquidabili', uns, uns ? 'dn' : ''],
    ['Perdite da write-off', U(j.writeOffLossPaid), N(j.writeOffLossPaid) > 0 ? 'dn' : ''],
    ['Perdite da rug', U(j.rugLossPaid), N(j.rugLossPaid) > 0 ? 'dn' : '']
  ]) + '<div class="sc" style="margin-top:8px"><table><tr><th>Sorgente</th><th>Rate/min</th><th>Doc/min</th><th>429</th><th>5xx</th><th>Timeout</th><th>Attese locali</th></tr>' +
    ks.map(function (k) {
      var e = n[k];
      return '<tr title="' + esc(e.verdict429 || '') + '"><td>' + esc(k) + '</td><td>' + N(e.localRpm) + '</td><td>' + (e.docRpm === null || e.docRpm === undefined ? 'n/d' : N(e.docRpm)) + '</td><td class="' + (N(e.rl429) > 0 ? 'dn' : 'mu') + '">' + N(e.rl429) + '</td><td>' + N(e.s5xx) + '</td><td>' + N(e.timeouts) + '</td><td>' + N(e.skippedLocal) + '</td></tr>';
    }).join('') + '</table></div><div class="s">Passa il mouse sulla riga per l\'indicazione sull\'origine dei 429 (non e una prova).</div>';
}

function riskp(j) {
  var r = j.risk || {}, bl = r.baselineLog || [];
  $('rk').innerHTML = kv([
    ['Rischio aperto / tetto', U(r.openRiskUsd) + ' / ' + F(r.maxOpenRiskPct, 0) + '% equity'],
    ['Esposizione / tetto', U(r.exposureUsd) + ' / ' + F(r.maxExposurePct, 0) + '% equity'],
    ['Rischio per trade', F(r.riskPerTradePct, 1) + '% equity'],
    ['Fee / limite', F(r.feeDragPct, 1) + '% / ' + F(r.maxFeeDragPct, 0) + '% del capitale'],
    ['Baseline giornaliera', U(r.baselineEquity) + ' (rinnovo ' + (r.nextBaselineRolloverAt ? hm(r.nextBaselineRolloverAt) : 'n/d') + ')'],
    ['Kill switch', r.killSwitch ? 'ATTIVO' : 'no', r.killSwitch ? 'dn' : ''],
    ['Ingressi', r.entryBlock ? esc(r.entryBlock) : (r.sizerBlock ? 'bloccati dal Sizer' : 'consentiti'), r.entryBlock || r.sizerBlock ? 'am' : 'up'],
    ['Sizer', r.sizerBlock ? esc(r.sizerBlock.category) : 'nessun blocco globale', r.sizerBlock ? 'am' : ''],
    ['Ultimo rifiuto del Sizer', r.lastSizerReject ? esc(r.lastSizerReject.ticker + ' [' + r.lastSizerReject.code + '] ' + r.lastSizerReject.category) + ' ' + hm(r.lastSizerReject.at) : 'nessuno']
  ]) + (r.sizerBlock ? '<div class="s am">' + esc(r.sizerBlock.reason) + '</div>' : '') + (r.lastSizerReject ? '<div class="s">' + esc(r.lastSizerReject.reason) + '</div>' : '') + '<div class="l" style="margin-top:8px">Reset della baseline (registro)</div>' +
    (bl.length ? bl.slice(0, 5).map(function (b) { return '<div class="s">' + hm(b.t) + ' ' + esc(b.reason) + ' ' + U(b.from) + ' &rarr; ' + U(b.to) + ' (' + esc(b.by) + ')</div>'; }).join('') : '<div class="s">nessun reset registrato</div>');
}

function diag(j) {
  var c = j.candidates || [];
  $('dg').innerHTML = c.length ? '<table><tr><th>Ora</th><th>Token</th><th>Score</th><th>Market cap</th><th>FDV</th><th>Liquidita</th><th>Esito</th><th>Perche</th></tr>' + c.map(function (x) {
    var mk = x.market || {}, mt = mk.receivedAt ? esc(srcl(mk.source)) + ' ' + hm(mk.receivedAt) : '';
    var e = x.explain || {}, rel = e.reliability === undefined ? '' : ' | affidabilita ' + F(N(e.reliability) * 100, 0) + '%';
    return '<tr><td class="mu">' + hm(x.at) + '</td><td>' + esc(x.ticker) + (mt ? '<div class="s">' + mt + '</div>' : '') + '</td><td>' + F(x.score, 1) + '</td><td title="' + mt + '">' + M(mk.marketCapUsd) + '</td><td title="' + mt + '">' + M(mk.fdvUsd) + '</td><td title="' + mt + '">' + M(mk.liquidityUsd) + '</td><td class="' + (x.ok ? 'up' : 'am') + '">' + (x.ok ? 'CANDIDATO' : esc(x.code) + ' ' + esc(x.reason || '')) + '</td><td class="w mu">' + esc(e.summary || '') + rel + '</td></tr>';
  }).join('') + '</table>' : '<div class="s">nessuna valutazione recente arrivata al punteggio</div>';
}

function render(j) {
  [head, kpi, chart, quant, gasn, poss, fun, rug, health, riskp, diag, rej, trd, lgs].forEach(function (f) { try { f(j); } catch (e) { console.error(e); } });
}

function conn() {
  var c = $('cn'), age = lastOk ? Math.round((Date.now() - lastOk) / 1000) : 0, t, k;
  if (cs === '401') { t = '401 token'; k = 'er'; }
  else if (cs === 'off') { t = 'offline' + (lastOk ? ' ' + age + 's' : ''); k = 'er'; }
  else if (cs === 'ok') { t = age > 8 ? 'dati ' + age + 's fa' : 'dati aggiornati'; k = age > 8 ? 'wn' : 'ok'; c.title = 'La dashboard riceve dati aggiornati dal server. Non indica esecuzioni reali: il bot opera solo in PAPER.'; }
  else { t = 'connessione...'; k = 'wn'; }
  c.textContent = t; c.className = 'bd ' + k;
}

function pollDelay() {
  if (cs === 'ok' || cs === '401' || cs === 'init') return 3000;
  return Math.min(30000, 3000 * Math.pow(2, Math.min(4, failStreak)));
}

function tick() {
  clearTimeout(timer);
  if (busy) return;
  busy = 1;
  var ac = new AbortController(), to = setTimeout(function () { ac.abort(); }, 8000);
  api('/api/state', { signal: ac.signal }).then(function (r) {
    if (r.status === 401) { cs = '401'; $('tkw').hidden = false; return null; }
    if (r.status === 503) { cs = 'off'; r.json().then(function (e) { note((e && e.error) || 'API non configurate', false); }).catch(function () {}); return null; }
    if (r.status === 429) { cs = 'off'; note('Troppe richieste o tentativi: attendi qualche minuto', false); return null; }
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }).then(function (j) {
    if (j) { lastOk = Date.now(); cs = 'ok'; render(j); }
  }).catch(function () { cs = 'off'; }).then(function () {
    clearTimeout(to); busy = 0; conn();
    if (cs === 'ok' || cs === '401') failStreak = 0;
    else failStreak = Math.min(8, failStreak + 1);
    timer = setTimeout(tick, pollDelay());
  });
}

function mv(e) {
  var r = $('cv').getBoundingClientRect(), t = (e.touches && e.touches[0]) || e;
  hovX = Math.min(Math.max(t.clientX - r.left, CL), r.width - CR); draw();
}
function lv() { hovX = -1; draw(); }
var cvs = $('cv');
cvs.addEventListener('mousemove', mv); cvs.addEventListener('mouseleave', lv);
cvs.addEventListener('touchstart', mv, { passive: true }); cvs.addEventListener('touchmove', mv, { passive: true }); cvs.addEventListener('touchend', lv);
window.addEventListener('resize', draw);

$('tkb').onclick = function () { var w = $('tkw'); w.hidden = !w.hidden; if (!w.hidden) { $('tk').value = tok; $('tk').focus(); } };
$('tks').onclick = function () { tok = $('tk').value.trim(); try { localStorage.setItem(K, tok); } catch (e) {} $('tkw').hidden = true; tick(); };
$('tk').onkeydown = function (e) { if (e.key === 'Enter') $('tks').click(); };

$('rs').onclick = function () {
  if (!confirm('Reset Sessione: azzera equity, posizioni, trade e statistiche. Continuare?')) return;
  if (!confirm('Conferma finale: operazione irreversibile. Inviare RESET?')) return;
  api('/api/reset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: 'RESET' }) }).then(function (r) {
    if (r.status === 401) { cs = '401'; $('tkw').hidden = false; conn(); return { error: 'token non valido' }; }
    return r.json();
  }).then(function (j) {
    note(j && j.ok ? 'Sessione resettata' : 'Reset non eseguito: ' + ((j && j.error) || 'errore'), !!(j && j.ok)); tick();
  }).catch(function () { note('Reset fallito: errore di rete', false); });
};

if ('serviceWorker' in navigator) window.addEventListener('load', function () { navigator.serviceWorker.register('/sw.js').catch(function () {}); });
setInterval(conn, 1000);
conn(); tick();
})();
</script>
</body>
</html>
