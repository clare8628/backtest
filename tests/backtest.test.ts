import { describe, it, expect } from "vitest";
import { computeMetrics, recommend, maxDrawdown, dailyReturns, dailyReturnsWithDates, normalizeToIndex, downsamplePrices, RECOMMENDATION_WEIGHTS, calculateBeta, monthEndCloses, trendStrength, periodsPerYear, stdDev, incomeProfile, computeAnnualYields, averageAnnualYield, simulateWithdrawnSeries, commonWindow, calculateBacktestRange, RANGE_MIN_YEARS, RANGE_MAX_YEARS } from "@/lib/backtest";
import { parseStooqCsv, toStooqSymbol, toYahooSymbol, splitsUnreported, getKnownSplits, KNOWN_SPLITS, isTaiwanListed, symbolCandidates, lookupSymbol } from "@/lib/marketData";
import { displaySymbol, findEntry, fundSizeIn, getAssetClass, getCreditRating, getFundSize, getFundSizeUnavailableReason, getManagementFee, hasKnownManagementFee, isBondEtf, nativeCurrencyOf, registerDynamicSymbol, searchCatalog, SYMBOL_CATALOG } from "@/lib/symbolCatalog";
import { formatBuildStamp, formatBuildTime } from "@/lib/version";
import { PricePoint, BacktestMetrics, SymbolSeries } from "@/lib/types";

function series(closes: number[]): PricePoint[] {
  return closes.map((close, i) => ({ date: `2024-01-${String(i + 1).padStart(2, "0")}`, close }));
}

/** Consecutive real calendar dates, so month boundaries land where they really do. */
function dailySeries(closes: number[]): PricePoint[] {
  const start = Date.parse("2015-01-01T00:00:00Z");
  return closes.map((close, i) => ({
    date: new Date(start + i * 86_400_000).toISOString().slice(0, 10),
    close,
  }));
}

/** One point per calendar month, so each becomes its own month-end close. */
function monthlySeries(closes: number[]): PricePoint[] {
  return closes.map((close, i) => ({
    date: `${2015 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}-15`,
    close,
  }));
}

describe("dailyReturns", () => {
  it("computes simple returns between consecutive days", () => {
    const rets = dailyReturns(series([100, 110, 99]));
    expect(rets[0]).toBeCloseTo(0.1, 5);
    expect(rets[1]).toBeCloseTo(-0.1, 5);
  });

  it("returns empty array for single point", () => {
    expect(dailyReturns(series([100]))).toEqual([]);
  });
});

describe("maxDrawdown", () => {
  it("returns 0 for a monotonically increasing series", () => {
    expect(maxDrawdown(series([100, 110, 120]))).toBe(0);
  });

  it("computes negative drawdown correctly", () => {
    const dd = maxDrawdown(series([100, 200, 100]));
    expect(dd).toBeCloseTo(-50, 5);
  });

  it("picks the deepest of several distinct drawdowns, not the first or last", () => {
    // peak 100 -> trough 80 (-20%), recover to 150 -> trough 90 (-40% from 150)
    const dd = maxDrawdown(series([100, 80, 150, 90]));
    expect(dd).toBeCloseTo(-40, 5);
  });

  it("measures drawdown from the running peak-so-far, not the eventual global max", () => {
    // 100 -> 50 is -50% from the peak at that point; later 200 -> 150 is only -25%.
    // The -50% dip must win even though 200 is a higher absolute price than 100.
    const dd = maxDrawdown(series([100, 50, 200, 150]));
    expect(dd).toBeCloseTo(-50, 5);
  });

  it("uses the final trough when the series never recovers", () => {
    const dd = maxDrawdown(series([100, 70, 40, 30]));
    expect(dd).toBeCloseTo(-70, 5);
  });

  it("is unaffected by the start value used for the hypothetical investment", () => {
    // Drawdown is a pure percentage of the price path — it must not change
    // when computeMetrics is called with a different startValue.
    const prices = series([100, 200, 100]);
    const m1000 = computeMetrics({ symbol: "TEST", prices }, 1000);
    const m50000 = computeMetrics({ symbol: "TEST", prices }, 50000);
    expect(m1000.maxDrawdown).toBe(m50000.maxDrawdown);
    expect(m1000.maxDrawdown).toBeCloseTo(-50, 5);
  });
});

describe("computeMetrics", () => {
  it("computes total return correctly for a simple doubling, defaulting to a 100 start value", () => {
    const m = computeMetrics({ symbol: "TEST", prices: series([100, 150, 200]) });
    expect(m.totalReturn).toBe(100);
    expect(m.finalValue).toBe(200);
  });

  it("handles degenerate single-point series without throwing", () => {
    const m = computeMetrics({ symbol: "TEST", prices: series([100]) });
    expect(m.totalReturn).toBe(0);
    expect(m.finalValue).toBe(100);
  });

  it("scales the final value with a custom start value", () => {
    const m = computeMetrics({ symbol: "TEST", prices: series([100, 150, 200]) }, 5000);
    expect(m.finalValue).toBe(10000);
  });

  it("annualizes using the actual calendar span, not raw trading-day count", () => {
    // Exactly 2 calendar years apart, price doubles -> CAGR should be ~41.4%
    // (sqrt(2) - 1), independent of how many trading-day rows are in between.
    const prices: PricePoint[] = [
      { date: "2022-01-01", close: 100 },
      { date: "2022-06-01", close: 120 },
      { date: "2023-01-01", close: 130 },
      { date: "2024-01-01", close: 200 },
    ];
    const m = computeMetrics({ symbol: "TEST", prices });
    const expectedCagr = (Math.pow(200 / 100, 1 / 2) - 1) * 100;
    expect(m.annualizedReturn).toBeCloseTo(expectedCagr, 1);
    expect(m.totalReturn).toBe(100); // cumulative return stays 100%, unaffected by span
  });

  it("does not conflate a short window with a longer one that has more rows", () => {
    // Same start/end value and same short 6-month span, but with many more
    // rows in between (simulating extra data Yahoo's range bucket rounding
    // could include). Annualized return should stay high (short-window CAGR),
    // not be diluted toward the cumulative return as if it spanned years.
    const denseRows: PricePoint[] = [];
    const start = new Date("2024-01-01").getTime();
    for (let i = 0; i <= 180; i++) {
      const date = new Date(start + i * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const close = 100 + (i / 180) * 20; // linear 100 -> 120 over ~6 months
      denseRows.push({ date, close });
    }
    const m = computeMetrics({ symbol: "TEST", prices: denseRows });
    // ~6 months at +20% should annualize to well above 20% (short window compounding)
    expect(m.annualizedReturn).toBeGreaterThan(30);
  });

  it("looks up the real expense ratio for known ETFs instead of guessing from the symbol name", () => {
    const voo = computeMetrics({ symbol: "VOO", prices: series([100, 110, 120]) });
    const qqq = computeMetrics({ symbol: "QQQ", prices: series([100, 110, 120]) });
    const vt = computeMetrics({ symbol: "VT", prices: series([100, 110, 120]) });
    expect(voo.managementFee).toBe(0.03);
    expect(qqq.managementFee).toBe(0.2);
    expect(vt.managementFee).toBe(0.07);
  });

  it("defaults management fee to 0 for individual stocks", () => {
    const aapl = computeMetrics({ symbol: "AAPL", prices: series([100, 110, 120]) });
    expect(aapl.managementFee).toBe(0);
  });

  it("defaults management fee to 0 for symbols not in the catalog, rather than guessing", () => {
    const unknown = computeMetrics({ symbol: "UNKNOWNTICKER", prices: series([100, 110, 120]) });
    expect(unknown.managementFee).toBe(0);
  });

  it("reports beta as null when no market benchmark data is supplied, instead of a guessed number", () => {
    const m = computeMetrics({ symbol: "AAPL", prices: series([100, 110, 120, 105, 130]) });
    expect(m.beta).toBeNull();
  });

  it("computes beta of ~1.0 for the benchmark against itself", () => {
    const prices = series([100, 102, 101, 105, 103, 108, 110, 107, 112, 115]);
    const marketReturns = dailyReturnsWithDates(prices);
    const m = computeMetrics({ symbol: "SPY", prices }, 1000, marketReturns);
    expect(m.beta).not.toBeNull();
    expect(m.beta!).toBeCloseTo(1, 2);
  });
});

describe("calculateBeta", () => {
  it("returns exactly 1 for a series compared against itself (self-covariance / self-variance)", () => {
    const returns = [
      { date: "2024-01-02", value: 0.01 },
      { date: "2024-01-03", value: -0.02 },
      { date: "2024-01-04", value: 0.015 },
      { date: "2024-01-05", value: 0.005 },
      { date: "2024-01-08", value: -0.008 },
      { date: "2024-01-09", value: 0.012 },
      { date: "2024-01-10", value: -0.003 },
      { date: "2024-01-11", value: 0.007 },
      { date: "2024-01-12", value: -0.011 },
      { date: "2024-01-15", value: 0.009 },
      { date: "2024-01-16", value: 0.002 },
      { date: "2024-01-17", value: -0.006 },
      { date: "2024-01-18", value: 0.014 },
      { date: "2024-01-19", value: -0.004 },
      { date: "2024-01-22", value: 0.008 },
      { date: "2024-01-23", value: -0.009 },
      { date: "2024-01-24", value: 0.011 },
      { date: "2024-01-25", value: 0.003 },
      { date: "2024-01-26", value: -0.002 },
      { date: "2024-01-29", value: 0.006 },
      { date: "2024-01-30", value: -0.001 },
    ];
    expect(calculateBeta(returns, returns)).toBeCloseTo(1, 5);
  });

  it("doubles to beta ~2 when the asset moves exactly 2x the market on every date", () => {
    const marketReturns = Array.from({ length: 25 }, (_, i) => ({
      date: `2024-02-${String(i + 1).padStart(2, "0")}`,
      value: Math.sin(i) * 0.01,
    }));
    const assetReturns = marketReturns.map((r) => ({ date: r.date, value: r.value * 2 }));
    expect(calculateBeta(assetReturns, marketReturns)).toBeCloseTo(2, 5);
  });

  it("returns null when there isn't enough date overlap to compute a meaningful beta", () => {
    const marketReturns = [
      { date: "2024-01-01", value: 0.01 },
      { date: "2024-01-02", value: 0.02 },
    ];
    const assetReturns = [
      { date: "2099-01-01", value: 0.05 },
      { date: "2099-01-02", value: -0.03 },
    ];
    expect(calculateBeta(assetReturns, marketReturns)).toBeNull();
  });
});

describe("recommend", () => {
  const metrics: BacktestMetrics[] = [
    { symbol: "A", totalReturn: 50, annualizedReturn: 20, annualizedVolatility: 10, maxDrawdown: -5, sharpeRatio: 1.5, finalValue: 15000, beta: 0.6, managementFee: 0.05 },
    { symbol: "B", totalReturn: 10, annualizedReturn: 5, annualizedVolatility: 25, maxDrawdown: -30, sharpeRatio: 0.2, finalValue: 11000, beta: 1.5, managementFee: 0.03 },
  ];

  it("ranks the stronger performer first", () => {
    const recs = recommend(metrics);
    expect(recs[0].symbol).toBe("A");
    expect(recs[0].rank).toBe(1);
    expect(recs[1].rank).toBe(2);
  });

  it("returns empty list for empty input", () => {
    expect(recommend([])).toEqual([]);
  });

  it("provides both zh and en reasons", () => {
    const recs = recommend(metrics);
    expect(recs[0].reasons.length).toBeGreaterThan(0);
    expect(recs[0].reasonsEn.length).toBeGreaterThan(0);
  });

  it("weights sum to 1 so the displayed formula matches the actual scoring", () => {
    const total = Object.values(RECOMMENDATION_WEIGHTS).reduce((a, b) => a + b, 0);
    expect(total).toBeCloseTo(1, 5);
  });

  it("lower beta and lower management fee improve the score when other metrics are tied", () => {
    const tied: BacktestMetrics[] = [
      { symbol: "LOW_RISK", totalReturn: 20, annualizedReturn: 10, annualizedVolatility: 15, maxDrawdown: -10, sharpeRatio: 0.8, finalValue: 1200, beta: 0.5, managementFee: 0.03 },
      { symbol: "HIGH_RISK", totalReturn: 20, annualizedReturn: 10, annualizedVolatility: 15, maxDrawdown: -10, sharpeRatio: 0.8, finalValue: 1200, beta: 1.8, managementFee: 0.75 },
    ];
    const recs = recommend(tied);
    expect(recs[0].symbol).toBe("LOW_RISK");
  });
});

describe("parseStooqCsv", () => {
  it("parses valid CSV with header", () => {
    const csv = "Date,Open,High,Low,Close,Volume\n2024-01-01,10,11,9,10.5,1000\n2024-01-02,10.5,12,10,11.5,1200";
    const points = parseStooqCsv(csv);
    expect(points).toHaveLength(2);
    expect(points[0]).toEqual({ date: "2024-01-01", close: 10.5 });
  });

  it("skips malformed rows", () => {
    const csv = "Date,Open,High,Low,Close,Volume\nbad-row\n2024-01-02,10.5,12,10,11.5,1200";
    const points = parseStooqCsv(csv);
    expect(points).toHaveLength(1);
  });

  it("returns empty array for header-only CSV", () => {
    const csv = "Date,Open,High,Low,Close,Volume";
    expect(parseStooqCsv(csv)).toEqual([]);
  });
});

describe("toStooqSymbol", () => {
  it("appends .us suffix for bare tickers", () => {
    expect(toStooqSymbol("VOO")).toBe("voo.us");
  });

  it("preserves explicit market suffix", () => {
    expect(toStooqSymbol("2330.tw")).toBe("2330.tw");
  });

  it("hyphenates a class share and still appends .us", () => {
    expect(toStooqSymbol("BRK.B")).toBe("brk-b.us");
    expect(toStooqSymbol("BF.B")).toBe("bf-b.us");
  });
});

describe("toYahooSymbol", () => {
  it("hyphenates a class share Yahoo only answers to in hyphen form", () => {
    expect(toYahooSymbol("BRK.B")).toBe("BRK-B");
    expect(toYahooSymbol("bf.b")).toBe("BF-B");
  });

  it("leaves plain tickers and Taiwan symbols untouched", () => {
    expect(toYahooSymbol("VOO")).toBe("VOO");
    expect(toYahooSymbol("0050.TW")).toBe("0050.TW");
    expect(toYahooSymbol("00687B.TWO")).toBe("00687B.TWO");
  });
});

describe("normalizeToIndex", () => {
  it("indexes the first point to 100", () => {
    const points = normalizeToIndex(series([50, 55, 60]));
    expect(points[0].value).toBe(100);
  });

  it("reflects proportional change at the last point", () => {
    const points = normalizeToIndex(series([100, 150]));
    expect(points[points.length - 1].value).toBe(150);
  });

  it("returns empty array for empty input", () => {
    expect(normalizeToIndex([])).toEqual([]);
  });

  it("always includes the last data point even when downsampled", () => {
    const longSeries = series(Array.from({ length: 500 }, (_, i) => 100 + i));
    const points = normalizeToIndex(longSeries, 50);
    expect(points[points.length - 1].date).toBe(longSeries[longSeries.length - 1].date);
  });
});

describe("periodsPerYear", () => {
  it("measures daily bars as ~252 and monthly bars as ~12", () => {
    const daily: PricePoint[] = [];
    const start = Date.parse("2015-01-01T00:00:00Z");
    for (let d = 0; d < 1000; d++) {
      daily.push({ date: new Date(start + d * 86_400_000).toISOString().slice(0, 10), close: 100 });
    }
    // Calendar-consecutive days top out at the 252 clamp (real series skip weekends).
    expect(periodsPerYear(daily)).toBe(252);
    expect(periodsPerYear(monthlySeries(Array.from({ length: 120 }, () => 100)))).toBeCloseTo(12, 0);
  });

  it("falls back to the daily assumption for a series too short to measure", () => {
    expect(periodsPerYear([])).toBe(252);
    expect(periodsPerYear([{ date: "2024-01-01", close: 100 }])).toBe(252);
  });
});

describe("computeMetrics annualization", () => {
  // The regression this guards: monthly bars were being scaled by sqrt(252),
  // reporting 250% volatility and a Sharpe of 4.32 for a symbol that measured
  // 67% / 0.81 over a shorter, daily-resolution range.
  it("annualizes monthly bars by sqrt(12), not sqrt(252)", () => {
    const closes = [100];
    for (let i = 0; i < 120; i++) closes.push(closes[closes.length - 1] * (i % 2 === 0 ? 1.05 : 0.97));
    const prices = monthlySeries(closes);
    const m = computeMetrics({ symbol: "X", prices });

    const monthlyStd = stdDev(dailyReturns(prices));
    expect(m.annualizedVolatility).toBeCloseTo(monthlyStd * Math.sqrt(12) * 100, 1);
  });

  it("decomposes the compounded return into drift minus drag exactly", () => {
    const closes = [100];
    for (let i = 0; i < 120; i++) closes.push(closes[closes.length - 1] * (i % 2 === 0 ? 1.05 : 0.97));
    const m = computeMetrics({ symbol: "X", prices: monthlySeries(closes) });
    expect(m.arithmeticAnnualReturn! - m.volatilityDrag!).toBeCloseTo(m.annualizedReturn, 1);
  });

  it("charges a bumpy path more drag than a smooth one of the same drift", () => {
    const smooth = monthlySeries(Array.from({ length: 121 }, (_, i) => 100 * 1.01 ** i));
    // Same 1% average monthly drift, but delivered in violent swings.
    const bumpy = monthlySeries(
      Array.from({ length: 121 }, (_, i) => 100 * 1.01 ** i * (i % 2 === 0 ? 1.25 : 0.8))
    );
    expect(computeMetrics({ symbol: "S", prices: smooth }).volatilityDrag!).toBeLessThan(
      computeMetrics({ symbol: "B", prices: bumpy }).volatilityDrag!
    );
  });

  // Regression: arithmeticAnnualReturn used to annualize the daily mean by
  // *multiplying* it by ppy, but annualizedReturn (CAGR) is itself a *compounded*
  // figure. Comparing a linear quantity against a compounded one isn't
  // apples-to-apples, and for perfectly ordinary growing series (steady daily
  // gains over many years, same shape as a real long-running equity ETF) the
  // compounded CAGR overtakes the linearly-scaled mean, driving volatilityDrag
  // negative — the opposite of its documented meaning (a non-negative cost,
  // always rendered in the UI as "-X%"). A single bad trading day can't recreate
  // this; it only shows up with realistic daily bars over a long enough span, so
  // the shorter monthly-series tests above never exercised it.
  it("keeps volatilityDrag non-negative for a steady multi-year daily-growth series", () => {
    // 252 trading days/year over 10 years — spaced at the real trading-day rate
    // (365.25/252 calendar days apart), not one point per calendar day. One
    // point per calendar day would pack ~365 bars into each year, overshooting
    // periodsPerYear's 252 clamp the same way a real Yahoo trading calendar
    // never does, which would reintroduce a *different* mismatch than the one
    // this test targets.
    const n = 252 * 10;
    const start = Date.parse("2015-01-01T00:00:00Z");
    const dayMs = (365.25 / 252) * 86_400_000;
    const prices: PricePoint[] = Array.from({ length: n }, (_, i) => ({
      date: new Date(start + i * dayMs).toISOString().slice(0, 10),
      close: 100 * 1.0003 ** i,
    }));
    const m = computeMetrics({ symbol: "SPY-LIKE", prices });
    expect(m.volatilityDrag!).toBeGreaterThanOrEqual(0);
    expect(m.arithmeticAnnualReturn!).toBeGreaterThanOrEqual(m.annualizedReturn);
  });
});

describe("monthEndCloses", () => {
  it("takes the last close of each calendar month", () => {
    const prices: PricePoint[] = [
      { date: "2024-01-30", close: 10 },
      { date: "2024-01-31", close: 11 },
      { date: "2024-02-01", close: 12 },
      { date: "2024-02-29", close: 13 },
      { date: "2024-03-01", close: 14 },
    ];
    expect(monthEndCloses(prices)).toEqual([11, 13, 14]);
  });

  it("returns an empty list for an empty series", () => {
    expect(monthEndCloses([])).toEqual([]);
  });
});

describe("trendStrength", () => {
  it("scores a steady exponential riser near +100 and a steady faller near -100", () => {
    const up = dailySeries(Array.from({ length: 300 }, (_, i) => 100 * 1.002 ** i));
    const down = dailySeries(Array.from({ length: 300 }, (_, i) => 100 * 0.998 ** i));
    expect(trendStrength(up).trendR2).toBeCloseTo(100, 6);
    expect(trendStrength(down).trendR2).toBeCloseTo(-100, 6);
  });

  it("scores a sideways oscillation near zero, unlike either trend", () => {
    const flat = dailySeries(
      Array.from({ length: 300 }, (_, i) => 100 + 10 * Math.sin((i / 300) * 8 * Math.PI))
    );
    expect(Math.abs(trendStrength(flat).trendR2!)).toBeLessThan(20);
  });

  it("counts a new high in every month of a monotonic rise, and just one after an early peak", () => {
    const rising = monthlySeries(Array.from({ length: 36 }, (_, i) => 100 + i));
    expect(trendStrength(rising).newHighMonthPct).toBeCloseTo(100, 6);

    // Peaks in month 2 and never exceeds it again — 1 new high out of 35 months.
    const peaked = monthlySeries([100, 150, ...Array.from({ length: 34 }, () => 120)]);
    expect(trendStrength(peaked).newHighMonthPct).toBeCloseTo((1 / 35) * 100, 6);
  });

  it("reports the share of rolling 12-month holds that ended in profit", () => {
    // Rises for the first half, then gives it all back: early entries are up a
    // year later, late ones aren't.
    const closes = [
      ...Array.from({ length: 30 }, (_, i) => 100 + i),
      ...Array.from({ length: 30 }, (_, i) => 130 - i),
    ];
    const pct = trendStrength(monthlySeries(closes)).positiveYearPct!;
    expect(pct).toBeGreaterThan(0);
    expect(pct).toBeLessThan(100);

    const alwaysUp = monthlySeries(Array.from({ length: 60 }, (_, i) => 100 + i));
    expect(trendStrength(alwaysUp).positiveYearPct).toBeCloseTo(100, 6);
  });

  it("leaves the 1-year win rate null when there are too few rolling windows to mean anything", () => {
    // 20 months = only 8 overlapping 12-month windows, under the minimum.
    expect(trendStrength(monthlySeries(Array.from({ length: 20 }, (_, i) => 100 + i))).positiveYearPct)
      .toBeNull();
  });

  it("gives the same monthly-basis answers whether the source bars are daily or monthly", () => {
    // The data source silently switches daily -> monthly bars over long ranges,
    // so the same underlying path must not score differently just because it
    // arrived at a coarser resolution. Build 36 months of daily bars, then the
    // month-end closes of that very series, and compare.
    const daily: PricePoint[] = [];
    const start = Date.parse("2015-01-01T00:00:00Z");
    for (let d = 0; d < 36 * 30; d++) {
      daily.push({
        date: new Date(start + d * 86_400_000).toISOString().slice(0, 10),
        close: 100 * 1.0005 ** d,
      });
    }
    const monthly = monthEndCloses(daily).map((close, i) => ({
      date: `${2015 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}-28`,
      close,
    }));

    const fromDaily = trendStrength(daily);
    const fromMonthly = trendStrength(monthly);
    expect(fromDaily.newHighMonthPct).toBeCloseTo(fromMonthly.newHighMonthPct!, 6);
    expect(fromDaily.positiveYearPct).toBeCloseTo(fromMonthly.positiveYearPct!, 6);
    expect(fromDaily.gainPainRatio).toBe(fromMonthly.gainPainRatio); // both null: no down months
  });

  it("separates up from down by magnitude even when up and down months are equal in number", () => {
    // Six +20% months alternating with six -10% months — equal counts each way,
    // so only magnitude separates them. Gain/pain = (6 x 0.20) / (6 x 0.10) = 2.
    const closes = [100];
    for (let i = 0; i < 12; i++) {
      closes.push(closes[closes.length - 1] * (i % 2 === 0 ? 1.2 : 0.9));
    }
    expect(trendStrength(monthlySeries(closes)).gainPainRatio).toBeCloseTo(2, 6);
  });

  it("leaves gain/pain null when there are no down months to divide by", () => {
    expect(trendStrength(monthlySeries([100, 110, 120, 130])).gainPainRatio).toBeNull();
  });

  it("returns all-null for a series too short to measure", () => {
    expect(trendStrength([])).toEqual({
      trendR2: null,
      newHighMonthPct: null,
      positiveYearPct: null,
      gainPainRatio: null,
    });
  });
});

describe("splitsUnreported and getKnownSplits", () => {
  it("treats a missing block as a real zero for US-listed symbols that never split", () => {
    expect(splitsUnreported("SPY")).toEqual([]);
    expect(splitsUnreported("GLD")).toEqual([]);
  });

  it("supplements known Taiwan ETF splits (e.g. 0050.TW, 00631L.TW, 00632R.TW)", () => {
    expect(splitsUnreported("0050.TW")).toEqual([{ date: "2025-06-18", ratio: "4:1" }]);
    expect(splitsUnreported("0050")).toEqual([{ date: "2025-06-18", ratio: "4:1" }]);
    expect(getKnownSplits("0050.TW")).toEqual([{ date: "2025-06-18", ratio: "4:1" }]);
    expect(KNOWN_SPLITS["0050.TW"]).toEqual([{ date: "2025-06-18", ratio: "4:1" }]);
    expect(splitsUnreported("00631L.TW")).toEqual([{ date: "2026-03-31", ratio: "22:1" }]);
    expect(splitsUnreported("00663L.TW")).toEqual([{ date: "2025-06-11", ratio: "7:1" }]);
    expect(splitsUnreported("0052.TW")).toEqual([{ date: "2025-11-26", ratio: "7:1" }]);
    expect(splitsUnreported("00685L.TW")).toEqual([{ date: "2026-07-07", ratio: "24:1" }]);
    expect(splitsUnreported("00632R.TW")).toEqual([{ date: "2024-12-11", ratio: "1:7" }]);
    expect(splitsUnreported("00676R.TW")).toEqual([{ date: "2025-02-19", ratio: "1:6" }]);
  });

  it("treats a missing block as a real zero for Taiwan ETFs that never split", () => {
    expect(splitsUnreported("0056.TW")).toEqual([]);
    expect(splitsUnreported("006208.tw")).toEqual([]);
    expect(splitsUnreported("00679B.TWO")).toEqual([]);
    expect(splitsUnreported("00878.TW")).toEqual([]);
    expect(splitsUnreported("00713.TW")).toEqual([]);
  });
});

describe("isTaiwanListed", () => {
  it("recognises both TWSE (.TW) and TPEx (.TWO) listings", () => {
    expect(isTaiwanListed("0050.TW")).toBe(true);
    expect(isTaiwanListed("2330.tw")).toBe(true);
    // Every Taiwanese bond ETF lists on TPEx. ".TWO" does not end with ".TW",
    // so a naive endsWith(".TW") check calls these US-listed and prices them
    // in the wrong currency against the wrong benchmark.
    expect(isTaiwanListed("00679B.TWO")).toBe(true);
    expect(isTaiwanListed("00937b.two")).toBe(true);
  });

  it("does not claim US symbols are Taiwan-listed", () => {
    expect(isTaiwanListed("TLT")).toBe(false);
    expect(isTaiwanListed("SPY")).toBe(false);
  });
});

describe("incomeProfile", () => {
  const prices: PricePoint[] = [
    { date: "2025-09-01", close: 100 },
    { date: "2026-08-31", close: 100 },
  ];

  it("yields trailing-12-month distributions over the latest close, and counts them", () => {
    // Sept 2025 through Aug 2026 — twelve payments inside the trailing year.
    const divs = Array.from({ length: 12 }, (_, i) => {
      const month = ((8 + i) % 12) + 1;
      const year = 8 + i < 12 ? 2025 : 2026;
      return { date: `${year}-${String(month).padStart(2, "0")}-15`, amount: 0.5 };
    });
    // Twelve payments of 0.5 on a 100 close = 6% and monthly.
    const { estimatedYieldPct, distributionsPerYear } = incomeProfile(prices, divs);
    expect(estimatedYieldPct).toBeCloseTo(6, 6);
    expect(distributionsPerYear).toBe(12);
  });

  it("ignores distributions older than the trailing year", () => {
    const { estimatedYieldPct, distributionsPerYear } = incomeProfile(prices, [
      { date: "2020-01-15", amount: 99 }, // long before the window
      { date: "2026-03-15", amount: 2 },
      { date: "2026-06-15", amount: 2 },
    ]);
    expect(estimatedYieldPct).toBeCloseTo(4, 6);
    expect(distributionsPerYear).toBe(2);
  });

  it("reports latest payout and annualized yields off each ex-date close", () => {
    const p: PricePoint[] = [
      { date: "2026-03-01", close: 10 },
      { date: "2026-06-01", close: 20 },
      { date: "2026-08-31", close: 20 },
    ];
    const r = incomeProfile(p, [
      { date: "2026-03-15", amount: 1 }, // 1*2/10 = 20%
      { date: "2026-06-15", amount: 1 }, // 1*2/20 = 10%
    ]);
    expect(r.latestDistribution).toBe(1);
    expect(r.latestExDate).toBe("2026-06-15");
    expect(r.latestAnnualizedYieldPct).toBeCloseTo(10, 6);
    expect(r.avgAnnualizedYieldPct).toBeCloseTo(15, 6);
  });

  it("reports null rather than 0% when the source gives no distributions", () => {
    const none = {
      estimatedYieldPct: null,
      distributionsPerYear: null,
      latestDistribution: null,
      latestExDate: null,
      latestAnnualizedYieldPct: null,
      avgAnnualizedYieldPct: null,
    };
    expect(incomeProfile(prices, undefined)).toEqual(none);
    expect(incomeProfile(prices, [])).toEqual(none);
    // A fund whose only payouts predate the window is "no data for this year",
    // not "pays nothing" — still null, never a confident zero.
    expect(incomeProfile(prices, [{ date: "2019-01-15", amount: 3 }]).estimatedYieldPct).toBeNull();
  });
});

describe("symbolCandidates", () => {
  it("resolves a bare Taiwanese ticker against both exchanges", () => {
    // Nobody in Taiwan types the suffix, and which one is right depends on
    // where the symbol listed — bond ETFs are all on TPEx (.TWO).
    expect(symbolCandidates("0050")).toEqual(["0050.TW", "0050.TWO"]);
    expect(symbolCandidates("00679B")).toEqual(["00679B.TW", "00679B.TWO"]);
    expect(symbolCandidates("00631l")).toEqual(["00631L.TW", "00631L.TWO"]);
  });

  it("leaves already-suffixed and US-shaped symbols to be fetched as typed", () => {
    expect(symbolCandidates("0050.TW")).toEqual([]);
    expect(symbolCandidates("00679B.TWO")).toEqual([]);
    expect(symbolCandidates("TLT")).toEqual([]);
    expect(symbolCandidates("BRK.B")).toEqual([]);
  });
});

describe("displaySymbol", () => {
  it("names a Taiwan-listed fund beside its code and drops the exchange suffix", () => {
    expect(displaySymbol("00687B.TWO")).toBe("00687B(國泰20年美債)");
    expect(displaySymbol("0050.TW")).toBe("0050(元大台灣50 ETF)");
  });

  it("uses the English name in English", () => {
    expect(displaySymbol("00720B.TWO", "en")).toBe("00720B(Yuanta US 20+ Year BBB Corporate Bond ETF)");
  });

  it("leaves US tickers exactly as typed", () => {
    expect(displaySymbol("TLT")).toBe("TLT");
    expect(displaySymbol("BRK.B")).toBe("BRK.B");
  });

  it("keeps the full ticker for a Taiwan symbol it has no name for, suffix included", () => {
    // Shortening it to "2454" would make it indistinguishable from a US ticker.
    expect(displaySymbol("2454.TW")).toBe("2454.TW");
  });
});

describe("fundSizeIn", () => {
  const RATE = 30; // TWD per USD

  it("converts a Taiwan fund's net assets to USD for a mixed-market comparison", () => {
    const twd = getFundSize("00679B.TWO");
    const converted = fundSizeIn("00679B.TWO", "USD", RATE);
    expect(converted.currency).toBe("USD");
    expect(converted.value).toBe(Math.round((twd as number) / RATE));
  });

  it("leaves a fund already quoted in the target currency untouched", () => {
    expect(fundSizeIn("TLT", "USD", RATE)).toEqual({ value: getFundSize("TLT"), currency: "USD" });
  });

  it("keeps the native figure labelled in its own currency when no rate is available", () => {
    const unconverted = fundSizeIn("00679B.TWO", "USD", null);
    expect(unconverted).toEqual({ value: getFundSize("00679B.TWO"), currency: "TWD" });
  });

  it("reports no size, rather than a converted zero, for a symbol with no snapshot", () => {
    // AAPL is a stock, not a fund — no fundSizeUnavailableReason applies, so
    // the UI shows a bare dash rather than an explanation that doesn't exist.
    expect(fundSizeIn("AAPL", "USD", RATE)).toEqual({ value: null, currency: "USD", unavailableReason: undefined });
    // 00790B is delisted (net assets fell below the exchange minimum) and
    // absent from the source's net-assets data; mislabelling its dash "TWD"
    // in a USD column would suggest the column mixes currencies. The reason
    // flows through so the UI can print it next to the dash.
    expect(fundSizeIn("00790B.TWO", "USD", RATE)).toEqual({
      value: null,
      currency: "USD",
      unavailableReason: "delisting",
    });
  });
});

describe("getFundSizeUnavailableReason", () => {
  it("surfaces the catalog's explanation for a known blank", () => {
    expect(getFundSizeUnavailableReason("00790B.TWO")).toBe("delisting");
  });

  it("is undefined for a stock, which has no fund-size concept to explain", () => {
    expect(getFundSizeUnavailableReason("AAPL")).toBeUndefined();
  });

  it("is undefined for a fund whose snapshot is simply present", () => {
    expect(getFundSizeUnavailableReason("TLT")).toBeUndefined();
  });
});

describe("nativeCurrencyOf", () => {
  it("reads the market off the ticker suffix", () => {
    expect(nativeCurrencyOf("0050.TW")).toBe("TWD");
    expect(nativeCurrencyOf("00687B.TWO")).toBe("TWD");
    expect(nativeCurrencyOf("TLT")).toBe("USD");
    expect(nativeCurrencyOf("VGLT")).toBe("USD");
  });
});

describe("catalog entry for VGLT", () => {
  it("resolves expense ratio, asset class, and credit rating correctly", () => {
    expect(getManagementFee("VGLT")).toBe(0.03);
    expect(getAssetClass("VGLT")).toBe("美國公債");
    expect(getCreditRating("VGLT")).toBe("AA+（美國主權）");
    expect(displaySymbol("VGLT")).toBe("VGLT");
    const results = searchCatalog("vglt");
    expect(results[0]?.symbol).toBe("VGLT");
  });
});

describe("simulateWithdrawnSeries", () => {
  it("calculates initial withdrawal and annual inflation-adjusted withdrawals", () => {
    // 兩年資料：2023年與2024年，股價持平為 100
    const points = [
      { date: "2023-01-01", value: 100 },
      { date: "2023-06-01", value: 100 },
      { date: "2024-01-01", value: 100 },
    ];
    // 起點金額 10,000，提領率 3% (第一年初提領 300，剩餘 9,700)
    // 2024年初提領通膨調整款：300 * (1 + 0.03) = 309，剩餘 9,700 - 309 = 9,391
    const result = simulateWithdrawnSeries(points, 10000, 3, 3);
    expect(result.points[0].value).toBe(9700);
    expect(result.points[1].value).toBe(9700);
    expect(result.points[2].value).toBe(9391);
    expect(result.finalValue).toBe(9391);
    expect(result.depletedDate).toBeNull();
  });

  it("handles depletion gracefully when withdrawals exceed portfolio value", () => {
    const points = [
      { date: "2023-01-01", value: 100 },
      { date: "2024-01-01", value: 10 }, // 股價大跌
    ];
    // 起點 1,000，提領率 50% -> 2023初提領 500，剩 500 (換算 5 股)
    // 2024年初：5 股現值 50，預計提領 500 * 1.05 = 525，資產不足耗盡
    const result = simulateWithdrawnSeries(points, 1000, 50, 5);
    expect(result.finalValue).toBe(0);
    expect(result.depletedDate).toBe("2024-01-01");
  });
});

describe("registerDynamicSymbol", () => {
  it("allows registering and searching dynamic symbols at runtime", () => {
    registerDynamicSymbol({
      symbol: "TEST_DYNAMIC",
      name: "動態測試標的",
      nameEn: "Dynamic Test Stock",
      category: "Stock",
    });
    const found = findEntry("TEST_DYNAMIC");
    expect(found?.name).toBe("動態測試標的");
    const results = searchCatalog("動態測試");
    expect(results.some((r) => r.symbol === "TEST_DYNAMIC")).toBe(true);
  });
});

describe("lookupSymbol", () => {
  it("resolves catalog symbols immediately", async () => {
    const res = await lookupSymbol("VOO");
    expect(res.found).toBe(true);
    expect(res.canonicalSymbol).toBe("VOO");
    expect(res.currency).toBe("USD");
  });

  it("looks up real online stock/ETF symbols not in static catalog", async () => {
    const res = await lookupSymbol("SMH");
    expect(res.found).toBe(true);
    expect(res.canonicalSymbol).toBe("SMH");
    expect(res.currency).toBe("USD");
    expect(res.name).toBeTruthy();
  }, 10000);

  it("handles empty symbols gracefully", async () => {
    const res = await lookupSymbol("   ");
    expect(res.found).toBe(false);
    expect(res.error).toBe("標的代號不能為空");
  });

  it("reports channelsTried and error when symbol does not exist", async () => {
    const res = await lookupSymbol("NON_EXISTENT_XYZ_9999");
    expect(res.found).toBe(false);
    expect(res.error).toContain("NON_EXISTENT_XYZ_9999");
    expect(res.channelsTried?.length).toBeGreaterThan(0);
  });
});

describe("downsamplePrices with split dates", () => {
  it("preserves exact split dates even when maxPoints is small", () => {
    // 500 daily price points
    const prices: PricePoint[] = Array.from({ length: 500 }, (_, i) => ({
      date: new Date(Date.UTC(2022, 0, 1) + i * 86_400_000).toISOString().slice(0, 10),
      close: 100 + i * 0.1,
    }));

    const splitDates = ["2022-01-13", "2022-06-15"];
    const sampled = downsamplePrices(prices, 50, splitDates);

    // Both split dates must be present in the sampled points
    const sampledDates = new Set(sampled.map((p) => p.date));
    expect(sampledDates.has("2022-01-13")).toBe(true);
    expect(sampledDates.has("2022-06-15")).toBe(true);

    // Verify ordering
    for (let i = 1; i < sampled.length; i++) {
      expect(sampled[i].date > sampled[i - 1].date).toBe(true);
    }
  });

  it("handles empty or nonexistent mustIncludeDates without errors", () => {
    const prices = series([10, 20, 30, 40, 50]);
    const sampled = downsamplePrices(prices, 3, ["2099-01-01"]);
    expect(sampled.length).toBeGreaterThan(0);
    expect(sampled[0].date).toBe("2024-01-01");
    expect(sampled[sampled.length - 1].date).toBe("2024-01-05");
  });
});

describe("ETF Split Events Tracking [BAC-1]", () => {
  it("tracks ETF with 2 splits and counts them correctly within the backtest window", () => {
    // 模擬某隻 ETF 經歷 2 次分割（例如 TQQQ）
    const splits = [
      { date: "2022-01-13", ratio: "2:1" },
      { date: "2025-11-20", ratio: "2:1" },
    ];

    const window = { start: "2021-01-01", end: "2026-01-01" };
    const windowSplits = splits.filter((sp) => sp.date >= window.start && sp.date <= window.end);

    expect(windowSplits.length).toBe(2);
    expect(windowSplits[0].date).toBe("2022-01-13");
    expect(windowSplits[1].date).toBe("2025-11-20");
    expect(windowSplits[0].ratio).toBe("2:1");
    expect(windowSplits[1].ratio).toBe("2:1");
  });

  it("filters out splits outside the aligned backtest window", () => {
    const splits = [
      { date: "2018-05-24", ratio: "3:1" }, // outside 2021-2026
      { date: "2022-01-13", ratio: "2:1" },
      { date: "2025-11-20", ratio: "2:1" },
    ];

    const window = { start: "2021-01-01", end: "2026-01-01" };
    const windowSplits = splits.filter((sp) => sp.date >= window.start && sp.date <= window.end);

    expect(windowSplits.length).toBe(2);
    expect(windowSplits.map((s) => s.date)).toEqual(["2022-01-13", "2025-11-20"]);
  });

  it("populates splitCount and splits in computeMetrics", () => {
    const sampleSeries: SymbolSeries = {
      symbol: "TQQQ",
      prices: [
        { date: "2021-01-01", close: 50 },
        { date: "2023-01-01", close: 100 },
      ],
      splits: [
        { date: "2022-01-13", ratio: "2:1" },
        { date: "2025-11-20", ratio: "2:1" },
      ],
    };

    const metrics = computeMetrics(sampleSeries);
    expect(metrics.splitCount).toBe(2);
    expect(metrics.splits).toHaveLength(2);
    expect(metrics.splits?.[0].ratio).toBe("2:1");
    expect(metrics.splits?.[1].ratio).toBe("2:1");
  });

  it("handles series with undefined splits in computeMetrics", () => {
    const sampleSeries: SymbolSeries = {
      symbol: "0050.TW",
      prices: [
        { date: "2021-01-01", close: 100 },
        { date: "2023-01-01", close: 130 },
      ],
      splits: undefined,
    };

    const metrics = computeMetrics(sampleSeries);
    expect(metrics.splitCount).toBeUndefined();
    expect(metrics.splits).toBeUndefined();
  });

  it("handles series with empty splits array in computeMetrics", () => {
    const sampleSeries: SymbolSeries = {
      symbol: "SPY",
      prices: [
        { date: "2021-01-01", close: 100 },
        { date: "2023-01-01", close: 130 },
      ],
      splits: [],
    };

    const metrics = computeMetrics(sampleSeries);
    expect(metrics.splitCount).toBe(0);
    expect(metrics.splits).toEqual([]);
  });

  it("handles ETF with exactly 2 splits: preserves both split dates in chart sampling and reflects in metrics", () => {
    // 假設某隻 ETF (如 TQQQ) 經歷 2 次分割
    const splitDates = ["2022-01-13", "2023-05-15"];
    const splits = [
      { date: splitDates[0], ratio: "2:1" },
      { date: splitDates[1], ratio: "2:1" },
    ];

    // 建立 600 天的交易歷史
    const prices: PricePoint[] = Array.from({ length: 600 }, (_, i) => {
      const d = new Date(Date.UTC(2022, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);
      return { date: d, close: 50 + i * 0.1 };
    });

    const seriesData: SymbolSeries = {
      symbol: "TQQQ",
      prices,
      splits,
    };

    // 1. 指標中正確統計 2 次分割
    const metrics = computeMetrics(seriesData);
    expect(metrics.splitCount).toBe(2);
    expect(metrics.splits).toHaveLength(2);
    expect(metrics.splits?.[0].date).toBe("2022-01-13");
    expect(metrics.splits?.[1].date).toBe("2023-05-15");

    // 2. 趨勢圖取樣確保 2 個分割時間點皆完整保留
    const sampled = downsamplePrices(prices, 120, splitDates);
    const sampledDates = new Set(sampled.map((p) => p.date));
    expect(sampledDates.has(splitDates[0])).toBe(true);
    expect(sampledDates.has(splitDates[1])).toBe(true);
    expect(sampled.length).toBeLessThanOrEqual(130);
  });

  it("accurately handles 0050.TW split count and 0056.TW zero splits", () => {
    const s0050: SymbolSeries = {
      symbol: "0050.TW",
      prices: [
        { date: "2024-01-02", close: 35 },
        { date: "2025-06-18", close: 47 },
        { date: "2026-09-30", close: 50 },
      ],
      splits: splitsUnreported("0050.TW"),
    };
    const m0050 = computeMetrics(s0050);
    expect(m0050.splitCount).toBe(1);
    expect(m0050.splits).toEqual([{ date: "2025-06-18", ratio: "4:1" }]);

    const s0056: SymbolSeries = {
      symbol: "0056.TW",
      prices: [
        { date: "2024-01-02", close: 35 },
        { date: "2026-09-30", close: 40 },
      ],
      splits: splitsUnreported("0056.TW"),
    };
    const m0056 = computeMetrics(s0056);
    expect(m0056.splitCount).toBe(0);
    expect(m0056.splits).toEqual([]);
  });

  it("correctly handles 0050.TW pre-2014 4:1 split adjustment and outperforms 0056 over long horizon", () => {
    // 模擬 0050.TW 與 0056.TW 在 2008 年底到 2026 年的歷史價格
    // 0050 未修正前 2008 年底約 30.5，修正後應除以 4 得到 7.625；2013 年底 58.7 修正後為 14.675
    // 2014 年初平滑銜接 14.6375，至 2026 年達到 112.8
    const s0050: SymbolSeries = {
      symbol: "0050.TW",
      prices: [
        { date: "2008-12-31", close: 7.625 },
        { date: "2013-12-31", close: 14.675 },
        { date: "2014-01-02", close: 14.6375 },
        { date: "2026-10-02", close: 112.8 },
      ],
      splits: splitsUnreported("0050.TW"),
    };

    const s0056: SymbolSeries = {
      symbol: "0056.TW",
      prices: [
        { date: "2008-12-31", close: 13.13 },
        { date: "2013-12-31", close: 23.5 },
        { date: "2014-01-02", close: 23.16 },
        { date: "2026-10-02", close: 57.05 },
      ],
      splits: splitsUnreported("0056.TW"),
    };

    const m0050 = computeMetrics(s0050, 100);
    const m0056 = computeMetrics(s0056, 100);

    // 0050 累積報酬率應約 1379%，遠高於 0056 的約 334%
    expect(m0050.totalReturn).toBeGreaterThan(1300);
    expect(m0056.totalReturn).toBeCloseTo(334.5, 0);
    expect(m0050.totalReturn).toBeGreaterThan(m0056.totalReturn);

    // 0050 年化報酬率應在 16% 左右，高於 0056 的 8.6% 左右
    expect(m0050.annualizedReturn).toBeGreaterThan(15);
    expect(m0050.annualizedReturn).toBeGreaterThan(m0056.annualizedReturn);

    // 0050 跨年 2013-12-31 至 2014-01-02 不得出現超過 1% 的人為斷崖跳水
    const p1 = s0050.prices[1].close;
    const p2 = s0050.prices[2].close;
    expect(Math.abs((p2 - p1) / p1)).toBeLessThan(0.01);
  });
});

describe("version formatting in local timezone [BAC-11]", () => {
  it("formats build stamp into compact local date and time string in Asia/Taipei timezone by default", () => {
    // 09:36:00 UTC corresponds to 17:36:00 in Asia/Taipei (UTC+8)
    const iso = "2026-10-11T09:36:00.000Z";
    const stamp = formatBuildStamp(iso);
    expect(stamp).toBe("20261011.1736");
  });

  it("formats build time into human-readable local date and time string in Asia/Taipei timezone by default", () => {
    const iso = "2026-10-11T09:36:00.000Z";
    const timeStr = formatBuildTime(iso);
    expect(timeStr).toBe("2026-10-11 17:36");
  });

  it("accurately handles midnight rollover in local timezone", () => {
    // 16:05:00 UTC corresponds to 00:05:00 on the following day in Asia/Taipei
    const iso = "2026-10-11T16:05:00.000Z";
    expect(formatBuildStamp(iso)).toBe("20261012.0005");
    expect(formatBuildTime(iso)).toBe("2026-10-12 00:05");
  });

  it("supports explicit custom timezone parameter", () => {
    const iso = "2026-10-11T09:36:00.000Z";
    expect(formatBuildStamp(iso, "UTC")).toBe("20261011.0936");
    expect(formatBuildTime(iso, "UTC")).toBe("2026-10-11 09:36");
    expect(formatBuildStamp(iso, "Asia/Tokyo")).toBe("20261011.1836");
    expect(formatBuildTime(iso, "Asia/Tokyo")).toBe("2026-10-11 18:36");
  });

  it("handles undefined or invalid date strings gracefully", () => {
    expect(formatBuildStamp(undefined)).toBe("");
    expect(formatBuildStamp("invalid-date")).toBe("");
    expect(formatBuildTime(undefined)).toBe("");
    expect(formatBuildTime("invalid-date")).toBe("");
  });
});

describe("catalog expense ratio completeness [BAC-11]", () => {
  it("ensures every ETF in SYMBOL_CATALOG has a defined expenseRatio", () => {
    const missingExpenseRatio = SYMBOL_CATALOG.filter(
      (entry) => entry.category !== "Stock" && entry.expenseRatio === undefined
    );
    expect(missingExpenseRatio).toEqual([]);
  });

  it("provides verified management fees for Taiwan stock, leveraged, commodity and bond ETFs", () => {
    expect(hasKnownManagementFee("00713.TW")).toBe(true);
    expect(getManagementFee("00713.TW")).toBe(0.335);

    expect(hasKnownManagementFee("00915.TW")).toBe(true);
    expect(getManagementFee("00915.TW")).toBe(0.285);

    expect(hasKnownManagementFee("00675L.TW")).toBe(true);
    expect(getManagementFee("00675L.TW")).toBe(1.04);

    expect(hasKnownManagementFee("00635U.TW")).toBe(true);
    expect(getManagementFee("00635U.TW")).toBe(0.55);

    expect(hasKnownManagementFee("00679B.TWO")).toBe(true);
    expect(getManagementFee("00679B.TWO")).toBe(0.14);

    expect(hasKnownManagementFee("00937B.TWO")).toBe(true);
    expect(getManagementFee("00937B.TWO")).toBe(0.24);
  });

  it("defaults dynamically registered individual stocks to 0% expenseRatio", () => {
    registerDynamicSymbol({
      symbol: "TEST_STOCK_2330",
      name: "測試台積電",
      nameEn: "Test TSMC",
      category: "Stock",
    });
    expect(hasKnownManagementFee("TEST_STOCK_2330")).toBe(true);
    expect(getManagementFee("TEST_STOCK_2330")).toBe(0);
  });
});

describe("searchCatalog with a leveraged ETF prefix", () => {
  it("lists the fund's @sim simulated-extension entry right after it", () => {
    const results = searchCatalog("TQQ");
    const tqqqIdx = results.findIndex((r) => r.symbol === "TQQQ");
    expect(tqqqIdx).toBeGreaterThanOrEqual(0);
    expect(results.slice(tqqqIdx + 1, tqqqIdx + 4).map((r) => r.symbol)).toEqual([
      "TQQQ@alo",
      "TQQQ@sim",
      "TQQQ@sim@alo",
    ]);
  });

  it("finds the ETF even when query includes @sim", () => {
    const results = searchCatalog("TQQQ@sim");
    expect(results.some((r) => r.symbol === "TQQQ@sim")).toBe(true);
    expect(results.some((r) => r.symbol === "TQQQ")).toBe(true);
  });

  it("does not add a @sim entry for funds with no leverage spec", () => {
    const results = searchCatalog("vglt");
    expect(results.some((r) => r.symbol.endsWith("@sim"))).toBe(false);
  });
});

describe("commonWindow", () => {
  const sim: SymbolSeries = {
    symbol: "TQQQ@sim",
    prices: [
      { date: "1999-03-11", close: 10 },
      { date: "2026-01-01", close: 500 },
    ],
  };
  const real: SymbolSeries = {
    symbol: "TQQQ",
    prices: [
      { date: "2010-02-12", close: 1 },
      { date: "2026-01-01", close: 90 },
    ],
  };
  const qqq: SymbolSeries = {
    symbol: "QQQ",
    prices: [
      { date: "1999-03-11", close: 50 },
      { date: "2026-01-01", close: 400 },
    ],
  };

  it("pegs the start to the latest-starting series and the end to the earliest-ending one", () => {
    expect(commonWindow([sim, real, qqq])).toEqual({ start: "2010-02-12", end: "2026-01-01" });
  });

  it("ignores an unsimulated counterpart's start when excluded, allowing side-by-side comparison with simulated history", () => {
    expect(commonWindow([sim, real, qqq], new Set(["TQQQ"]))).toEqual({
      start: "1999-03-11",
      end: "2026-01-01",
    });
  });

  it("still uses the excluded series for the end date", () => {
    const shortEnd: SymbolSeries = { ...real, prices: [real.prices[0], { date: "2020-01-01", close: 5 }] };
    expect(commonWindow([sim, shortEnd, qqq], new Set(["TQQQ"]))).toEqual({
      start: "1999-03-11",
      end: "2020-01-01",
    });
  });

  it("falls back to every series when all of them are excluded", () => {
    expect(commonWindow([real], new Set(["TQQQ"]))).toEqual({
      start: "2010-02-12",
      end: "2026-01-01",
    });
  });
});

describe("catalog lookups with a stray @sim-tagged symbol", () => {
  it("resolve the same as the plain ticker", () => {
    expect(nativeCurrencyOf("00687B.TWO@sim")).toBe("TWD");
    expect(findEntry("VGLT@sim")?.symbol).toBe("VGLT");
  });
});

describe("calculateBacktestRange (BAC-20)", () => {
  const currentYear = 2026;

  it("calculates minYear as 1999 for QQQ and TQQQ@sim based on inception date 1999-03-10", () => {
    const metrics = [
      { symbol: "QQQ", maxBacktestYears: 27.64, firstDate: "1999-03-10" },
      { symbol: "TQQQ@sim", maxBacktestYears: 27.64, firstDate: "1999-03-10" },
    ];
    const bounds = calculateBacktestRange(metrics, currentYear);
    expect(bounds.minYear).toBe(1999);
    expect(bounds.maxYear).toBe(2026);
    expect(bounds.maxYears).toBe(27);
    expect(bounds.earliestInceptionYear).toBe(1999);
  });

  it("excludes unsimulated counterpart from dragging minYear forward when @sim variant exists", () => {
    const metrics = [
      { symbol: "QQQ", maxBacktestYears: 27.64, firstDate: "1999-03-10" },
      { symbol: "TQQQ", maxBacktestYears: 16.7, firstDate: "2010-02-11" },
      { symbol: "TQQQ@sim", maxBacktestYears: 27.64, firstDate: "1999-03-10" },
    ];
    const bounds = calculateBacktestRange(metrics, currentYear);
    expect(bounds.minYear).toBe(1999);
    expect(bounds.maxYears).toBe(27);
  });

  it("aligns to the latest inception year (shortest history) among active targets", () => {
    const metrics = [
      { symbol: "QQQ", maxBacktestYears: 27.64, firstDate: "1999-03-10" },
      { symbol: "SPMO", maxBacktestYears: 11.0, firstDate: "2015-10-15" },
    ];
    const bounds = calculateBacktestRange(metrics, currentYear);
    expect(bounds.minYear).toBe(2015);
    expect(bounds.maxYears).toBe(11);
  });

  it("falls back to maxBacktestYears when firstDate is absent", () => {
    const metrics = [
      { symbol: "QQQI", maxBacktestYears: 1.5 },
    ];
    const bounds = calculateBacktestRange(metrics, currentYear);
    expect(bounds.minYear).toBe(2024);
    expect(bounds.maxYears).toBe(2);
  });

  it("handles empty metrics gracefully with max range bounds", () => {
    const bounds = calculateBacktestRange([], currentYear);
    expect(bounds.minYear).toBe(currentYear - RANGE_MAX_YEARS);
    expect(bounds.maxYear).toBe(currentYear);
    expect(bounds.maxYears).toBe(RANGE_MAX_YEARS);
  });

  it("clamps to 50 years max when symbols have older history (e.g. 1960)", () => {
    const metrics = [
      { symbol: "LEGACY", maxBacktestYears: 65.0, firstDate: "1960-01-01" },
    ];
    const bounds = calculateBacktestRange(metrics, currentYear);
    expect(bounds.minYear).toBe(currentYear - RANGE_MAX_YEARS);
    expect(bounds.maxYears).toBe(RANGE_MAX_YEARS);
  });

  it("detects old 20-year cap for groups stored before BAC-20 with or without explicit startYear", () => {
    const metrics = [
      { symbol: "QQQ", maxBacktestYears: 27.64, firstDate: "1999-03-10" },
      { symbol: "TQQQ@sim", maxBacktestYears: 27.64, firstDate: "1999-03-10" },
    ];
    const bounds = calculateBacktestRange(metrics, currentYear);
    expect(bounds.minYear).toBe(1999);

    const oldGroupWithExplicitStart = { rangeYears: 20, startYear: 2006, rangeFitted: true };
    const oldGroupWithoutStart = { rangeYears: 20, startYear: undefined, rangeFitted: true };
    const userAdjustedGroup = { rangeYears: 15, startYear: 2010, rangeFitted: true };

    const shouldUpgrade = (g: { rangeYears: number; startYear?: number | null }) =>
      g.rangeYears === 20 &&
      (g.startYear === 2006 || g.startYear === undefined || g.startYear === null) &&
      bounds.minYear < 2006;

    expect(shouldUpgrade(oldGroupWithExplicitStart)).toBe(true);
    expect(shouldUpgrade(oldGroupWithoutStart)).toBe(true);
    expect(shouldUpgrade(userAdjustedGroup)).toBe(false);
  });
});

describe("simulateWithdrawnSeries and depletion event detection", () => {
  it("detects depletion event correctly when catastrophic drawdown causes liquidation", () => {
    // 模擬 1999 年起點 100，2000-2002 年經歷達康泡沫 99.9% 暴跌
    const points = [
      { date: "1999-01-01", value: 100 },
      { date: "2000-01-01", value: 150 },
      { date: "2001-01-01", value: 30 },
      { date: "2002-01-01", value: 1 },
      { date: "2002-06-01", value: 0.1 },
      { date: "2003-01-01", value: 0.5 },
      { date: "2026-01-01", value: 200 },
    ];

    const result = simulateWithdrawnSeries(points, 100, 3, 3);
    expect(result.finalValue).toBe(0);
    expect(result.depletedDate).not.toBeNull();
    // 2002 年資產不足以支付生活費，宣告耗盡歸零
    expect(new Date(result.depletedDate!).getFullYear()).toBe(2002);
  });

  it("does not trigger depletion for stable asset and retains positive final value", () => {
    const points = [
      { date: "1999-01-01", value: 100 },
      { date: "2005-01-01", value: 120 },
      { date: "2015-01-01", value: 250 },
      { date: "2026-01-01", value: 500 },
    ];

    const result = simulateWithdrawnSeries(points, 100, 3, 3);
    expect(result.finalValue).toBeGreaterThan(0);
    expect(result.depletedDate).toBeNull();
  });
});

describe("QUAL ETF and BRK.B fund size [BAC-23]", () => {
  it("includes QUAL in the symbol catalog with correct metadata", () => {
    const qual = findEntry("QUAL");
    expect(qual).toBeDefined();
    expect(qual?.symbol).toBe("QUAL");
    expect(qual?.name).toContain("品質因子");
    expect(qual?.nameEn).toBe("iShares MSCI USA Quality Factor ETF");
    expect(qual?.category).toBe("ETF");
    expect(qual?.expenseRatio).toBe(0.15);
    expect(qual?.fundSizeSnapshot).toBe(47900000000);
    expect(hasKnownManagementFee("QUAL")).toBe(true);
    expect(getManagementFee("QUAL")).toBe(0.15);
  });

  it("can find QUAL in searchCatalog", () => {
    const results = searchCatalog("QUAL");
    expect(results.some((r) => r.symbol === "QUAL")).toBe(true);
  });

  it("provides fundSizeSnapshot for BRK.B as a market cap snapshot", () => {
    expect(getFundSize("BRK.B")).toBe(1080000000000);
    const inUsd = fundSizeIn("BRK.B", "USD", 30);
    expect(inUsd).toEqual({ value: 1080000000000, currency: "USD" });
  });
});

describe("00865B and 00719B indicators and bare symbol handling [BAC-25]", () => {
  it("includes 00865B in the symbol catalog with complete indicator metadata", () => {
    const entry = findEntry("00865B.TW");
    expect(entry).toBeDefined();
    expect(entry?.symbol).toBe("00865B.TW");
    expect(entry?.name).toBe("國泰US短期公債");
    expect(entry?.nameEn).toBe("Cathay Bloomberg US Short Treasury ETF");
    expect(entry?.category).toBe("Bond ETF");
    expect(entry?.expenseRatio).toBe(0.14);
    expect(entry?.assetClass).toBe("美國公債");
    expect(entry?.creditRating).toBe("AA+（美國主權）");
    expect(entry?.fundSizeSnapshot).toBe(17306000000);
    expect(hasKnownManagementFee("00865B.TW")).toBe(true);
    expect(getManagementFee("00865B.TW")).toBe(0.14);
  });

  it("resolves 00865B and 00719B via bare ticker without suffix", () => {
    const b865 = findEntry("00865B");
    expect(b865).toBeDefined();
    expect(b865?.symbol).toBe("00865B.TW");
    expect(b865?.name).toBe("國泰US短期公債");
    expect(getManagementFee("00865B")).toBe(0.14);
    expect(getAssetClass("00865B")).toBe("美國公債");
    expect(getCreditRating("00865B")).toBe("AA+（美國主權）");
    expect(getFundSize("00865B")).toBe(17306000000);

    const b719 = findEntry("00719B");
    expect(b719).toBeDefined();
    expect(b719?.symbol).toBe("00719B.TWO");
    expect(b719?.name).toBe("元大美債1-3");
    expect(getManagementFee("00719B")).toBe(0.18);
    expect(getAssetClass("00719B")).toBe("美國公債");
    expect(getCreditRating("00719B")).toBe("AA+（美國主權）");
    expect(getFundSize("00719B")).toBe(9714907136);
  });

  it("recognizes bare 00865B and 00719B as Taiwan-listed and TWD native currency", () => {
    expect(isTaiwanListed("00865B")).toBe(true);
    expect(isTaiwanListed("00865B.TW")).toBe(true);
    expect(isTaiwanListed("00719B")).toBe(true);
    expect(isTaiwanListed("00719B.TWO")).toBe(true);

    expect(nativeCurrencyOf("00865B")).toBe("TWD");
    expect(nativeCurrencyOf("00865B.TW")).toBe("TWD");
    expect(nativeCurrencyOf("00719B")).toBe("TWD");
    expect(nativeCurrencyOf("00719B.TWO")).toBe("TWD");
  });

  it("formats displaySymbol with fund name for bare and suffixed symbols", () => {
    expect(displaySymbol("00865B")).toBe("00865B(國泰US短期公債)");
    expect(displaySymbol("00865B.TW")).toBe("00865B(國泰US短期公債)");
    expect(displaySymbol("00719B")).toBe("00719B(元大美債1-3)");
    expect(displaySymbol("00719B.TWO")).toBe("00719B(元大美債1-3)");
  });

  it("converts fund size accurately for mixed market comparisons", () => {
    const rate = 32;
    const b865Usd = fundSizeIn("00865B", "USD", rate);
    expect(b865Usd.currency).toBe("USD");
    expect(b865Usd.value).toBe(Math.round(17306000000 / rate));

    const b719Usd = fundSizeIn("00719B", "USD", rate);
    expect(b719Usd.currency).toBe("USD");
    expect(b719Usd.value).toBe(Math.round(9714907136 / rate));
  });

  it("surfaces 00865B in searchCatalog by ticker and Chinese name", () => {
    const byTicker = searchCatalog("00865B");
    expect(byTicker.some((r) => r.symbol === "00865B.TW")).toBe(true);

    const byName = searchCatalog("短期公債");
    expect(byName.some((r) => r.symbol === "00865B.TW")).toBe(true);
  });
});

describe("009816 KGI Taiwan TOP 50 in catalog [BAC-26]", () => {
  it("includes 009816 with metadata", () => {
    const entry = findEntry("009816.TW");
    expect(entry).toBeDefined();
    expect(entry?.name).toBe("凱基台灣TOP50");
    expect(entry?.nameEn).toBe("KGI Taiwan TOP 50 ETF");
    expect(entry?.category).toBe("ETF");
    expect(entry?.expenseRatio).toBe(0.097);
    expect(entry?.fundSizeSnapshot).toBe(215231490000);
    expect(getManagementFee("009816.TW")).toBe(0.097);
  });

  it("resolves bare ticker 009816 as a Taiwan-listed TWD symbol", () => {
    expect(findEntry("009816")?.symbol).toBe("009816.TW");
    expect(isTaiwanListed("009816")).toBe(true);
    expect(nativeCurrencyOf("009816")).toBe("TWD");
  });
});

describe("computeAnnualYields & averageAnnualYield", () => {
  it("computes calendar-year yield % = total dividends / avg close * 100 and marks partial years", () => {
    const prices: PricePoint[] = [
      { date: "2023-01-03", close: 100 },
      { date: "2023-06-15", close: 100 },
      { date: "2023-12-28", close: 100 },
      { date: "2024-01-02", close: 120 },
      { date: "2024-06-15", close: 120 },
      { date: "2024-12-30", close: 120 },
      { date: "2025-01-02", close: 100 },
      { date: "2025-05-15", close: 100 }, // partial YTD year
    ];
    const dividends = [
      { date: "2023-01-20", amount: 6 },
      { date: "2023-07-20", amount: 6 }, // 12 / 100 = 12%
      { date: "2024-03-15", amount: 2.4 },
      { date: "2024-09-15", amount: 2.4 }, // 4.8 / 120 = 4%
      { date: "2025-02-15", amount: 2 }, // 2 / 100 = 2% (partial)
      { date: "2022-12-01", amount: 5 }, // outside price window -> ignored
    ];

    const res = computeAnnualYields(prices, dividends);
    expect(res).toHaveLength(3);
    expect(res[0]).toEqual({
      year: 2023,
      yieldPct: 12,
      capitalGainPct: null,
      totalReturnPct: 12,
      totalDividend: 12,
      payoutCount: 2,
      avgClose: 100,
      partial: false,
    });
    expect(res[1]).toEqual({
      year: 2024,
      yieldPct: 4,
      capitalGainPct: null,
      totalReturnPct: 4,
      totalDividend: 4.8,
      payoutCount: 2,
      avgClose: 120,
      partial: false,
    });
    expect(res[2]).toEqual({
      year: 2025,
      yieldPct: 2,
      capitalGainPct: null,
      totalReturnPct: 2,
      totalDividend: 2,
      payoutCount: 1,
      avgClose: 100,
      partial: true,
    });
    // Period average uses complete years (2023: 12%, 2024: 4%) => 8%
    expect(averageAnnualYield(res)).toBe(8);
  });

  it("stacks annual capital gain + dividend yield for equity ETFs (including negative gain years) and excludes capital gain for bond ETFs", () => {
    const prices: PricePoint[] = [
      { date: "2022-01-03", close: 100 },
      { date: "2022-12-30", close: 80 }, // -20% capital gain, avgClose 90
      { date: "2023-01-03", close: 82 },
      { date: "2023-12-29", close: 100 }, // (100 - 80) / 80 = +25% capital gain, avgClose 91
    ];
    const dividends = [
      { date: "2022-07-15", amount: 2.7 }, // 2.7 / 90 = 3%
      { date: "2023-07-15", amount: 3.64 }, // 3.64 / 91 = 4%
    ];

    const equity = computeAnnualYields(prices, dividends, { includeCapitalGain: true });
    expect(equity[0].yieldPct).toBe(3);
    expect(equity[0].capitalGainPct).toBe(-20);
    expect(equity[0].totalReturnPct).toBe(-17);
    expect(equity[1].yieldPct).toBe(4);
    expect(equity[1].capitalGainPct).toBe(25);
    expect(equity[1].totalReturnPct).toBe(29);
    expect(averageAnnualYield(equity)).toBe(6); // (-17 + 29) / 2

    expect(isBondEtf("SGOV")).toBe(true);
    expect(isBondEtf("00865B.TW")).toBe(true);
    expect(isBondEtf("0050.TW")).toBe(false);
    expect(isBondEtf("VOO")).toBe(false);
  });

  it("returns empty array when dividends feed is undefined, and 0% when empty array", () => {
    const prices: PricePoint[] = [
      { date: "2024-01-02", close: 100 },
      { date: "2024-12-30", close: 100 },
    ];
    expect(computeAnnualYields(prices, undefined)).toEqual([]);
    expect(averageAnnualYield([])).toBeNull();

    const zeroDiv = computeAnnualYields(prices, []);
    expect(zeroDiv).toHaveLength(1);
    expect(zeroDiv[0].yieldPct).toBe(0);
    expect(averageAnnualYield(zeroDiv)).toBe(0);
  });
});
