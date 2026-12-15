#!/usr/bin/env node
/**
 * Mimikyu Trading Room CLI — unattended cloud & local daily real-market runner.
 *
 * Commands:
 *   node src/cli.mjs status
 *   node src/cli.mjs auto --session tw|night          (Unattended cloud job: fetch real quotes -> AI analyze/decide -> settle -> export docs/data/ledger.json)
 *   node src/cli.mjs run --session tw|night [--live]
 *   node src/cli.mjs settle --session tw|night [--date YYYY-MM-DD] [--live]
 *   node src/cli.mjs sync-docs                        (Copy data/ledger.json & public/index.html -> docs/ for GitHub Pages)
 *   node src/cli.mjs reset
 */

import fs from 'node:fs';
import path from 'node:path';
import { loadLedger, saveLedger } from './storage.mjs';
import {
  createInitialState,
  computePortfolioSummary,
  runMimikyuTurn,
  settleWithRealQuotes,
  SESSION_META,
  getWeekdayZh,
  isWeekend,
} from './engine.mjs';
import { fetchLiveMarketQuotes } from './marketData.mjs';

const args = process.argv.slice(2);
const cmd = args[0] || 'status';

function getFlag(name, fallback = null) {
  const idx = args.indexOf(`--${name}`);
  if (idx === -1) return fallback;
  return args[idx + 1] ?? true;
}

function todayTaipeiISO() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' });
}

function syncDocsForPages(state) {
  const docsDir = path.resolve(process.cwd(), 'docs');
  const docsDataDir = path.join(docsDir, 'data');
  fs.mkdirSync(docsDataDir, { recursive: true });
  fs.writeFileSync(path.join(docsDataDir, 'ledger.json'), JSON.stringify(state, null, 2), 'utf8');
  const publicHtml = path.resolve(process.cwd(), 'public/index.html');
  if (fs.existsSync(publicHtml)) {
    fs.copyFileSync(publicHtml, path.join(docsDir, 'index.html'));
  }
}

function printSummary(state) {
  const s = computePortfolioSummary(state);
  console.log('\n======================================================');
  console.log(` 謎擬Q股市模擬房 | ${state.currentDate} (${getWeekdayZh(state.currentDate)}) | ${SESSION_META[state.currentSession].name}`);
  console.log('======================================================');
  console.log(` 總資產     : NT$${s.totalEquityTWD.toLocaleString()} (${s.totalReturnPct >= 0 ? '+' : ''}${s.totalReturnPct}%)`);
  console.log(` 可用現金   : NT$${s.cashTWD.toLocaleString()} | 鎖定保證金/持股: NT$${s.lockedMarginTWD.toLocaleString()}`);
  console.log(` 未實現損益 : NT$${s.unrealizedPnlTWD.toLocaleString()} | 已實現損益: NT$${s.realizedPnlTWD.toLocaleString()}`);
  console.log(` 真實成本   : 手續費 NT$${s.totalFeesTWD.toLocaleString()} + 稅金 NT$${s.totalTaxesTWD.toLocaleString()} + 融資息 NT$${s.totalCarryCostTWD.toLocaleString()}`);
  console.log(` 交易統計   : 平倉 ${s.closedCount} 筆 | 勝率 ${s.winRatePct}% | 觀望 ${s.passCount} 次 | MDD -${s.maxDrawdownPct}%`);
  if (s.enrichedPositions.length > 0) {
    console.log('\n 當前持有部位:');
    for (const p of s.enrichedPositions) {
      console.log(
        `  - [${p.session.toUpperCase()}] ${p.symbol} ${p.name} (${p.instrumentType}/${p.side}) x${p.qty} @ ${p.entryPrice} -> ${p.currentPrice} | PnL: NT$${p.unrealizedPnlTWD.toLocaleString()}`
      );
    }
  } else {
    console.log('\n 當前持有部位: 空手（無持股）');
  }
  const latest = state.journal[0];
  if (latest) {
    console.log(`\n 最新日記 [${latest.timestamp}]: ${latest.conclusion}`);
    console.log(` 理由: ${latest.rationale}`);
  }
  console.log('======================================================\n');
}

async function main() {
  if (cmd === 'reset') {
    const fresh = createInitialState(todayTaipeiISO());
    saveLedger(fresh);
    syncDocsForPages(fresh);
    console.log('已重置模擬房為 NT$1,000,000 無持股初始狀態，並同步至 docs/。');
    printSummary(fresh);
    return;
  }

  const state = loadLedger();

  if (cmd === 'status') {
    printSummary(state);
    return;
  }

  if (cmd === 'sync-docs') {
    syncDocsForPages(state);
    console.log('已同步 public/index.html 與 data/ledger.json 至 docs/（GitHub Pages 目錄）。');
    return;
  }

  if (cmd === 'auto') {
    const session = getFlag('session', 'tw');
    if (!SESSION_META[session]) {
      throw new Error(`僅支援 tw 或 night，收到：${session}`);
    }
    const today = getFlag('date', todayTaipeiISO());
    if (isWeekend(today)) {
      console.log(`${today} (${getWeekdayZh(today)}) 為週末休市，略過自動交易與結算。`);
      return;
    }

    console.log(`[雲端自動排程] 開始執行 ${today} ${SESSION_META[session].name}...`);
    const fetched = await fetchLiveMarketQuotes(state.quotes, state.macro);
    state.quotes = fetched.quotes;
    state.macro = fetched.macro;
    state.currentDate = today;
    state.currentSession = session;
    state.lastAutoRunAt = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Taipei' }) + ' 台北時間';
    console.log(`已同步 ${fetched.liveCount} 項真實市場數據 (${state.macro.dataSource})。`);

    // 1. Mimikyu 5-pillar AI analysis & trading decision (OPEN / CLOSE / HOLD_NO_TRADE)
    runMimikyuTurn(state, { session });

    // 2. Real-market session settlement (auto-closes day-trades at TW close, accrues margin interest, snapshots equity curve)
    settleWithRealQuotes(state, { date: today, session });

    saveLedger(state);
    syncDocsForPages(state);
    printSummary(state);
    return;
  }

  if (cmd === 'run' || cmd === 'settle') {
    const session = getFlag('session', state.currentSession);
    if (!SESSION_META[session]) {
      throw new Error(`僅支援 tw（台股下午場）與 night（平日夜盤），收到：${session}`);
    }
    const live = args.includes('--live');
    if (live) {
      const fetched = await fetchLiveMarketQuotes(state.quotes, state.macro);
      state.quotes = fetched.quotes;
      state.macro = fetched.macro;
      console.log(`已更新 ${fetched.liveCount} 項真實報價來源 (${state.macro.dataSource})。`);
    }

    if (cmd === 'run') {
      state.currentSession = session;
      runMimikyuTurn(state, { session });
    } else {
      const date = getFlag('date', todayTaipeiISO());
      settleWithRealQuotes(state, { date, session });
    }

    saveLedger(state);
    syncDocsForPages(state);
    printSummary(state);
    return;
  }

  console.log('Usage: node src/cli.mjs [status | auto --session tw|night | run --session tw|night [--live] | settle --session tw|night [--live] | sync-docs | reset]');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
