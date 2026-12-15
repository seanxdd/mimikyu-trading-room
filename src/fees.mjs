/**
 * Real-world Taiwan Stock, Futures/Options, and US Sub-brokerage fee & tax calculator.
 * All returned monetary costs are denominated in TWD (新台幣) for the unified cash pool.
 */

export const DEFAULT_FEE_CONFIG = {
  twBrokerDiscount: 0.28,     // 2.8折電子下單常見折數 (1.0 = 無折數)
  twMinFeeBoardLot: 20,       // 整張最低手續費 NT$20
  twMinFeeOddLot: 1,          // 零股最低手續費 NT$1
  twMarginRateAnnual: 0.0625, // 融資年利率 6.25%
  twShortBorrowRate: 0.0008,  // 融券借券費 0.08%
  txfFeePerContract: 50,      // 大台單邊手續費 NT$50
  mxfFeePerContract: 25,      // 小台單邊手續費 NT$25
  txoFeePerContract: 20,      // 選擇權單邊手續費 NT$20
  usSubBrokerRate: 0.0018,    // 複委託手續費 0.18%
  usSubBrokerMinUSD: 15,      // 複委託最低消費 USD$15 (可設 0 免低消)
  usSecTafRate: 0.0000278,    // 美股賣出 SEC/TAF 規費
};

/**
 * Calculate realistic trading fee, transaction tax, and required margin/cash.
 * @param {object} params
 * @param {string} params.instrumentType
 *   'tw_stock' | 'tw_etf' | 'tw_warrant' | 'tw_margin' | 'tw_short' | 'tw_daytrade'
 *   | 'tw_txf' | 'tw_mxf' | 'tw_txo'
 *   | 'us_stock'
 */
export function calculateOrderCosts({
  instrumentType,
  action,
  side = 'long',
  price,
  qty,
  usdTwd = 33.12,
  config = DEFAULT_FEE_CONFIG,
}) {
  const cfg = { ...DEFAULT_FEE_CONFIG, ...config };
  let notionalTWD = 0;
  let feeTWD = 0;
  let taxTWD = 0;
  let borrowFeeTWD = 0;
  let marginRequiredTWD = 0;
  let pointValueTWD = 1;
  let breakdown = '';

  const isSellAction =
    (side === 'long' && action === 'close') ||
    (side === 'short' && action === 'open');

  switch (instrumentType) {
    case 'tw_stock':
    case 'tw_etf':
    case 'tw_warrant':
    case 'tw_margin':
    case 'tw_short':
    case 'tw_daytrade': {
      notionalTWD = price * qty;
      const isOddLot = qty < 1000;
      const minFee = isOddLot ? cfg.twMinFeeOddLot : cfg.twMinFeeBoardLot;
      feeTWD = Math.max(minFee, Math.floor(notionalTWD * 0.001425 * cfg.twBrokerDiscount));

      if (isSellAction) {
        let taxRate = 0.003; // 一般上市櫃股票 0.3%
        if (instrumentType === 'tw_daytrade') taxRate = 0.0015; // 當沖證交稅減半 0.15%
        else if (instrumentType === 'tw_etf') taxRate = 0.001;  // ETF 證交稅 0.1%
        else if (instrumentType === 'tw_warrant') taxRate = 0.001; // 權證證交稅 0.1%
        taxTWD = Math.floor(notionalTWD * taxRate);
      }

      if (instrumentType === 'tw_short' && action === 'open') {
        borrowFeeTWD = Math.floor(notionalTWD * cfg.twShortBorrowRate);
      }

      if (instrumentType === 'tw_margin') {
        marginRequiredTWD = Math.ceil(notionalTWD * 0.4); // 融資自備款 40% (6成融資)
      } else if (instrumentType === 'tw_short') {
        marginRequiredTWD = Math.ceil(notionalTWD * 0.9); // 融券保證金 90%
      } else {
        marginRequiredTWD = notionalTWD;
      }

      const taxLabel =
        instrumentType === 'tw_daytrade'
          ? '當沖證交稅0.15%'
          : instrumentType === 'tw_etf' || instrumentType === 'tw_warrant'
          ? '證交稅0.1%'
          : '證交稅0.3%';
      breakdown = `手續費 NT$${feeTWD}${taxTWD ? ` + ${taxLabel} NT$${taxTWD}` : ''}${
        borrowFeeTWD ? ` + 借券費0.08% NT$${borrowFeeTWD}` : ''
      }`;
      break;
    }

    case 'tw_txf':
    case 'tw_mxf': {
      pointValueTWD = instrumentType === 'tw_txf' ? 200 : 50;
      notionalTWD = price * pointValueTWD * qty;
      const perContractFee =
        instrumentType === 'tw_txf' ? cfg.txfFeePerContract : cfg.mxfFeePerContract;
      feeTWD = perContractFee * qty;
      // 期交稅：契約金額之十萬分之二 (0.00002)，買賣雙方均課徵
      taxTWD = Math.round(notionalTWD * 0.00002);
      const unitMargin = instrumentType === 'tw_txf' ? 322000 : 80500;
      marginRequiredTWD = unitMargin * qty;
      breakdown = `期貨手續費 NT$${feeTWD} + 期交稅(十萬分之二) NT$${taxTWD}`;
      break;
    }

    case 'tw_txo': {
      pointValueTWD = 50; // 台指選擇權每點 50 元
      notionalTWD = price * pointValueTWD * qty;
      feeTWD = cfg.txoFeePerContract * qty;
      // 選擇權期交稅：權利金千分之一 (0.001)
      taxTWD = Math.round(notionalTWD * 0.001);
      marginRequiredTWD = side === 'long' ? notionalTWD : Math.max(65000 * qty, notionalTWD * 2.5);
      breakdown = `選擇權手續費 NT$${feeTWD} + 期交稅0.1% NT$${taxTWD}`;
      break;
    }

    case 'us_stock': {
      const notionalUSD = price * qty;
      notionalTWD = notionalUSD * usdTwd;
      const feeUSD = Math.max(cfg.usSubBrokerMinUSD, notionalUSD * cfg.usSubBrokerRate);
      feeTWD = Math.round(feeUSD * usdTwd);
      if (isSellAction) {
        taxTWD = Math.max(1, Math.round(notionalUSD * cfg.usSecTafRate * usdTwd));
      }
      marginRequiredTWD = notionalTWD;
      breakdown = `複委託手續費 NT$${feeTWD} (≈US$${feeUSD.toFixed(2)})${
        taxTWD ? ` + SEC/TAF規費 NT$${taxTWD}` : ''
      }`;
      break;
    }

    default:
      throw new Error(`Unsupported instrumentType: ${instrumentType}`);
  }

  return {
    notionalTWD: Math.round(notionalTWD),
    feeTWD,
    taxTWD,
    borrowFeeTWD,
    totalCostTWD: feeTWD + taxTWD + borrowFeeTWD,
    marginRequiredTWD: Math.round(marginRequiredTWD),
    pointValueTWD,
    breakdown,
  };
}

/**
 * Compute daily holding financing interest in TWD for TW margin positions.
 */
export function calculateDailyCarryCost(position, daysElapsed = 1, config = DEFAULT_FEE_CONFIG) {
  if (daysElapsed <= 0) return 0;
  const cfg = { ...DEFAULT_FEE_CONFIG, ...config };
  if (position.instrumentType === 'tw_margin') {
    const borrowedTWD = position.notionalTWD * 0.6;
    return Math.round(((borrowedTWD * cfg.twMarginRateAnnual) / 365) * daysElapsed);
  }
  return 0;
}

/**
 * Compute margin-call (維持率 130%) threshold price for TW margin/short positions.
 */
export function computeLiquidationPrice(position) {
  if (position.instrumentType === 'tw_margin') {
    return Number((position.entryPrice * 0.78).toFixed(2));
  }
  if (position.instrumentType === 'tw_short') {
    return Number((position.entryPrice * 1.46).toFixed(2));
  }
  return null;
}
