import { describe, it, expect, vi, afterEach } from "vitest";
import { fetchDailyPrices } from "@/lib/marketData";

function yahooChartResponse(symbol: string) {
  const timestamp = [1700000000, 1700086400, 1700172800];
  const close = [100, 101, 102];
  return {
    chart: {
      result: [
        {
          meta: { symbol },
          timestamp,
          indicators: { quote: [{ close }] },
          events: {},
        },
      ],
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchDailyPrices underlying-fetch dedup", () => {
  it("coalesces concurrent requests for the same base ticker into one fetch", async () => {
    const calls: string[] = [];
    const fetchMock = vi.fn(async (url: string) => {
      calls.push(url);
      return {
        ok: true,
        json: async () => yahooChartResponse("TQQQ"),
      } as Response;
    });
    vi.stubGlobal("fetch", fetchMock);

    // Two different @alo ratios of the same base ticker, fetched concurrently —
    // this is exactly the "compare several allocation variants at once" case.
    const [a, b] = await Promise.all([
      fetchDailyPrices("TQQQ@alo(60:40)", 1),
      fetchDailyPrices("TQQQ@alo(80:20)", 1),
    ]);

    expect(a.symbol).toBe("TQQQ@alo(60:40)");
    expect(b.symbol).toBe("TQQQ@alo(80:20)");

    const underlyingCalls = calls.filter((u) => u.includes("/TQQQ?"));
    expect(underlyingCalls.length).toBe(1);
  });

  it("fetches again for a later, non-concurrent request", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => yahooChartResponse("TQQQ"),
    } as Response));
    vi.stubGlobal("fetch", fetchMock);

    await fetchDailyPrices("TQQQ@alo(60:40)", 1);
    await fetchDailyPrices("TQQQ@alo(80:20)", 1);

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("00663L.TW 2025 1:7 split adjustment workaround", () => {
  it("divides all pre-2025-06-02 closes (including early <50 prices) by 7 when unadjusted", async () => {
    const bars: [string, number][] = [
      ["2016-07-01", 20],
      ["2024-12-31", 219.2],
      ["2025-05-29", 175.4],
      ["2025-06-02", 23.98],
      ["2025-12-31", 47.37],
    ];
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        chart: {
          result: [
            {
              meta: { symbol: "00663L.TW" },
              timestamp: bars.map(([d]) => Math.floor(Date.parse(`${d}T00:00:00Z`) / 1000)),
              indicators: { quote: [{ close: bars.map(([, c]) => c) }] },
              events: {},
            },
          ],
        },
      }),
    } as Response));
    vi.stubGlobal("fetch", fetchMock);

    const series = await fetchDailyPrices("00663L.TW", 15);
    const byDate = new Map(series.prices.map((p) => [p.date, p.close]));

    expect(byDate.get("2016-07-01")).toBeCloseTo(20 / 7, 4);
    expect(byDate.get("2024-12-31")).toBeCloseTo(219.2 / 7, 4);
    expect(byDate.get("2025-05-29")).toBeCloseTo(175.4 / 7, 4);
    expect(byDate.get("2025-06-02")).toBeCloseTo(23.98, 4);
    expect(byDate.get("2025-12-31")).toBeCloseTo(47.37, 4);
  });

  it("is a no-op if Yahoo Finance already returns split-adjusted pre-2025-06-02 prices", async () => {
    const bars: [string, number][] = [
      ["2024-12-31", 31.31],
      ["2025-05-29", 25.06],
      ["2025-06-02", 23.98],
      ["2025-12-31", 47.37],
    ];
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        chart: {
          result: [
            {
              meta: { symbol: "00663L.TW" },
              timestamp: bars.map(([d]) => Math.floor(Date.parse(`${d}T00:00:00Z`) / 1000)),
              indicators: { quote: [{ close: bars.map(([, c]) => c) }] },
              events: {},
            },
          ],
        },
      }),
    } as Response));
    vi.stubGlobal("fetch", fetchMock);

    const series = await fetchDailyPrices("00663L.TW", 5);
    const byDate = new Map(series.prices.map((p) => [p.date, p.close]));

    expect(byDate.get("2024-12-31")).toBeCloseTo(31.31, 4);
    expect(byDate.get("2025-05-29")).toBeCloseTo(25.06, 4);
    expect(byDate.get("2025-12-31")).toBeCloseTo(47.37, 4);
  });

  it("extracts firstTradeDate from Yahoo meta without needing a second full-history fetch", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        chart: {
          result: [
            {
              meta: {
                symbol: "SPY",
                firstTradeDate: Math.floor(Date.parse("1993-01-29T00:00:00Z") / 1000),
              },
              timestamp: [
                Math.floor(Date.parse("2025-01-02T00:00:00Z") / 1000),
                Math.floor(Date.parse("2026-01-02T00:00:00Z") / 1000),
              ],
              indicators: { quote: [{ close: [580, 620] }] },
              events: {},
            },
          ],
        },
      }),
    } as Response));
    vi.stubGlobal("fetch", fetchMock);

    const series = await fetchDailyPrices("SPY", 5);
    expect(series.firstTradeDate).toBe("1993-01-29");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
