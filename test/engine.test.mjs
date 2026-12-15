import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateOrderCosts, calculateDailyCarryCost } from '../src/fees.mjs';
import {
  INITIAL_CAPITAL_TWD,
  createInitialState,
  computePortfolioSummary,
  openPosition,
  closePosition,
  runMimikyuTurn,
  settleWithRealQuotes,
} from '../src/engine.mjs';

test('Initial state starts with NT$1,000,000, ZERO holdings, and NO crypto instruments', () => {
  const state = createInitialState('2026-12-15');
  assert.equal(state.cashTWD, INITIAL_CAPITAL_TWD);
  assert.equal(state.positions.length, 0);
  assert.equal(state.quotes.some((q) => q.session === 'crypto'), false);
  const summary = computePortfolioSummary(state);
  assert.equal(summary.totalEquityTWD, 1_000_000);
  assert.equal(summary.totalPnlTWD, 0);
});

test('Taiwan stock, day-trade, ETF, warrant, margin, short fees and taxes match real rules', () => {
  const sellStock = calculateOrderCosts({
    instrumentType: 'tw_stock', action: 'close', side: 'long', price: 200, qty: 1000,
  });
  assert.equal(sellStock.feeTWD, Math.floor(200_000 * 0.001425 * 0.28));
  assert.equal(sellStock.taxTWD, 600);

  const sellDayTrade = calculateOrderCosts({
    instrumentType: 'tw_daytrade', action: 'close', side: 'long', price: 200, qty: 1000,
  });
  assert.equal(sellDayTrade.taxTWD, 300);

  const sellEtf = calculateOrderCosts({
    instrumentType: 'tw_etf', action: 'close', side: 'long', price: 100, qty: 1000,
  });
  assert.equal(sellEtf.taxTWD, 100);

  const marginBuy = calculateOrderCosts({
    instrumentType: 'tw_margin', action: 'open', side: 'long', price: 200, qty: 1000,
  });
  assert.equal(marginBuy.marginRequiredTWD, 80_000);

  const shortOpen = calculateOrderCosts({
    instrumentType: 'tw_short', action: 'open', side: 'short', price: 200, qty: 1000,
  });
  assert.equal(shortOpen.marginRequiredTWD, 180_000);
  assert.equal(shortOpen.borrowFeeTWD, 160);
  assert.equal(shortOpen.taxTWD, 600);
});

test('Night Futures (TXF/MXF), Options (TXO), and US Sub-brokerage fees work and crypto is rejected', () => {
  const mxf = calculateOrderCosts({
    instrumentType: 'tw_mxf', action: 'open', side: 'long', price: 36000, qty: 1,
  });
  assert.equal(mxf.feeTWD, 25);
  assert.equal(mxf.taxTWD, 36);
  assert.equal(mxf.marginRequiredTWD, 80_500);

  const txo = calculateOrderCosts({
    instrumentType: 'tw_txo', action: 'open', side: 'long', price: 200, qty: 2,
  });
  assert.equal(txo.taxTWD, 20);
  assert.equal(txo.feeTWD, 40);

  const us = calculateOrderCosts({
    instrumentType: 'us_stock', action: 'open', side: 'long', price: 100, qty: 10, usdTwd: 33.0,
  });
  assert.equal(us.notionalTWD, 33_000);
  assert.equal(us.feeTWD, Math.round(15 * 33));

  assert.throws(() => calculateOrderCosts({
    instrumentType: 'crypto_perp', action: 'open', side: 'long', price: 50000, qty: 0.1,
  }));
});

test('Unified NT$1,000,000 cash pool accounting identity holds across TW + Night trades', () => {
  const state = createInitialState('2026-12-15');
  const tw = openPosition(state, { symbol: '0050', instrumentType: 'tw_etf', side: 'long', qty: 1000 });
  const night = openPosition(state, { symbol: 'MXF', instrumentType: 'tw_mxf', side: 'short', qty: 1 });
  const us = openPosition(state, { symbol: 'NVDA', instrumentType: 'us_stock', side: 'long', qty: 10 });

  assert.equal(state.positions.length, 3);
  const s1 = computePortfolioSummary(state);
  assert.equal(s1.totalEquityTWD, 1_000_000 - s1.totalFeesTWD - s1.totalTaxesTWD);

  closePosition(state, tw.position.id);
  closePosition(state, night.position.id);
  closePosition(state, us.position.id);

  const s2 = computePortfolioSummary(state);
  assert.equal(s2.lockedMarginTWD, 0);
  assert.equal(s2.totalEquityTWD, s2.cashTWD);
  assert.equal(s2.totalEquityTWD, 1_000_000 + s2.realizedPnlTWD);
});

test('Real-quote settlement auto-closes day-trades, accrues margin interest on real days elapsed, and records equity curve', () => {
  const state = createInitialState('2026-12-15');
  openPosition(state, { symbol: '2317', instrumentType: 'tw_daytrade', side: 'long', qty: 1000 });
  openPosition(state, { symbol: '2330', instrumentType: 'tw_margin', side: 'long', qty: 100 });
  assert.equal(state.positions.length, 2);

  // Settle on next real business day with updated real closing prices
  const { summary } = settleWithRealQuotes(state, {
    date: '2026-12-16',
    session: 'tw',
    quoteUpdates: { '2317': 215, '2330': 2100 },
  });

  // Day-trade auto-closed; margin position remains open with 1-day interest accrued
  assert.equal(state.positions.length, 1);
  assert.equal(state.positions[0].symbol, '2330');
  assert.ok(state.totals.totalCarryCostTWD > 0);
  assert.equal(state.closedTrades.length, 1);
  assert.ok(summary.totalEquityTWD > 1_000_000);
  assert.equal(state.equityCurve.length, 2);
});

test('Mimikyu AI attaches 5-pillar analysis (no crypto pillar) and handles weekend market closed', () => {
  const state = createInitialState('2026-12-19'); // Saturday
  const res = runMimikyuTurn(state, { session: 'tw' });
  assert.equal(res.decision.action, 'HOLD_NO_TRADE');
  assert.ok(res.journalEntry.report?.pillars?.marketTrend);
  assert.ok(res.journalEntry.report?.pillars?.institutional);
  assert.ok(res.journalEntry.report?.pillars?.technical);
  assert.ok(res.journalEntry.report?.pillars?.globalMacro);
  assert.ok(res.journalEntry.report?.pillars?.marketSentiment);
  assert.equal(res.journalEntry.report?.pillars?.cryptoSentiment, undefined);
});
