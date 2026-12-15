/**
 * Mimikyu (謎擬Q) 5-Pillar AI Pre-Trade Analyst — strictly for TW Stocks & Night Futures/Options/US Stocks.
 * Analyzes:
 *  1. 大盤趨勢 (Market Trend)
 *  2. 法人動向 (Institutional Flows)
 *  3. 技術指標 (Technical Indicators)
 *  4. 國際情勢 (Global Macro / US Rates & FX)
 *  5. 市場情緒與波動 (TW Fear & Greed, Put/Call Ratio, Futures Basis)
 */

export function buildFivePillarReport(quotes, macro, session, targetSymbol = null) {
  const sessionQuotes = quotes.filter((q) => q.session === session);
  const candidate =
    (targetSymbol && quotes.find((q) => q.symbol === targetSymbol)) ||
    pickTopOpportunity(sessionQuotes);

  // 1. 大盤趨勢
  const trendScore = Math.max(
    -100,
    Math.min(100, Math.round(macro.taiexChangePct * 18 + (macro.taiex > 36500 ? 14 : -12)))
  );
  const trendText =
    trendScore >= 20
      ? `加權指數站穩 ${macro.taiex.toLocaleString()} 點（${macro.taiexChangePct >= 0 ? '+' : ''}${macro.taiexChangePct}%），多頭動能延續。`
      : trendScore <= -20
      ? `加權指數承壓於 ${macro.taiex.toLocaleString()} 點（${macro.taiexChangePct}%），處於修正整理格局，嚴控部位與停損。`
      : `加權指數於 ${macro.taiex.toLocaleString()} 點（${macro.taiexChangePct >= 0 ? '+' : ''}${macro.taiexChangePct}%）區間震盪整理。`;

  // 2. 法人動向
  const instSum = macro.foreignNetBillion + macro.trustNetBillion + macro.dealerNetBillion;
  const instScore = Math.max(-100, Math.min(100, Math.round(instSum * 1.4 + macro.txfForeignOI / 1200)));
  const instText = `三大法人合計 ${instSum >= 0 ? '+' : ''}${instSum.toFixed(1)} 億（外資 ${
    macro.foreignNetBillion >= 0 ? '+' : ''
  }${macro.foreignNetBillion}億、投信 ${macro.trustNetBillion >= 0 ? '+' : ''}${
    macro.trustNetBillion
  }億），外資台指期未平倉淨口數 ${macro.txfForeignOI.toLocaleString()} 口。`;

  // 3. 技術指標
  const maGapPct = ((candidate.price - candidate.ma20) / candidate.ma20) * 100;
  const rsiSignal = candidate.rsi < 35 ? 36 : candidate.rsi > 70 ? -36 : (50 - candidate.rsi) * 0.6;
  const momentumSignal = ((candidate.price - candidate.prevClose) / candidate.prevClose) * 450;
  const techScore = Math.max(
    -100,
    Math.min(100, Math.round(rsiSignal + momentumSignal * 0.45 + (maGapPct > 0 ? 12 : -10)))
  );
  const techText = `${candidate.symbol} ${candidate.name} RSI(14)=${candidate.rsi}，現價距 20日均線 ${
    maGapPct >= 0 ? '+' : ''
  }${maGapPct.toFixed(1)}%（${
    candidate.rsi < 35 ? '進入超賣反彈觀察區' : candidate.rsi > 68 ? '短線過熱乖離' : '中性整理區間'
  }）。`;

  // 4. 國際情勢
  const macroScore = Math.max(
    -100,
    Math.min(
      100,
      Math.round((20 - macro.vix) * 3.5 + (4.3 - macro.us10yYield) * 35 + (32.8 - macro.usdTwd) * 20)
    )
  );
  const macroText = `美元/台幣 ${macro.usdTwd}、美債10Y殖利率 ${macro.us10yYield}%、VIX 恐慌指數 ${
    macro.vix
  }（${macro.vix > 22 ? '避險波動偏高' : '風險偏好平穩'}）。`;

  // 5. 市場情緒與期權籌碼（取代虛擬貨幣指標）
  const mxf = quotes.find((q) => q.symbol === 'MXF');
  const basis = mxf ? Math.round(mxf.price - macro.taiex) : 0;
  const pcr = macro.putCallRatio ?? 95;
  const sentRaw =
    (pcr - 100) * 1.1 +
    (macro.twFearGreed <= 15 ? 20 : macro.twFearGreed >= 80 ? -24 : (50 - macro.twFearGreed) * 0.25) +
    basis * 0.15;
  const sentimentScore = Math.max(-100, Math.min(100, Math.round(sentRaw)));
  const sentimentText = `台灣恐懼貪婪指數 ${macro.twFearGreed}（${
    macro.twFearGreed <= 20 ? '極度恐懼' : macro.twFearGreed >= 75 ? '貪婪' : '中性'
  }）、台指選擇權 P/C Ratio ${pcr}%、期現貨價差 ${basis >= 0 ? '+' : ''}${basis} 點。`;

  const weights =
    session === 'tw'
      ? { trend: 0.24, inst: 0.28, tech: 0.25, macro: 0.13, sent: 0.10 }
      : { trend: 0.18, inst: 0.16, tech: 0.26, macro: 0.28, sent: 0.12 };

  const compositeScore = Math.round(
    trendScore * weights.trend +
      instScore * weights.inst +
      techScore * weights.tech +
      macroScore * weights.macro +
      sentimentScore * weights.sent
  );

  return {
    candidate,
    compositeScore,
    pillars: {
      marketTrend: { label: '大盤趨勢', score: trendScore, summary: trendText },
      institutional: { label: '法人動向', score: instScore, summary: instText },
      technical: { label: '技術指標', score: techScore, summary: techText },
      globalMacro: { label: '國際情勢', score: macroScore, summary: macroText },
      marketSentiment: { label: '情緒與期權籌碼', score: sentimentScore, summary: sentimentText },
    },
  };
}

function pickTopOpportunity(sessionQuotes) {
  let best = sessionQuotes[0];
  let bestAbs = -1;
  for (const q of sessionQuotes) {
    const chg = Math.abs((q.price - q.prevClose) / q.prevClose);
    const rsiExtremity = Math.abs(50 - q.rsi) / 50;
    const score = chg * 18 + rsiExtremity * 1.4 + (Math.abs(q.institutionalNetM) / 10000) * 0.4;
    if (score > bestAbs) {
      bestAbs = score;
      best = q;
    }
  }
  return best || sessionQuotes[0];
}

export function generateMimikyuDecision(state, session, { targetSymbol = null, rng = Math.random } = {}) {
  const { quotes, macro, positions, cashTWD } = state;

  // 1. Check stop-loss / take-profit on open positions in this session
  const sessionPositions = positions.filter((p) => p.session === session);
  for (const pos of sessionPositions) {
    const q = quotes.find((x) => x.symbol === pos.symbol);
    if (!q) continue;
    const dir = pos.side === 'long' ? 1 : -1;
    const priceReturn = ((q.price - pos.entryPrice) / pos.entryPrice) * dir * (pos.leverage || 1);
    const report = buildFivePillarReport(quotes, macro, session, pos.symbol);

    if (priceReturn >= 0.075 || priceReturn <= -0.048 || pos.instrumentType === 'tw_daytrade') {
      const reasonTag =
        pos.instrumentType === 'tw_daytrade'
          ? '當沖部位依紀律收盤前了結'
          : priceReturn >= 0.075
          ? `觸及停利目標（部位報酬 +${(priceReturn * 100).toFixed(1)}%）`
          : `觸及風控停損線（部位虧損 ${(priceReturn * 100).toFixed(1)}%）`;

      return {
        action: 'CLOSE',
        positionId: pos.id,
        symbol: pos.symbol,
        name: pos.name,
        session,
        instrumentType: pos.instrumentType,
        side: pos.side,
        report,
        conclusion: `執行平倉結算：${pos.symbol} ${pos.name}（${reasonTag}）`,
        rationale: `謎擬Q檢視五維訊號（綜合評分 ${report.compositeScore}）並結合部位風控：${reasonTag}，決定先行獲利了結／斷尾控制最大回撤，釋放保證金回新台幣資金池。`,
      };
    }
  }

  // 2. Build 5-pillar report
  const report = buildFivePillarReport(quotes, macro, session, targetSymbol);
  const { candidate, compositeScore } = report;
  const conviction = compositeScore + Math.round((rng() - 0.5) * 18);

  if (Math.abs(conviction) < 14 || positions.length >= 5 || cashTWD < 65000) {
    const holdReason =
      positions.length >= 5
        ? `目前帳上已有 ${positions.length} 檔活躍部位，風險曝險已達上限，維持紀律不追單。`
        : cashTWD < 65000
        ? `可用現金餘額 NT$${cashTWD.toLocaleString()} 偏低，保留現金緩衝防範追繳。`
        : `五維綜合訊號評分僅 ${compositeScore}（多空訊號分歧），扣除真實手續費與證交稅後期望值不足，決定空手觀望不交易！`;

    return {
      action: 'HOLD_NO_TRADE',
      symbol: candidate.symbol,
      name: candidate.name,
      session,
      instrumentType: candidate.defaultType,
      side: 'none',
      report,
      conclusion: '本場次決定「觀望不交易」— 保留現金等待高勝率訊號',
      rationale: holdReason,
    };
  }

  const isBullish = conviction > 0;
  let symbol = candidate.symbol;
  let name = candidate.name;
  let instrumentType = candidate.defaultType;
  let side = isBullish ? 'long' : 'short';
  let leverage = 1;

  if (session === 'tw') {
    if (isBullish) {
      if (candidate.allowedTypes.includes('tw_margin') && conviction >= 34 && rng() > 0.55) {
        instrumentType = 'tw_margin';
        leverage = 2.5;
      } else if (candidate.allowedTypes.includes('tw_daytrade') && Math.abs(candidate.rsi - 50) > 15 && rng() > 0.65) {
        instrumentType = 'tw_daytrade';
      } else {
        instrumentType = candidate.defaultType;
      }
      side = 'long';
    } else {
      if (candidate.allowedTypes.includes('tw_short')) {
        instrumentType = 'tw_short';
        side = 'short';
      } else {
        const putWarrant = quotes.find((q) => q.symbol === '04233P');
        if (putWarrant) {
          symbol = putWarrant.symbol;
          name = putWarrant.name;
          instrumentType = 'tw_warrant';
          side = 'long';
        }
      }
    }
  } else {
    // Night session: TXF / MXF / TXO / US Sub-brokerage
    if (instrumentType === 'us_stock') {
      if (!isBullish) {
        const mxf = quotes.find((q) => q.symbol === 'MXF');
        if (mxf && cashTWD > 110000) {
          symbol = 'MXF';
          name = mxf.name;
          instrumentType = 'tw_mxf';
          side = 'short';
        } else {
          return {
            action: 'HOLD_NO_TRADE',
            symbol: candidate.symbol,
            name: candidate.name,
            session: 'night',
            instrumentType: 'us_stock',
            side: 'none',
            report,
            conclusion: '美股夜盤偏空且期貨保證金緩衝不足，本場次觀望',
            rationale: `複委託美股不宜逆勢接刀（評分 ${compositeScore}），靜待 VIX 回落與止跌訊號。`,
          };
        }
      } else {
        side = 'long';
      }
    } else if (instrumentType === 'tw_txo') {
      side = 'long';
    } else if (instrumentType === 'tw_txf' && cashTWD < 420000) {
      symbol = 'MXF';
      name = '小台指期貨夜盤';
      instrumentType = 'tw_mxf';
    }
  }

  const chosenQ = quotes.find((q) => q.symbol === symbol) || candidate;
  const targetBudgetTWD = Math.min(cashTWD * 0.25, 220000);
  let qty = chosenQ.lotSize || 1;
  if (instrumentType === 'tw_txf' || instrumentType === 'tw_mxf') {
    qty = 1;
  } else if (instrumentType === 'tw_txo') {
    qty = Math.max(1, Math.min(4, Math.floor(targetBudgetTWD / (chosenQ.price * 50))));
  } else if (instrumentType === 'us_stock') {
    qty = Math.max(1, Math.floor(targetBudgetTWD / (chosenQ.price * macro.usdTwd)));
  } else {
    const unitMarginTWD =
      instrumentType === 'tw_margin'
        ? chosenQ.price * 0.4
        : instrumentType === 'tw_short'
        ? chosenQ.price * 0.9
        : chosenQ.price;
    const step = chosenQ.lotSize || 100;
    qty = Math.max(1, Math.floor(targetBudgetTWD / (unitMarginTWD * step))) * step;
  }

  const typeLabelMap = {
    tw_stock: '台股現股',
    tw_etf: '台股ETF',
    tw_warrant: '台股權證',
    tw_margin: '台股融資(6成)',
    tw_short: '台股融券(9成保證金)',
    tw_daytrade: '台股當沖',
    tw_txf: '大台指期貨',
    tw_mxf: '小台指期貨',
    tw_txo: '台指選擇權',
    us_stock: '複委託美股',
  };

  return {
    action: 'OPEN',
    symbol: chosenQ.symbol,
    name: chosenQ.name,
    session,
    instrumentType,
    side,
    qty,
    leverage,
    report,
    conclusion: `${typeLabelMap[instrumentType]}｜${side === 'long' ? '作多買進' : '作空賣出'} ${chosenQ.symbol} ${chosenQ.name} × ${qty}`,
    rationale: `五維分析綜合評分 ${compositeScore}（${
      isBullish ? '偏多共振' : '偏空防禦'
    }）：${report.pillars.technical.summary} 結合法人動向與國際情勢，單筆嚴控於總資金 25% 內並預設 -5% 停損／+8% 停利。`,
  };
}
