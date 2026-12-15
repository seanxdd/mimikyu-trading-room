/**
 * Unified NT$1,000,000 Multi-Market Simulation Engine for Mimikyu Trading Room.
 * - Initial capital: NT$1,000,000, ZERO positions (無持股起步)
 * - Unified cash pool across strictly TWO real sessions (NO crypto, NO fake future dates):
 *     1. 下午場 台股 (tw): 股票、ETF、權證、融資、融券、當沖 (週一～週五)
 *     2. 平日夜盤 (night): 台指期、選擇權、複委託美股 (週一～週五)
 */

import {
  DEFAULT_FEE_CONFIG,
  calculateOrderCosts,
  calculateDailyCarryCost,
  computeLiquidationPrice,
} from './fees.mjs';
import {
  INITIAL_SNAPSHOT_DATE,
  MARKET_UNIVERSE,
  INITIAL_MACRO,
  applyRealQuoteUpdates,
} from './marketData.mjs';
import { buildFivePillarReport, generateMimikyuDecision } from './aiAnalyst.mjs';

export const INITIAL_CAPITAL_TWD = 1_000_000;
export const SESSION_META = {
  tw: { id: 'tw', name: '下午場・台股', short: '台股', hours: '平日 09:00–13:30 結算' },
  night: { id: 'night', name: '平日夜盤・期權美股', short: '夜盤', hours: '平日 15:00–05:00' },
};

export function isWeekend(dateStr) {
  const d = new Date(`${dateStr}T12:00:00Z`);
  const day = d.getUTCDay();
  return day === 0 || day === 6;
}

export function diffDays(fromDateStr, toDateStr) {
  const a = new Date(`${fromDateStr}T12:00:00Z`).getTime();
  const b = new Date(`${toDateStr}T12:00:00Z`).getTime();
  return Math.max(0, Math.round((b - a) / 86400000));
}

export function getWeekdayZh(dateStr) {
  const names = ['日', '一', '二', '三', '四', '五', '六'];
  const d = new Date(`${dateStr}T12:00:00Z`);
  return `週${names[d.getUTCDay()]}`;
}

export function createInitialState(startDate = INITIAL_SNAPSHOT_DATE) {
  return {
    version: 2,
    initialCapitalTWD: INITIAL_CAPITAL_TWD,
    cashTWD: INITIAL_CAPITAL_TWD,
    currentDate: startDate,
    currentSession: 'tw',
    settlementCount: 0,
    feeConfig: { ...DEFAULT_FEE_CONFIG },
    macro: { ...INITIAL_MACRO },
    quotes: JSON.parse(JSON.stringify(MARKET_UNIVERSE)),
    positions: [], // 嚴格無持股起步
    closedTrades: [],
    journal: [
      {
        id: 'init-0',
        timestamp: `${startDate} 09:00`,
        date: startDate,
        session: 'tw',
        action: 'SYSTEM_INIT',
        symbol: 'CASH',
        name: '新台幣統一資金池',
        instrumentType: 'cash',
        side: 'none',
        conclusion: '股市模擬房開張！謎擬Q就定位，初始資金 NT$1,000,000、無持股起步',
        rationale:
          '已完成下午場台股（股票/ETF/權證/融資融券/當沖）與平日夜盤（大小台指/選擇權/複委託美股）共用新台幣資金池設定，依每日真實行情結算（不碰虛擬貨幣、不造假未來走勢）。',
        feeTWD: 0,
        taxTWD: 0,
        realizedPnlTWD: null,
        equityAfterTWD: INITIAL_CAPITAL_TWD,
        report: null,
      },
    ],
    equityCurve: [
      {
        label: `${startDate.slice(5)} 起點`,
        date: startDate,
        session: 'tw',
        equityTWD: INITIAL_CAPITAL_TWD,
        cashTWD: INITIAL_CAPITAL_TWD,
        unrealizedPnlTWD: 0,
        drawdownPct: 0,
      },
    ],
    totals: {
      totalFeesTWD: 0,
      totalTaxesTWD: 0,
      totalCarryCostTWD: 0,
      realizedPnlTWD: 0,
      passCount: 0,
      peakEquityTWD: INITIAL_CAPITAL_TWD,
      maxDrawdownPct: 0,
    },
    lastMood: 'idle',
    lastAnalysis: null,
  };
}

export function computePositionUnrealizedPnlTWD(position, currentPrice, usdTwd) {
  const dir = position.side === 'long' ? 1 : -1;
  const diff = (currentPrice - position.entryPrice) * dir;
  if (position.currency === 'USD') return Math.round(diff * position.qty * usdTwd);
  if (position.currency === 'PTS') return Math.round(diff * (position.pointValueTWD || 50) * position.qty);
  return Math.round(diff * position.qty);
}

export function computePortfolioSummary(state) {
  const usdTwd = state.macro.usdTwd;
  const quoteMap = Object.fromEntries(state.quotes.map((q) => [q.symbol, q]));

  let lockedMarginTWD = 0;
  let unrealizedPnlTWD = 0;
  let grossExposureTWD = 0;

  const enrichedPositions = state.positions.map((pos) => {
    const q = quoteMap[pos.symbol];
    const currentPrice = q ? q.price : pos.entryPrice;
    const pnlTWD = computePositionUnrealizedPnlTWD(pos, currentPrice, usdTwd);
    const estCloseCost = calculateOrderCosts({
      instrumentType: pos.instrumentType,
      action: 'close',
      side: pos.side,
      price: currentPrice,
      qty: pos.qty,
      usdTwd,
      config: state.feeConfig,
    });
    lockedMarginTWD += pos.marginLockedTWD;
    unrealizedPnlTWD += pnlTWD;
    grossExposureTWD += estCloseCost.notionalTWD;

    return {
      ...pos,
      currentPrice,
      unrealizedPnlTWD: pnlTWD,
      netUnrealizedPnlTWD: pnlTWD - estCloseCost.totalCostTWD,
      estCloseCostTWD: estCloseCost.totalCostTWD,
      currentNotionalTWD: estCloseCost.notionalTWD,
      roiPct: pos.marginLockedTWD > 0 ? Number(((pnlTWD / pos.marginLockedTWD) * 100).toFixed(2)) : 0,
    };
  });

  const totalEquityTWD = Math.round(state.cashTWD + lockedMarginTWD + unrealizedPnlTWD);
  const totalPnlTWD = totalEquityTWD - state.initialCapitalTWD;
  const totalReturnPct = Number(((totalPnlTWD / state.initialCapitalTWD) * 100).toFixed(2));

  const closed = state.closedTrades;
  const wins = closed.filter((t) => t.netPnlTWD > 0);
  const losses = closed.filter((t) => t.netPnlTWD <= 0);
  const winRatePct = closed.length > 0 ? Number(((wins.length / closed.length) * 100).toFixed(1)) : 0;
  const grossWin = wins.reduce((s, t) => s + t.netPnlTWD, 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.netPnlTWD, 0));
  const profitFactor =
    grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : grossWin > 0 ? 99.9 : 0;

  const bySession = ['tw', 'night'].map((sess) => {
    const list = closed.filter((t) => t.session === sess);
    const w = list.filter((t) => t.netPnlTWD > 0).length;
    return {
      session: sess,
      name: SESSION_META[sess].name,
      trades: list.length,
      winRatePct: list.length ? Number(((w / list.length) * 100).toFixed(1)) : 0,
      netPnlTWD: list.reduce((s, t) => s + t.netPnlTWD, 0),
      feesAndTaxTWD: list.reduce((s, t) => s + t.totalFeesTWD + t.totalTaxesTWD, 0),
    };
  });

  return {
    totalEquityTWD,
    cashTWD: Math.round(state.cashTWD),
    lockedMarginTWD: Math.round(lockedMarginTWD),
    grossExposureTWD: Math.round(grossExposureTWD),
    unrealizedPnlTWD: Math.round(unrealizedPnlTWD),
    realizedPnlTWD: Math.round(state.totals.realizedPnlTWD),
    totalPnlTWD,
    totalReturnPct,
    totalFeesTWD: state.totals.totalFeesTWD,
    totalTaxesTWD: state.totals.totalTaxesTWD,
    totalCarryCostTWD: state.totals.totalCarryCostTWD,
    totalFrictionTWD: state.totals.totalFeesTWD + state.totals.totalTaxesTWD + state.totals.totalCarryCostTWD,
    winRatePct,
    profitFactor,
    avgWinTWD: wins.length ? Math.round(grossWin / wins.length) : 0,
    avgLossTWD: losses.length ? Math.round(-grossLoss / losses.length) : 0,
    closedCount: closed.length,
    winCount: wins.length,
    lossCount: losses.length,
    passCount: state.totals.passCount,
    maxDrawdownPct: state.totals.maxDrawdownPct,
    enrichedPositions,
    bySession,
  };
}

function recordEquityPoint(state, label) {
  const summary = computePortfolioSummary(state);
  if (summary.totalEquityTWD > state.totals.peakEquityTWD) {
    state.totals.peakEquityTWD = summary.totalEquityTWD;
  }
  const dd =
    state.totals.peakEquityTWD > 0
      ? Number(
          (((summary.totalEquityTWD - state.totals.peakEquityTWD) / state.totals.peakEquityTWD) * 100).toFixed(2)
        )
      : 0;
  if (Math.abs(dd) > state.totals.maxDrawdownPct) {
    state.totals.maxDrawdownPct = Number(Math.abs(dd).toFixed(2));
  }

  state.equityCurve.push({
    label,
    date: state.currentDate,
    session: state.currentSession,
    equityTWD: summary.totalEquityTWD,
    cashTWD: summary.cashTWD,
    unrealizedPnlTWD: summary.unrealizedPnlTWD,
    drawdownPct: dd,
  });
  return summary;
}

export function openPosition(state, order, { report = null, conclusion = '', rationale = '' } = {}) {
  const quote = state.quotes.find((q) => q.symbol === order.symbol);
  if (!quote) throw new Error(`Unknown symbol: ${order.symbol}`);

  const usdTwd = state.macro.usdTwd;
  const costs = calculateOrderCosts({
    instrumentType: order.instrumentType,
    action: 'open',
    side: order.side,
    price: quote.price,
    qty: order.qty,
    usdTwd,
    config: state.feeConfig,
  });

  const cashOutflow = costs.marginRequiredTWD + costs.totalCostTWD;
  if (cashOutflow > state.cashTWD) {
    throw new Error(
      `可用資金不足：需 NT$${cashOutflow.toLocaleString()}，目前可用 NT$${Math.round(state.cashTWD).toLocaleString()}`
    );
  }

  state.cashTWD -= cashOutflow;
  state.totals.totalFeesTWD += costs.feeTWD + costs.borrowFeeTWD;
  state.totals.totalTaxesTWD += costs.taxTWD;

  const pos = {
    id: `pos-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
    symbol: quote.symbol,
    name: quote.name,
    session: quote.session,
    instrumentType: order.instrumentType,
    side: order.side,
    qty: order.qty,
    leverage: order.instrumentType === 'tw_margin' ? 2.5 : 1,
    currency: quote.currency,
    pointValueTWD: costs.pointValueTWD,
    entryPrice: quote.price,
    entryUsdTwd: usdTwd,
    notionalTWD: costs.notionalTWD,
    marginLockedTWD: costs.marginRequiredTWD,
    openFeeTWD: costs.feeTWD + costs.borrowFeeTWD,
    openTaxTWD: costs.taxTWD,
    carryCostTWD: 0,
    openedDate: state.currentDate,
    openedSession: state.currentSession,
    liquidationPrice: null,
  };
  pos.liquidationPrice = computeLiquidationPrice(pos);
  state.positions.push(pos);

  const summary = computePortfolioSummary(state);
  const entry = {
    id: `jr-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
    timestamp: `${state.currentDate} ${SESSION_META[quote.session].short}`,
    date: state.currentDate,
    session: quote.session,
    action: 'OPEN',
    symbol: pos.symbol,
    name: pos.name,
    instrumentType: pos.instrumentType,
    side: pos.side,
    qty: pos.qty,
    price: quote.price,
    currency: quote.currency,
    feeTWD: costs.feeTWD + costs.borrowFeeTWD,
    taxTWD: costs.taxTWD,
    costBreakdown: costs.breakdown,
    realizedPnlTWD: null,
    equityAfterTWD: summary.totalEquityTWD,
    conclusion: conclusion || `建倉 ${pos.symbol} ${pos.name} (${pos.side})`,
    rationale: rationale || '依五維 AI 分析執行建倉。',
    report,
  };
  state.journal.unshift(entry);
  state.lastMood = summary.totalPnlTWD > 0 ? 'profit' : summary.totalPnlTWD < 0 ? 'loss' : 'idle';
  return { position: pos, journalEntry: entry, summary };
}

export function closePosition(state, positionId, { report = null, conclusion = '', rationale = '', forced = false } = {}) {
  const idx = state.positions.findIndex((p) => p.id === positionId);
  if (idx === -1) throw new Error(`Position not found: ${positionId}`);
  const pos = state.positions[idx];
  const quote = state.quotes.find((q) => q.symbol === pos.symbol);
  const exitPrice = quote ? quote.price : pos.entryPrice;
  const usdTwd = state.macro.usdTwd;

  const closeCosts = calculateOrderCosts({
    instrumentType: pos.instrumentType,
    action: 'close',
    side: pos.side,
    price: exitPrice,
    qty: pos.qty,
    usdTwd,
    config: state.feeConfig,
  });

  const grossPnlTWD = computePositionUnrealizedPnlTWD(pos, exitPrice, usdTwd);
  state.cashTWD = Math.max(0, state.cashTWD + pos.marginLockedTWD + grossPnlTWD - closeCosts.totalCostTWD);
  state.totals.totalFeesTWD += closeCosts.feeTWD + closeCosts.borrowFeeTWD;
  state.totals.totalTaxesTWD += closeCosts.taxTWD;

  const totalFeesTWD = pos.openFeeTWD + closeCosts.feeTWD + closeCosts.borrowFeeTWD;
  const totalTaxesTWD = pos.openTaxTWD + closeCosts.taxTWD;
  const netPnlTWD = grossPnlTWD - totalFeesTWD - totalTaxesTWD - pos.carryCostTWD;
  state.totals.realizedPnlTWD += netPnlTWD;
  state.positions.splice(idx, 1);

  const closedRecord = {
    id: `tr-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
    symbol: pos.symbol,
    name: pos.name,
    session: pos.session,
    instrumentType: pos.instrumentType,
    side: pos.side,
    qty: pos.qty,
    entryPrice: pos.entryPrice,
    exitPrice,
    openedDate: pos.openedDate,
    closedDate: state.currentDate,
    grossPnlTWD,
    totalFeesTWD,
    totalTaxesTWD,
    carryCostTWD: pos.carryCostTWD,
    netPnlTWD,
    forced,
  };
  state.closedTrades.unshift(closedRecord);

  const summary = computePortfolioSummary(state);
  const entry = {
    id: `jr-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
    timestamp: `${state.currentDate} ${SESSION_META[pos.session].short}`,
    date: state.currentDate,
    session: pos.session,
    action: forced ? 'FORCED_CLOSE' : 'CLOSE',
    symbol: pos.symbol,
    name: pos.name,
    instrumentType: pos.instrumentType,
    side: pos.side,
    qty: pos.qty,
    price: exitPrice,
    currency: pos.currency,
    feeTWD: closeCosts.feeTWD,
    taxTWD: closeCosts.taxTWD,
    costBreakdown: closeCosts.breakdown,
    realizedPnlTWD: netPnlTWD,
    equityAfterTWD: summary.totalEquityTWD,
    conclusion:
      conclusion ||
      `${forced ? '強制結算' : '平倉結算'} ${pos.symbol} ${pos.name}（淨損益 ${
        netPnlTWD >= 0 ? '+' : ''
      }NT$${netPnlTWD.toLocaleString()}）`,
    rationale: rationale || '執行部位平倉結算並扣減真實手續費與交易稅。',
    report,
  };
  state.journal.unshift(entry);
  state.lastMood = netPnlTWD > 0 ? 'profit' : 'loss';
  return { closedRecord, journalEntry: entry, summary };
}

export function runMimikyuTurn(state, { session = state.currentSession, targetSymbol = null, rng = Math.random } = {}) {
  if (!SESSION_META[session]) {
    throw new Error(`Unsupported session: ${session}. Only 'tw' and 'night' are enabled.`);
  }

  if (isWeekend(state.currentDate)) {
    const summary = computePortfolioSummary(state);
    const entry = {
      id: `jr-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
      timestamp: `${state.currentDate} 休市`,
      date: state.currentDate,
      session,
      action: 'HOLD_NO_TRADE',
      symbol: 'MARKET_CLOSED',
      name: '週末休市',
      instrumentType: 'closed',
      side: 'none',
      feeTWD: 0,
      taxTWD: 0,
      realizedPnlTWD: null,
      equityAfterTWD: summary.totalEquityTWD,
      conclusion: `${state.currentDate} (${getWeekdayZh(state.currentDate)}) 台股與平日夜盤休市，謎擬Q休假不交易`,
      rationale: '週末休市期間不產生虛構行情，待次一營業日依真實行情重新評估。',
      report: buildFivePillarReport(state.quotes, state.macro, 'tw'),
    };
    state.journal.unshift(entry);
    state.lastAnalysis = entry.report;
    state.lastMood = 'hold';
    return { decision: { action: 'HOLD_NO_TRADE' }, journalEntry: entry, summary };
  }

  const decision = generateMimikyuDecision(state, session, { targetSymbol, rng });
  state.lastAnalysis = decision.report;

  if (decision.action === 'CLOSE') {
    return {
      decision,
      ...closePosition(state, decision.positionId, {
        report: decision.report,
        conclusion: decision.conclusion,
        rationale: decision.rationale,
      }),
    };
  }

  if (decision.action === 'OPEN') {
    try {
      return {
        decision,
        ...openPosition(
          state,
          {
            symbol: decision.symbol,
            instrumentType: decision.instrumentType,
            side: decision.side,
            qty: decision.qty,
          },
          {
            report: decision.report,
            conclusion: decision.conclusion,
            rationale: decision.rationale,
          }
        ),
      };
    } catch (err) {
      decision.action = 'HOLD_NO_TRADE';
      decision.conclusion = '資金緩衝考量：改為觀望不交易';
      decision.rationale = `${err.message} — 謎擬Q嚴守風險紀律不勉強下單。`;
    }
  }

  state.totals.passCount += 1;
  const summary = computePortfolioSummary(state);
  const entry = {
    id: `jr-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
    timestamp: `${state.currentDate} ${SESSION_META[session].short}`,
    date: state.currentDate,
    session,
    action: 'HOLD_NO_TRADE',
    symbol: decision.symbol,
    name: decision.name,
    instrumentType: decision.instrumentType,
    side: 'none',
    feeTWD: 0,
    taxTWD: 0,
    realizedPnlTWD: null,
    equityAfterTWD: summary.totalEquityTWD,
    conclusion: decision.conclusion,
    rationale: decision.rationale,
    report: decision.report,
  };
  state.journal.unshift(entry);
  state.lastMood = 'hold';
  return { decision, journalEntry: entry, summary };
}

/**
 * Settle the current or real calendar date against REAL market quotes (never invents future prices).
 */
export function settleWithRealQuotes(
  state,
  { date = state.currentDate, session = state.currentSession, quoteUpdates = {}, macroUpdates = {} } = {}
) {
  if (!SESSION_META[session]) {
    throw new Error(`Unsupported session: ${session}`);
  }

  const elapsedDays = diffDays(state.currentDate, date);
  const applied = applyRealQuoteUpdates(state.quotes, state.macro, quoteUpdates, macroUpdates);
  state.quotes = applied.quotes;
  state.macro = applied.macro;
  state.currentDate = date;
  state.currentSession = session;
  state.settlementCount += 1;

  // 1. Accrue real financing interest only if calendar days actually elapsed
  if (elapsedDays > 0) {
    for (const pos of state.positions) {
      const carry = calculateDailyCarryCost(pos, elapsedDays, state.feeConfig);
      if (carry > 0) {
        pos.carryCostTWD += carry;
        state.cashTWD = Math.max(0, state.cashTWD - carry);
        state.totals.totalCarryCostTWD += carry;
      }
    }
  }

  // 2. Auto-close TW day-trades when settling TW afternoon session
  if (session === 'tw') {
    for (const dt of [...state.positions.filter((p) => p.instrumentType === 'tw_daytrade')]) {
      closePosition(state, dt.id, {
        forced: true,
        conclusion: `當沖收盤強制結算：${dt.symbol} ${dt.name}`,
        rationale: '台股當沖依規於 13:30 下午場收盤結算，適用當沖證交稅減半 0.15%。',
      });
    }
  }

  // 3. Margin call checks (維持率 130%)
  const quoteMap = Object.fromEntries(state.quotes.map((q) => [q.symbol, q]));
  for (const pos of [...state.positions]) {
    if (!pos.liquidationPrice) continue;
    const p = quoteMap[pos.symbol]?.price;
    if (p && ((pos.side === 'long' && p <= pos.liquidationPrice) || (pos.side === 'short' && p >= pos.liquidationPrice))) {
      closePosition(state, pos.id, {
        forced: true,
        conclusion: `觸發追繳維持率線：${pos.symbol} ${pos.name}`,
        rationale: `真實收盤價 ${p} 觸及追繳線 ${pos.liquidationPrice}，依融資融券制度強制平倉。`,
      });
    }
  }

  const summary = recordEquityPoint(state, `${state.currentDate.slice(5)} ${SESSION_META[session].short}結算`);
  state.lastMood = summary.totalPnlTWD > 0 ? 'profit' : summary.totalPnlTWD < 0 ? 'loss' : 'idle';
  return { summary };
}
