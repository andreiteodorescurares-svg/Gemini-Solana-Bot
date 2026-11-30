<!DOCTYPE html>
<html lang="it">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#060911">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="Gemini Bot">
<title>Gemini Bot - Live Dashboard</title>
<link rel="manifest" href="/manifest.json">
<link rel="icon" href="/icon-192.png">
<link rel="apple-touch-icon" href="/icon-192.png">
<style>
:root{color-scheme:dark;--bg:#060911;--panel:#0d1321;--line:#1e293b;--txt:#e2e8f0;--mut:#94a3b8;--dim:#64748b;--ok:#34d399;--dn:#fb7185;--cy:#22d3ee;--am:#fbbf24;--vi:#a78bfa;--sk:#38bdf8;--fu:#e879f9}
*{box-sizing:border-box}
html,body{margin:0;background:var(--bg);color:var(--txt);font:14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-text-size-adjust:100%}
body{padding:0 env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
header{position:sticky;top:0;z-index:20;background:rgba(8,13,24,.96);border-bottom:1px solid var(--line);padding:calc(10px + env(safe-area-inset-top)) 14px 10px}
.hrow{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;max-width:1200px;margin:0 auto}
.brand{display:flex;align-items:center;gap:10px}
.logo{width:34px;height:34px;border-radius:10px;border:1px solid rgba(52,211,153,.3);background:linear-gradient(135deg,rgba(52,211,153,.2),rgba(34,211,238,.2),rgba(167,139,250,.2));color:var(--ok);display:flex;align-items:center;justify-content:center;font-weight:700;font-size:13px}
h1{font-size:15px;margin:0;letter-spacing:.02em}
.tagl{font-size:10px;color:var(--cy);border:1px solid #334155;border-radius:6px;padding:1px 5px;margin-left:4px}
.sub0{font-size:11px;color:var(--mut);overflow-wrap:anywhere}
.tools{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.pill{display:flex;align-items:center;gap:7px;border:1px solid var(--line);background:#0b1120;border-radius:12px;padding:5px 10px;font-size:12px}
.dot{width:9px;height:9px;border-radius:50%;background:var(--dim)}
.dot.ok{background:var(--ok)}.dot.dn{background:var(--dn)}.dot.am{background:var(--am)}.dot.vi{background:var(--vi)}
.pulse{animation:pd 1.6s ease-in-out infinite}
@keyframes pd{0%,100%{opacity:1}50%{opacity:.35}}
main{max-width:1200px;margin:0 auto;padding:14px;display:grid;gap:14px}
.grid{display:grid;gap:10px}
.kpis,.agents{grid-template-columns:repeat(2,1fr)}
.two{grid-template-columns:1fr}
@media(min-width:640px){.kpis,.agents{grid-template-columns:repeat(3,1fr)}}
@media(min-width:1000px){.kpis,.agents{grid-template-columns:repeat(6,1fr)}.two{grid-template-columns:7fr 5fr}}
.card{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:12px;box-shadow:0 12px 30px -12px rgba(0,0,0,.75)}
.lbl{font-size:10px;text-transform:uppercase;letter-spacing:.08em;color:var(--mut)}
.val{margin-top:4px;font-size:20px;font-weight:700;overflow-wrap:anywhere}
.sub{margin-top:3px;font-size:11px;color:var(--mut)}
h2{margin:0 0 8px;font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:#cbd5e1}
.h2row{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px}
.h2row h2{margin:0}
.badge{font-size:11px;color:var(--mut);border:1px solid var(--line);border-radius:8px;padding:2px 8px}
.agh{display:flex;align-items:center;justify-content:space-between;gap:6px}
.agn{font-size:11px;font-weight:700}
.tag{font-size:9px;border:1px solid #334155;border-radius:999px;padding:1px 6px;color:var(--mut)}
.agt{margin-top:6px;font-size:11px;color:#cbd5e1;overflow-wrap:anywhere}
.chartbox{position:relative;height:230px;border:1px solid var(--line);border-radius:10px;background:#070b14;overflow:hidden}
canvas{display:block;width:100%;height:100%}
.pos{border:1px solid var(--line);background:rgba(2,6,23,.7);border-radius:12px;padding:10px;margin-bottom:8px}
.prow{display:flex;align-items:center;gap:8px}
.tk{font-size:14px;font-weight:700;color:#fff}
.pg{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-top:6px;font-size:11px;color:#cbd5e1}
.pg b{color:#fff}
.pf{display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px;margin-top:6px;padding-top:6px;border-top:1px solid rgba(30,41,59,.8);font-size:10px;color:var(--mut)}
.scroll{overflow-x:auto}
table{width:100%;border-collapse:collapse;font-size:12px}
th{text-align:left;color:var(--mut);font-weight:500;padding:6px 8px;border-bottom:1px solid var(--line);white-space:nowrap}
td{padding:6px 8px;border-bottom:1px solid rgba(30,41,59,.6);white-space:nowrap}
.stats{display:grid;grid-template-columns:repeat(2,1fr);gap:8px}
@media(min-width:640px){.stats{grid-template-columns:repeat(5,1fr)}}
.st1{border:1px solid rgba(30,41,59,.8);background:rgba(2,6,23,.6);border-radius:10px;padding:8px}
.st1 .lbl{font-size:9px}
.st1 div+div{margin-top:2px;font-size:12px;font-weight:600;overflow-wrap:anywhere}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px}
.btn,.chip{font:inherit;font-size:12px;font-weight:600;color:var(--txt);background:#111827;border:1px solid #334155;border-radius:10px;padding:7px 11px;cursor:pointer}
.chip{padding:4px 9px;color:var(--mut)}
.chip.on{background:#334155;color:#fff}
.btn.danger{color:#fecdd3;border-color:rgba(251,113,133,.5);background:rgba(76,5,25,.35)}
.btn.main{color:#6ee7b7;border-color:rgba(52,211,153,.5);background:rgba(52,211,153,.15)}
.log{max-height:420px;overflow-y:auto;display:grid;gap:5px;font-size:12px}
.lr{border:1px solid rgba(30,41,59,.7);background:rgba(2,6,23,.6);border-radius:8px;padding:6px 9px;overflow-wrap:anywhere}
.bd{display:inline-block;border:1px solid #334155;border-radius:5px;padding:0 5px;margin:0 6px 0 4px;font-size:10px;font-weight:700}
.bd.ENTER{color:var(--ok);border-color:rgba(52,211,153,.4)}
.bd.TP{color:var(--cy);border-color:rgba(34,211,238,.4)}
.bd.EXIT{color:var(--sk);border-color:rgba(56,189,248,.4)}
.bd.SKIP{color:var(--dn);border-color:rgba(251,113,133,.4)}
.bd.FILTERED{color:var(--am);border-color:rgba(251,191,36,.4)}
.bd.SYSTEM{color:var(--vi);border-color:rgba(167,139,250,.4)}
.empty{padding:18px;text-align:center;font-size:12px;color:var(--dim);border:1px dashed var(--line);border-radius:10px}
.banner{display:none;border:1px solid var(--line);border-radius:12px;padding:10px 12px;font-size:12px}
.banner.show{display:block}
.banner.dn{border-color:rgba(251,113,133,.4);background:rgba(76,5,25,.35);color:#fecdd3}
.banner.am{border-color:rgba(251,191,36,.4);background:rgba(69,26,3,.35);color:#fde68a}
.banner.vi{border-color:rgba(167,139,250,.4);background:rgba(46,16,101,.3);color:#ddd6fe}
input{font:inherit;color:#fff;background:#020617;border:1px solid #334155;border-radius:10px;padding:8px 10px;width:100%}
.trow{display:flex;gap:8px}
.frow{display:flex;flex-wrap:wrap;align-items:center;gap:10px;justify-content:space-between;font-size:11px}
.hidden{display:none!important}
.ok{color:var(--ok)}.dn{color:var(--dn)}.cy{color:var(--cy)}.am{color:var(--am)}.vi{color:var(--vi)}.sk{color:var(--sk)}.fu{color:var(--fu)}.dim{color:var(--dim)}
</style>
</head>
<body>
<header>
  <div class="hrow">
    <div class="brand">
      <div class="logo mono">GB</div>
      <div>
        <h1>GEMINI BOT <span class="tagl mono">LIVE PAPER</span></h1>
        <div id="sub" class="sub0">In attesa dei dati dal server...</div>
      </div>
    </div>
    <div class="tools">
      <div class="pill mono"><span id="dot" class="dot"></span><span id="st" class="dim">CONNECTING</span></div>
      <div class="pill mono dim">AGG. <span id="upd" style="color:#fff">--:--:--</span></div>
      <button id="btn-install" class="btn main hidden" type="button">Installa</button>
      <button id="btn-set" class="btn" type="button">Token</button>
    </div>
  </div>
</header>
<main>
  <div id="banner" class="banner"></div>
  <div id="ioshint" class="banner vi">Per installare su iPhone: apri il menu Condividi di Safari e scegli Aggiungi alla schermata Home.</div>
  <section id="tokbox" class="card hidden">
    <h2>Token dashboard</h2>
    <div class="sub" style="margin:0 0 8px">Inserisci il valore di DASHBOARD_TOKEN impostato sul server. Resta salvato su questo dispositivo.</div>
    <div class="trow"><input id="in-token" type="password" placeholder="DASHBOARD_TOKEN" autocomplete="off"><button id="btn-save" class="btn main" type="button">Salva</button></div>
  </section>
  <section id="kpis" class="grid kpis"></section>
  <section>
    <div class="h2row"><h2>Autonomous Agent Pipeline (6 Agents)</h2><span class="badge mono">Gate: 2+ segnali, buy ratio &gt;= 70%, RugCheck PASS</span></div>
    <div id="agents" class="grid agents"></div>
  </section>
  <section class="grid two">
    <div class="card">
      <div class="h2row"><h2>Equity curve</h2><span id="chart-badge" class="badge mono">--</span></div>
      <div class="chartbox"><canvas id="chart"></canvas></div>
    </div>
    <div class="card">
      <div class="h2row"><h2>Posizioni aperte</h2><span id="pos-badge" class="badge mono">0 / 2</span></div>
      <div id="positions"></div>
    </div>
  </section>
  <section class="card">
    <h2>Statistiche</h2>
    <div id="stats" class="stats"></div>
  </section>
  <section class="card">
    <h2>Trade chiusi (ultimi 30)</h2>
    <div id="trades" class="scroll"></div>
  </section>
  <section class="card">
    <div class="h2row"><h2>Log (ultimi 50)</h2></div>
    <div id="chips" class="chips"></div>
    <div id="logs" class="log"></div>
  </section>
  <footer class="card">
    <div class="frow">
      <button id="btn-reset" class="btn danger" type="button">Reset sessione</button>
      <span id="foot" class="dim mono">Dati reali dal server, aggiornati ogni 5 secondi</span>
    </div>
  </footer>
</main>
<script>
(function () {
  'use strict';
  var LS_TOKEN = 'gb_token';
  var token = '';
  try { token = localStorage.getItem(LS_TOKEN) || ''; } catch (e) { token = ''; }
  var filter = 'ALL';
  var last = null;
  var NOW = Date.now();
  var busy = false;
  var deferredInstall = null;

  var KPIS = [['equity', 'Total Equity', ''], ['cash', 'Cassa disponibile', 'cy'], ['dd', 'Drawdown', ''], ['fees', 'Fee pagate', 'am'], ['trades', 'Trade chiusi', ''], ['open', 'Posizioni aperte', 'am']];
  var AGENTS = [['scanner', '1. SCANNER', 'cy', 'FLAG ONLY'], ['rug', '2. RUG CHECK', 'ok', 'FAIL-CLOSED'], ['sizer', '3. SIZER', 'am', 'SIZE'], ['executor', '4. EXECUTOR', 'vi', 'LADDER / STOP'], ['logger', '5. LOGGER', 'sk', 'AUDIT TRAIL'], ['equity', '6. EQUITY', 'fu', 'CURVE & PNL']];
  var FILTERS = ['ALL', 'ENTER', 'TP', 'EXIT', 'SKIP', 'FILTERED', 'SYSTEM'];

  function $(id) { return document.getElementById(id); }
  function num(x) { var n = Number(x); return isFinite(n) ? n : 0; }
  function esc(s) { return String(s).split('&').join('&amp;').split('<').join('&lt;').split('>').join('&gt;'); }
  function pad(n) { return n < 10 ? '0' + n : String(n); }
  function money(n) { n = num(n); return (n < 0 ? '-' : '') + '$' + Math.abs(n).toFixed(2); }
  function smoney(n) { n = num(n); return (n >= 0 ? '+' : '-') + '$' + Math.abs(n).toFixed(2); }
  function fee3(n) { return '$' + num(n).toFixed(3); }
  function sgn(n, d) { n = num(n); return (n >= 0 ? '+' : '') + n.toFixed(d); }
  function price(p) {
    p = num(p);
    if (p <= 0) return '$0';
    if (p < 0.00001) return '$' + p.toFixed(8);
    if (p < 0.01) return '$' + p.toFixed(6);
    return '$' + p.toFixed(4);
  }
  function tm(ms) { var d = new Date(ms); return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()); }
  function dt(ms) { var d = new Date(ms); return pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function dur(ms) {
    var s = Math.max(0, Math.floor(num(ms) / 1000));
    var d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
    if (d > 0) return d + 'g ' + h + 'h';
    if (h > 0) return h + 'h ' + m + 'm';
    return m + 'm ' + (s % 60) + 's';
  }
  function ago(ms) { return dur(NOW - ms); }
  function set(id, t) { $(id).textContent = t; }
  function setC(id, t, c) { var e = $(id); e.textContent = t; e.className = c; }

  function buildStatic() {
    var h = '';
    var i;
    for (i = 0; i < KPIS.length; i++) {
      h += '<div class="card"><div class="lbl mono">' + KPIS[i][1] + '</div><div id="k-' + KPIS[i][0] + '" class="val mono ' + KPIS[i][2] + '">--</div><div id="k-' + KPIS[i][0] + '-s" class="sub mono">&nbsp;</div></div>';
    }
    $('kpis').innerHTML = h;
    h = '';
    for (i = 0; i < AGENTS.length; i++) {
      h += '<div class="card"><div class="agh"><span class="agn mono ' + AGENTS[i][2] + '">' + AGENTS[i][1] + '</span><span class="tag mono">' + AGENTS[i][3] + '</span></div><div id="a-' + AGENTS[i][0] + '" class="agt mono">--</div></div>';
    }
    $('agents').innerHTML = h;
  }

  function setStatus(st, note) {
    var map = { ACTIVE: ['ok', 'RUNNING'], PAUSED: ['am', 'PAUSED'], STANDBY: ['vi', 'STANDBY'], OFFLINE: ['dn', 'OFFLINE'], AUTH: ['am', 'TOKEN'] };
    var m = map[st] || ['dim', 'CONNECTING'];
    $('dot').className = 'dot ' + m[0] + (st === 'ACTIVE' ? ' pulse' : '');
    setC('st', m[1], m[0]);
    var b = $('banner');
    if (note) { b.textContent = note; b.className = 'banner show ' + m[0]; } else { b.className = 'banner'; }
  }

  function renderKpis(d) {
    var s = d.stats || {};
    var c = d.config || {};
    set('k-equity', money(d.equity));
    setC('k-equity-s', smoney(d.pnl) + ' (' + sgn(d.pnlPct, 1) + '%)', 'sub mono ' + (d.pnl >= 0 ? 'ok' : 'dn'));
    set('k-cash', money(d.availableCash));
    set('k-cash-s', 'Picco: ' + money(d.peakEquity));
    setC('k-dd', num(d.drawdownPct).toFixed(1) + '%', 'val mono ' + (d.drawdownPct <= -20 ? 'dn' : 'ok'));
    set('k-dd-s', 'Limite: -' + num(c.ddStopPct || 30).toFixed(1) + '%');
    set('k-fees', money(d.feesPaid));
    set('k-fees-s', 'rete ' + money(c.feeNetworkUsd) + ' + swap ' + num(c.feeSwapPct).toFixed(2) + '%');
    set('k-trades', String(s.closed || 0));
    set('k-trades-s', (s.wins || 0) + 'W / ' + (s.losses || 0) + 'L (' + num(s.winRate).toFixed(0) + '%)');
    set('k-open', d.openPositions.length + ' / ' + (c.maxPositions || 2));
    set('k-open-s', 'Size ' + Math.round(num(c.sizePct || 0.3) * 100) + '% eq' + (s.consecutiveLosses >= 2 ? ' (dimezzata)' : ''));
    set('pos-badge', d.openPositions.length + ' / ' + (c.maxPositions || 2));
  }

  function renderAgents(d) {
    var a = d.agents || {};
    for (var i = 0; i < AGENTS.length; i++) set('a-' + AGENTS[i][0], a[AGENTS[i][0]] || '--');
  }

  function posHtml(p) {
    var cl = p.pnlUsd >= 0 ? 'ok' : 'dn';
    return '<div class="pos">' +
      '<div class="prow"><span class="tk mono">' + esc(p.ticker) + '</span><span class="tag mono cy">' + esc(p.dex) + '</span>' +
      '<span class="mono ' + cl + '" style="margin-left:auto;font-weight:700">' + smoney(p.pnlUsd) + ' (' + sgn(p.pnlPct, 1) + '%)</span></div>' +
      '<div class="pg mono"><div>Entry <b>' + price(p.entryPrice) + '</b></div><div>Mark <b>' + price(p.currentPrice) + '</b></div><div>Mult <b class="am">' + num(p.mult).toFixed(2) + 'x</b></div></div>' +
      '<div class="pf mono"><span>Size ' + money(p.sizeUsd) + ' | residuo ' + num(p.remainingPct) + '%</span><span>TP1 2x: ' + (p.tp1 ? 'OK' : '-') + ' | TP2 4x: ' + (p.tp2 ? 'OK' : '-') + '</span><span>Fee ' + fee3(p.feesUsd) + ' | ' + ago(p.openedAt) + '</span></div>' +
      '<div class="mono dim" style="font-size:10px;margin-top:4px;overflow-wrap:anywhere">' + esc(p.mint) + '</div></div>';
  }

  function renderPositions(d) {
    var list = d.openPositions || [];
    if (!list.length) {
      $('positions').innerHTML = '<div class="empty mono">Nessuna posizione aperta. In attesa di 2+ segnali, buy ratio &gt;= 70% e RugCheck PASS.</div>';
      return;
    }
    var h = '';
    for (var i = 0; i < list.length; i++) h += posHtml(list[i]);
    $('positions').innerHTML = h;
  }

  function renderTrades(d) {
    var rows = d.closedTrades || [];
    if (!rows.length) { $('trades').innerHTML = '<div class="empty mono">Nessun trade chiuso</div>'; return; }
    var h = '<table class="mono"><thead><tr><th>Ora</th><th>Token</th><th>Netto</th><th>%</th><th>Fee</th><th>Motivo</th></tr></thead><tbody>';
    for (var i = 0; i < rows.length && i < 30; i++) {
      var t = rows[i];
      var c = t.net >= 0 ? 'ok' : 'dn';
      h += '<tr><td>' + dt(t.at) + '</td><td>' + esc(t.ticker) + '</td><td class="' + c + '">' + smoney(t.net) + '</td><td class="' + c + '">' + sgn(t.pnlPct, 1) + '%</td><td>' + fee3(t.fees) + '</td><td>' + esc(t.reason) + '</td></tr>';
    }
    $('trades').innerHTML = h + '</tbody></table>';
  }

  function renderStats(d) {
    var s = d.stats || {};
    var items = [
      ['Win rate', num(s.winRate).toFixed(0) + '%'],
      ['PnL realizzato', smoney(s.realizedPnl)],
      ['PnL aperto', smoney(d.unrealizedPnl)],
      ['Miglior trade', s.bestTrade ? esc(s.bestTrade.ticker) + ' ' + smoney(s.bestTrade.net) : '-'],
      ['Peggior trade', s.worstTrade ? esc(s.worstTrade.ticker) + ' ' + smoney(s.worstTrade.net) : '-'],
      ['Scansionati / scartati', (s.scanned || 0) + ' / ' + (s.filtered || 0)],
      ['Rug bloccati', String(s.rugBlocks || 0)],
      ['Loss consecutive', String(s.consecutiveLosses || 0)],
      ['Cicli scanner', String(s.cycles || 0)],
      ['Uptime istanza', dur(s.uptimeMs)]
    ];
    var h = '';
    for (var i = 0; i < items.length; i++) h += '<div class="st1 mono"><div class="lbl">' + items[i][0] + '</div><div>' + items[i][1] + '</div></div>';
    $('stats').innerHTML = h;
  }

  function logType(m) {
    var w = String(m).split(' ')[0];
    for (var i = 1; i < FILTERS.length - 1; i++) { if (FILTERS[i] === w) return w; }
    return 'SYSTEM';
  }

  function renderLogs() {
    var c = '';
    var k;
    for (k = 0; k < FILTERS.length; k++) c += '<button type="button" class="chip' + (FILTERS[k] === filter ? ' on' : '') + '" data-f="' + FILTERS[k] + '">' + FILTERS[k] + '</button>';
    $('chips').innerHTML = c;
    var logs = last && last.logs ? last.logs : [];
    var h = '';
    var n = 0;
    for (k = 0; k < logs.length; k++) {
      var ty = logType(logs[k].m);
      if (filter !== 'ALL' && ty !== filter) continue;
      n++;
      h += '<div class="lr mono"><span class="dim">' + tm(logs[k].t) + '</span><span class="bd ' + ty + '">' + ty + '</span>' + esc(logs[k].m) + '</div>';
    }
    $('logs').innerHTML = n ? h : '<div class="empty mono">Nessun log per il filtro ' + filter + '</div>';
  }

  function drawChart(d) {
    var cv = $('chart');
    var box = cv.parentElement;
    var w = Math.max(240, box.clientWidth || 300);
    var h = Math.max(150, box.clientHeight || 200);
    var dpr = window.devicePixelRatio || 1;
    cv.width = Math.floor(w * dpr);
    cv.height = Math.floor(h * dpr);
    var c = cv.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    c.font = '10px ui-monospace, Menlo, monospace';
    var pts = d.equityHistory || [];
    if (pts.length < 2) {
      c.fillStyle = '#64748b';
      c.fillText('Storico equity in costruzione...', 12, 22);
      return;
    }
    var min = num(d.startEquity), max = num(d.startEquity), j;
    for (j = 0; j < pts.length; j++) {
      if (pts[j].equity < min) min = pts[j].equity;
      if (pts[j].equity > max) max = pts[j].equity;
    }
    if (max - min < 0.2) { min -= 0.1; max += 0.1; }
    var L = 46, R = 10, T = 12, B = 22;
    var pw = w - L - R, ph = h - T - B;
    var t0 = pts[0].t, span = Math.max(1, pts[pts.length - 1].t - t0);
    c.strokeStyle = 'rgba(30,41,59,.8)';
    c.fillStyle = '#64748b';
    c.textAlign = 'right';
    c.lineWidth = 1;
    for (j = 0; j <= 4; j++) {
      var gy = T + ph * j / 4;
      c.beginPath(); c.moveTo(L, gy); c.lineTo(w - R, gy); c.stroke();
      c.fillText('$' + (max - (max - min) * j / 4).toFixed(2), L - 6, gy + 3);
    }
    var by = T + (1 - (num(d.startEquity) - min) / (max - min)) * ph;
    c.setLineDash([4, 4]);
    c.strokeStyle = 'rgba(148,163,184,.4)';
    c.beginPath(); c.moveTo(L, by); c.lineTo(w - R, by); c.stroke();
    c.setLineDash([]);
    var up = pts[pts.length - 1].equity >= d.startEquity;
    c.strokeStyle = up ? '#34d399' : '#fb7185';
    c.lineWidth = 2;
    c.beginPath();
    for (j = 0; j < pts.length; j++) {
      var px = L + (pts[j].t - t0) / span * pw;
      var py = T + (1 - (pts[j].equity - min) / (max - min)) * ph;
      if (j === 0) c.moveTo(px, py); else c.lineTo(px, py);
    }
    c.stroke();
    c.lineTo(L + pw, T + ph);
    c.lineTo(L, T + ph);
    c.closePath();
    c.fillStyle = up ? 'rgba(52,211,153,.12)' : 'rgba(251,113,133,.12)';
    c.fill();
    c.fillStyle = '#64748b';
    c.textAlign = 'left';
    c.fillText(dt(t0), L, h - 7);
    c.textAlign = 'right';
    c.fillText(dt(pts[pts.length - 1].t), w - R, h - 7);
  }

  function render(d) {
    NOW = d.serverTime || Date.now();
    set('upd', tm(Date.now()));
    if (d.status === 'STANDBY') {
      setStatus('STANDBY', d.message || 'Istanza in standby');
      return;
    }
    setStatus(d.status, d.status === 'PAUSED' ? 'Ingressi in pausa: ' + (d.pauseReason || 'stop drawdown') + '. Usa Reset sessione per ripartire.' : '');
    set('sub', 'Istanza ' + d.instanceId + ' | storage ' + d.storage + ' | server ' + tm(NOW));
    renderKpis(d);
    renderAgents(d);
    renderPositions(d);
    renderTrades(d);
    renderStats(d);
    renderLogs();
    drawChart(d);
    set('chart-badge', 'Start ' + money(d.startEquity) + ' | Ora ' + money(d.equity));
  }

  function showTok(show) {
    $('tokbox').className = show ? 'card' : 'card hidden';
    if (show) $('in-token').value = token;
  }

  function refresh() {
    if (busy) return;
    busy = true;
    var ctl = new AbortController();
    var to = setTimeout(function () { ctl.abort(); }, 8000);
    var headers = {};
    if (token) headers['Authorization'] = 'Bearer ' + token;
    fetch('/api/state', { headers: headers, cache: 'no-store', signal: ctl.signal }).then(function (res) {
      if (res.status === 401) {
        showTok(true);
        setStatus('AUTH', 'Token richiesto: inserisci DASHBOARD_TOKEN qui sopra.');
        return null;
      }
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }).then(function (d) {
      if (!d) return;
      if (d.status !== 'STANDBY') showTok(false);
      last = d;
      render(d);
    }).catch(function (e) {
      setStatus('OFFLINE', 'Server non raggiungibile: ' + (e && e.name === 'AbortError' ? 'timeout' : (e && e.message ? e.message : 'errore')) + '. Riprovo ogni 5 secondi.');
    }).then(function () {
      clearTimeout(to);
      busy = false;
    });
  }

  function doReset() {
    if (!confirm('Azzerare la sessione? Equity, posizioni e storico ripartono da zero (prima viene inviato un backup su Telegram).')) return;
    var headers = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = 'Bearer ' + token;
    fetch('/api/reset', { method: 'POST', headers: headers, body: JSON.stringify({ confirm: 'RESET' }) }).then(function (res) {
      return res.json().then(function (j) { return { ok: res.ok, j: j }; });
    }).then(function (r) {
      if (r.ok) { refresh(); alert('Sessione azzerata.'); }
      else alert('Reset non riuscito: ' + (r.j && r.j.error ? r.j.error : 'errore'));
    }).catch(function (e) {
      alert('Reset non riuscito: ' + (e && e.message ? e.message : 'errore di rete'));
    });
  }

  function init() {
    buildStatic();
    $('chips').addEventListener('click', function (e) {
      var t = e.target;
      var f = t && t.getAttribute ? t.getAttribute('data-f') : null;
      if (f) { filter = f; renderLogs(); }
    });
    $('btn-set').addEventListener('click', function () { showTok($('tokbox').className.indexOf('hidden') >= 0); });
    $('btn-save').addEventListener('click', function () {
      token = $('in-token').value.trim();
      try { localStorage.setItem(LS_TOKEN, token); } catch (e) { token = token; }
      showTok(false);
      refresh();
    });
    $('btn-reset').addEventListener('click', doReset);
    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      deferredInstall = e;
      $('btn-install').className = 'btn main';
    });
    $('btn-install').addEventListener('click', function () {
      if (!deferredInstall) return;
      deferredInstall.prompt();
      deferredInstall = null;
      $('btn-install').className = 'btn main hidden';
    });
    var ua = String(navigator.userAgent || '').toLowerCase();
    var ios = ua.indexOf('iphone') >= 0 || ua.indexOf('ipad') >= 0 || ua.indexOf('ipod') >= 0;
    var standalone = (navigator.standalone === true) || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
    $('ioshint').className = ios && !standalone ? 'banner vi show' : 'banner';
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(function () { return null; });
    window.addEventListener('resize', function () { if (last && last.equityHistory) drawChart(last); });
    document.addEventListener('visibilitychange', function () { if (!document.hidden) refresh(); });
    refresh();
    setInterval(function () { if (!document.hidden) refresh(); }, 5000);
  }

  init();
})();
</script>
</body>
</html>
