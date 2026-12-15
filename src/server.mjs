import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLedger, saveLedger } from './storage.mjs';
import {
  createInitialState,
  computePortfolioSummary,
  openPosition,
  closePosition,
  runMimikyuTurn,
  settleWithRealQuotes,
} from './engine.mjs';
import { fetchLiveMarketQuotes } from './marketData.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_HTML = path.resolve(__dirname, '../public/index.html');
const PORT = Number(process.env.PORT || 3456);

function sendJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => (data += chunk));
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);

  try {
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      const html = fs.readFileSync(PUBLIC_HTML, 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/state') {
      const state = loadLedger();
      return sendJson(res, 200, { state, summary: computePortfolioSummary(state) });
    }

    if (req.method === 'POST' && url.pathname === '/api/refresh-quotes') {
      const state = loadLedger();
      const fetched = await fetchLiveMarketQuotes(state.quotes, state.macro);
      state.quotes = fetched.quotes;
      state.macro = fetched.macro;
      saveLedger(state);
      return sendJson(res, 200, { liveCount: fetched.liveCount, state, summary: computePortfolioSummary(state) });
    }

    if (req.method === 'POST' && url.pathname === '/api/run-ai') {
      const body = await readBody(req);
      const state = loadLedger();
      const result = runMimikyuTurn(state, {
        session: body.session || state.currentSession,
        targetSymbol: body.symbol || null,
      });
      saveLedger(state);
      return sendJson(res, 200, { ...result, state });
    }

    if (req.method === 'POST' && url.pathname === '/api/settle') {
      const body = await readBody(req);
      const state = loadLedger();
      const result = settleWithRealQuotes(state, {
        date: body.date || state.currentDate,
        session: body.session || state.currentSession,
        quoteUpdates: body.quoteUpdates || {},
        macroUpdates: body.macroUpdates || {},
      });
      saveLedger(state);
      return sendJson(res, 200, { ...result, state });
    }

    if (req.method === 'POST' && url.pathname === '/api/trade') {
      const body = await readBody(req);
      const state = loadLedger();
      const result = openPosition(state, body.order, body.meta || {});
      saveLedger(state);
      return sendJson(res, 200, { ...result, state });
    }

    if (req.method === 'POST' && url.pathname === '/api/close') {
      const body = await readBody(req);
      const state = loadLedger();
      const result = closePosition(state, body.positionId, body.meta || {});
      saveLedger(state);
      return sendJson(res, 200, { ...result, state });
    }

    if (req.method === 'POST' && url.pathname === '/api/reset') {
      const fresh = createInitialState();
      saveLedger(fresh);
      return sendJson(res, 200, { state: fresh, summary: computePortfolioSummary(fresh) });
    }

    sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    sendJson(res, 400, { error: err.message });
  }
});

server.listen(PORT, () => {
  console.log(`Mimikyu Trading Room server running on http://localhost:${PORT}`);
});
