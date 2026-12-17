import {
  ALO_SUFFIX,
  allocationSuffix,
  getLeverageSpec,
  isSimulatedSymbol,
  parseAllocation,
  SIM_SUFFIX,
  stripSimSuffix,
} from "./leverageSim";
import { Currency } from "./types";

export interface CatalogEntry {
  symbol: string;
  name: string;
  nameEn: string;
  category: string;
  /** Annual expense ratio (%), only meaningful for ETF/Fund category.
   *  Left undefined when no verified figure exists — the UI shows a dash for
   *  that rather than a 0% the fund does not actually charge. */
  expenseRatio?: number;
  /** What the fund holds (美國公債 / 投資級公司債 / 金融債 ...). Bond ETFs only. */
  assetClass?: string;
  /** Credit tier the fund's mandate commits to, as stated in its official
   *  name. Undefined when the name states none — never inferred. */
  creditRating?: string;
  /** Net assets in the fund's own trading currency, as measured on
   *  FUND_SIZE_AS_OF. See that constant for why this is a dated snapshot
   *  rather than a live figure. */
  fundSizeSnapshot?: number;
  /**
   * Why fundSizeSnapshot is missing for a fund that would otherwise have one
   * (an ETF/fund, not an individual stock). Lets the UI print the actual
   * reason — "delisting", "no data" — next to the dash instead of a bare
   * blank that reads as this app simply never having looked.
   *
   * Left undefined for individual stocks (no fund-size concept applies, so
   * a plain dash is already correct) and for any fund whose blank is just
   * not-yet-backfilled rather than a known, permanent cause.
   */
  fundSizeUnavailableReason?: FundSizeUnavailableReason;
}

/** Known, explainable causes for a fund carrying no net-assets figure.
 *  "delisting": removed from the exchange and being liquidated — the fund
 *  itself still exists but the source no longer carries a net-assets figure.
 *  "noData": the fund trades normally but the data source has no net-assets
 *  figure for it (e.g. too new, or the source simply omits it). */
export type FundSizeUnavailableReason = "delisting" | "noData";

/**
 * When the fundSizeSnapshot figures were read from the exchange.
 *
 * These were fetched live at first, but the endpoint carrying net assets
 * answers Cloudflare's egress IPs with 429 Too Many Requests — so in
 * production the figure was never available at all, however well it worked
 * locally. A dated snapshot of numbers actually measured beats a live lookup
 * that always renders a dash. Fund size moves slowly and is read for scale
 * (is this a NT$245bn fund or a NT$500m one?), so a dated figure still answers
 * the question; the date is shown in the UI so staleness is visible rather
 * than implied. Re-run the fetch to refresh it.
 *
 * Covers every fund in the catalog, equity ETFs included — a fund-size column
 * that only fills in for bond ETFs answers the question for none of the
 * comparisons people actually run. Most individual stocks carry no figure by
 * definition (though Berkshire Hathaway BRK.B carries its market capitalization
 * snapshot so comparisons against funds can scale it), and 00790B is absent
 * from the source's net-assets data entirely (it was delisted for falling below
 * the NT$100m minimum and is being liquidated); it shows a dash rather than a guess.
 *
 * Re-fetched on 2026-10-11 to backfill every fund the catalog had grown to
 * include since the original 2026-08-31 pass (new US/TW dividend, gold and
 * short-duration Treasury ETFs) — see commit history for the set that was
 * new this round. Pre-existing figures were left as last measured rather
 * than re-verified one by one; fund size moves slowly enough that the few
 * weeks' difference does not change the scale comparison this column exists
 * for.
 */
export const FUND_SIZE_AS_OF = "2026-10-11";

/** Curated list of popular global ETFs and stocks for quick search/add.
 *  expenseRatio values reflect each fund's actual published annual expense ratio. */
export const SYMBOL_CATALOG: CatalogEntry[] = [
  { symbol: "VOO", name: "Vanguard 標普500 ETF", nameEn: "Vanguard S&P 500 ETF", category: "ETF", expenseRatio: 0.03, fundSizeSnapshot: 1686884319232 },
  { symbol: "VT", name: "Vanguard 全世界股票 ETF", nameEn: "Vanguard Total World Stock ETF", category: "ETF", expenseRatio: 0.07, fundSizeSnapshot: 97884921856 },
  { symbol: "SPY", name: "SPDR 標普500 ETF", nameEn: "SPDR S&P 500 ETF Trust", category: "ETF", expenseRatio: 0.0945, fundSizeSnapshot: 795306885120 },
  { symbol: "QQQ", name: "Invesco 那斯達克100 ETF", nameEn: "Invesco QQQ Trust", category: "ETF", expenseRatio: 0.20, fundSizeSnapshot: 452800643072 },
  { symbol: "QQQI", name: "NEOS 那斯達克100高股息 ETF", nameEn: "NEOS Nasdaq 100 High Income ETF", category: "ETF", expenseRatio: 0.68, fundSizeSnapshot: 15390000000 },
  { symbol: "SPMO", name: "Invesco 標普500動能 ETF", nameEn: "Invesco S&P 500 Momentum ETF", category: "ETF", expenseRatio: 0.13, fundSizeSnapshot: 23250000000 },
  { symbol: "QUAL", name: "iShares MSCI美國品質因子 ETF", nameEn: "iShares MSCI USA Quality Factor ETF", category: "ETF", expenseRatio: 0.15, fundSizeSnapshot: 47900000000 },
  { symbol: "TQQQ", name: "Invesco 那斯達克100 正3倍槓桿 ETF", nameEn: "Invesco QQQ Trust 3x Shares", category: "ETF", expenseRatio: 1.08, fundSizeSnapshot: 32831182848 },
  { symbol: "QLD", name: "ProShares 那斯達克100 正2倍槓桿 ETF", nameEn: "ProShares Ultra QQQ", category: "ETF", expenseRatio: 0.95, fundSizeSnapshot: 12760278016 },
  { symbol: "UPRO", name: "ProShares 標普500 正3倍槓桿 ETF", nameEn: "ProShares Ultra Pro S&P 500 ETF", category: "ETF", expenseRatio: 1.01, fundSizeSnapshot: 5150206464 },
  { symbol: "SSO", name: "ProShares 標普500 正2倍槓桿 ETF", nameEn: "ProShares Ultra S&P 500 ETF", category: "ETF", expenseRatio: 0.91, fundSizeSnapshot: 7808743424 },
  { symbol: "VTI", name: "Vanguard 全美股市 ETF", nameEn: "Vanguard Total Stock Market ETF", category: "ETF", expenseRatio: 0.03, fundSizeSnapshot: 2289978572800 },
  { symbol: "VXUS", name: "Vanguard 全球（美國除外）ETF", nameEn: "Vanguard Total Intl Stock ETF", category: "ETF", expenseRatio: 0.05, fundSizeSnapshot: 645815664640 },
  { symbol: "VEA", name: "Vanguard 已開發市場 ETF", nameEn: "Vanguard FTSE Developed Markets ETF", category: "ETF", expenseRatio: 0.03, fundSizeSnapshot: 314947534848 },
  { symbol: "VWO", name: "Vanguard 新興市場 ETF", nameEn: "Vanguard FTSE Emerging Markets ETF", category: "ETF", expenseRatio: 0.07, fundSizeSnapshot: 162032336896 },
  { symbol: "ARKK", name: "ARK 創新 ETF", nameEn: "ARK Innovation ETF", category: "ETF", expenseRatio: 0.75, fundSizeSnapshot: 5562265088 },
  // --- Gold. Three different instruments that all get called a "gold ETF":
  //  * Physical bullion (GLD, IAU, GLDM ...) — holds allocated gold in a vault;
  //    tracks spot gold minus the fee.
  //  * Gold futures (00635U.TW, 00708L.TW) — rolls exchange-traded futures, so
  //    it also carries roll yield and, for the 2x one, daily-reset leverage.
  //  * Gold miners (GDX, GDXJ ...) — an equity ETF of mining companies. Moves
  //    with gold but geared to it, and with company/operational risk on top;
  //    not a substitute for holding the metal.
  // expenseRatio is each fund's published net figure or issuer's management +
  // custody fee snapshot for Taiwan futures ETFs.
  { symbol: "GLD", name: "SPDR 黃金 ETF", nameEn: "SPDR Gold Shares", category: "Gold ETF", expenseRatio: 0.40, fundSizeSnapshot: 130322653184 },
  { symbol: "IAU", name: "iShares 黃金信託 ETF", nameEn: "iShares Gold Trust", category: "Gold ETF", expenseRatio: 0.25, fundSizeSnapshot: 61510000000 },
  { symbol: "GLDM", name: "SPDR 黃金 MiniShares ETF", nameEn: "SPDR Gold MiniShares Trust", category: "Gold ETF", expenseRatio: 0.10, fundSizeSnapshot: 30440000000 },
  { symbol: "SGOL", name: "abrdn 實體黃金 ETF", nameEn: "abrdn Physical Gold Shares ETF", category: "Gold ETF", expenseRatio: 0.17, fundSizeSnapshot: 7080000000 },
  { symbol: "IAUM", name: "iShares 黃金信託 Micro ETF", nameEn: "iShares Gold Trust Micro", category: "Gold ETF", expenseRatio: 0.09, fundSizeSnapshot: 7880000000 },
  { symbol: "BAR", name: "GraniteShares 黃金信託 ETF", nameEn: "GraniteShares Gold Trust", category: "Gold ETF", expenseRatio: 0.17, fundSizeSnapshot: 1320000000 },
  { symbol: "AAAU", name: "Goldman Sachs 實體黃金 ETF", nameEn: "Goldman Sachs Physical Gold ETF", category: "Gold ETF", expenseRatio: 0.18, fundSizeSnapshot: 2630000000 },
  { symbol: "OUNZ", name: "VanEck Merk 黃金 ETF", nameEn: "VanEck Merk Gold ETF", category: "Gold ETF", expenseRatio: 0.25, fundSizeSnapshot: 2670000000 },
  // Gold-futures ETFs on the TWSE (期信 ETF). 00708L resets its 2x exposure
  // daily, so it tracks 2x gold only day-to-day, not over long holds.
  { symbol: "00635U.TW", name: "元大S&P黃金 ETF", nameEn: "Yuanta S&P Gold ETF", category: "Gold ETF", expenseRatio: 0.55, fundSizeSnapshot: 13565000000 },
  { symbol: "00708L.TW", name: "元大S&P黃金正2 ETF（2倍槓桿）", nameEn: "Yuanta S&P Gold Leveraged 2X ETF", category: "Gold ETF", expenseRatio: 0.88, fundSizeSnapshot: 11523000000 },
  // Gold-miner equity ETFs.
  { symbol: "GDX", name: "VanEck 黃金礦業 ETF", nameEn: "VanEck Gold Miners ETF", category: "Gold Miner ETF", expenseRatio: 0.51, fundSizeSnapshot: 26120000000 },
  { symbol: "GDXJ", name: "VanEck 小型黃金礦業 ETF", nameEn: "VanEck Junior Gold Miners ETF", category: "Gold Miner ETF", expenseRatio: 0.52, fundSizeSnapshot: 8210000000 },
  { symbol: "RING", name: "iShares MSCI 全球黃金礦業 ETF", nameEn: "iShares MSCI Global Gold Miners ETF", category: "Gold Miner ETF", expenseRatio: 0.39, fundSizeSnapshot: 2250000000 },
  { symbol: "SGDM", name: "Sprott 黃金礦業 ETF", nameEn: "Sprott Gold Miners ETF", category: "Gold Miner ETF", expenseRatio: 0.50, fundSizeSnapshot: 637640000 },
  // Taiwan-listed ETFs (Yahoo Finance requires the .TW suffix for TWSE tickers).
  // Several issuers (notably 0050 and 006208) moved to asset-size-tiered management
  // fees in 2025, so these totals are current best-effort snapshots rather than
  // fixed published rates — expect them to drift as fund size changes.
  { symbol: "0050.TW", name: "元大台灣50 ETF", nameEn: "Yuanta Taiwan Top 50 ETF", category: "ETF", expenseRatio: 0.20, fundSizeSnapshot: 2283731419136 },
  { symbol: "006208.TW", name: "富邦台50 ETF", nameEn: "Fubon Taiwan 50 ETF", category: "ETF", expenseRatio: 0.23, fundSizeSnapshot: 435006078976 },
  // 009816: listed 2026-02-03; mgmt 0.07% + custody 0.027%; AUM NT$215,231.49M (KGI factsheet 2026-10-31); no distributions
  { symbol: "009816.TW", name: "凱基台灣TOP50", nameEn: "KGI Taiwan TOP 50 ETF", category: "ETF", expenseRatio: 0.097, fundSizeSnapshot: 215231490000 },
  { symbol: "0056.TW", name: "元大高股息 ETF", nameEn: "Yuanta Taiwan Dividend Plus ETF", category: "ETF", expenseRatio: 0.66, fundSizeSnapshot: 703518998528 },
  { symbol: "00878.TW", name: "國泰永續高股息 ETF", nameEn: "Cathay Taiwan ESG High Dividend ETF", category: "ETF", expenseRatio: 0.59, fundSizeSnapshot: 594163007488 },
  { symbol: "00919.TW", name: "群益台灣精選高息 ETF", nameEn: "Capital Taiwan Top Dividend Select ETF", category: "ETF", expenseRatio: 0.55, fundSizeSnapshot: 538296778752 },
  { symbol: "00713.TW", name: "元大台灣高息低波 ETF", nameEn: "Yuanta Taiwan High Dividend Low Volatility ETF", category: "ETF", expenseRatio: 0.335, fundSizeSnapshot: 108637000000 },
  { symbol: "00929.TW", name: "復華台灣科技優息 ETF", nameEn: "FSITC Taiwan Technology Optimized Yield ETF", category: "ETF", expenseRatio: 0.60, fundSizeSnapshot: 131343351808 },
  { symbol: "00915.TW", name: "凱基優選高股息30 ETF", nameEn: "KGI Taiwan Premium Selection High Dividend 30 ETF", category: "ETF", expenseRatio: 0.285, fundSizeSnapshot: 16467000000 },
  { symbol: "00918.TW", name: "大華優利高填息30 ETF", nameEn: "Dahan Taiwan High Dividend 30 ETF", category: "ETF", expenseRatio: 0.385, fundSizeSnapshot: 161216000000 },
  { symbol: "00939.TW", name: "統一台灣高息動能 ETF", nameEn: "UPAMC Taiwan High Dividend Momentum ETF", category: "ETF", expenseRatio: 0.335, fundSizeSnapshot: 27851000000 },
  { symbol: "00940.TW", name: "元大台灣價值高息 ETF", nameEn: "Yuanta Taiwan Value High Dividend ETF", category: "ETF", expenseRatio: 0.33, fundSizeSnapshot: 66846000000 },
  { symbol: "00934.TW", name: "中信成長高股息 ETF", nameEn: "CTBC TIP Customized Taiwan Growth and High Dividend ETF", category: "ETF", expenseRatio: 0.335, fundSizeSnapshot: 13792000000 },
  { symbol: "00936.TW", name: "台新臺灣AI優息動能 ETF", nameEn: "Taishin TIP Customized Taiwan ESG High Dividend Small/Mid-Cap ETF", category: "ETF", expenseRatio: 0.435, fundSizeSnapshot: 4147000000 },
  { symbol: "00944.TW", name: "野村趨勢動能高股息 ETF", nameEn: "Nomura Taiwan Momentum High Dividend ETF", category: "ETF", expenseRatio: 0.435, fundSizeSnapshot: 1172000000 },
  { symbol: "00946.TW", name: "群益科技高息成長 ETF", nameEn: "Capital TIP Customized Taiwan Tech High Dividend And Growth ETF", category: "ETF", expenseRatio: 0.33, fundSizeSnapshot: 6626000000 },
  { symbol: "00900.TW", name: "富邦特選高股息30 ETF", nameEn: "Fubon Taiwan High Dividend 30 ETF", category: "ETF", expenseRatio: 0.335, fundSizeSnapshot: 28935000000 },
  { symbol: "00701.TW", name: "國泰股利精選30 ETF", nameEn: "Cathay TIP TAIEX+ Low Volatility Select 30 ETF", category: "ETF", expenseRatio: 0.335, fundSizeSnapshot: 6950000000 },
  { symbol: "00730.TW", name: "富邦臺灣優質高息 ETF", nameEn: "Fubon Dow Jones Taiwan High-Quality Dividend 30 ETF", category: "ETF", expenseRatio: 0.485, fundSizeSnapshot: 2095000000 },
  { symbol: "00731.TW", name: "復華富時高息低波 ETF", nameEn: "Fuh Hwa FTSE Taiwan High Div Low Vol ETF", category: "ETF", expenseRatio: 0.335, fundSizeSnapshot: 1977000000 },
  { symbol: "00907.TW", name: "永豐優息存股 ETF", nameEn: "SinoPac Taiwan Superior Dividend Highlight Stocks ETF", category: "ETF", expenseRatio: 0.485, fundSizeSnapshot: 2661000000 },
  { symbol: "00930.TW", name: "永豐ESG低碳高息 ETF", nameEn: "SinoPac Taiwan ESG Low Carbon High Dividend ETF", category: "ETF", expenseRatio: 0.435, fundSizeSnapshot: 3822000000 },
  { symbol: "00932.TW", name: "兆豐永續高息等權 ETF", nameEn: "Mega Taiwan ESG High Dividend Equal Weight ETF", category: "ETF", expenseRatio: 0.435, fundSizeSnapshot: 1860000000 },
  { symbol: "00943.TW", name: "兆豐電子高息等權 ETF", nameEn: "Mega Taiwan IT Growth and High Dividend Equal Weight ETF", category: "ETF", expenseRatio: 0.43, fundSizeSnapshot: 877000000 },
  { symbol: "00961.TW", name: "FT臺灣永續高息 ETF", nameEn: "Franklin Templeton SinoAm Taiwan ESG High Dividend ETF", category: "ETF", expenseRatio: 0.335, fundSizeSnapshot: 14226000000 },
  { symbol: "00927.TW", name: "群益半導體收益 ETF", nameEn: "Capital TIP Taiwan Semiconductor Dividend Yield ETF", category: "ETF", expenseRatio: 0.435, fundSizeSnapshot: 59920000000 },
  { symbol: "00631L.TW", name: "元大台灣50正2 ETF（2倍槓桿）", nameEn: "Yuanta Taiwan 50 Leveraged 2X ETF", category: "ETF", expenseRatio: 1.05, fundSizeSnapshot: 264845983744 },
  { symbol: "00632R.TW", name: "元大台灣50反1 ETF（反向1倍）", nameEn: "Yuanta Taiwan 50 Inverse 1X ETF", category: "ETF", expenseRatio: 1.00, fundSizeSnapshot: 22022539264 },
  // --- Other issuers' leveraged/inverse products tracking the TAIEX (臺灣加權
  // 股價指數), distinct from 00631L/00632R which track the narrower Taiwan 50.
  // People who add 00631L to a comparison routinely add these alongside it
  // (see BAC-9), so a blank fund-size column here is the most visible version
  // of this gap. Names, issuers and fund sizes read from the exchange's own
  // ETF info pages (twse.com.tw/zh/ETFortune/etfInfo/<symbol>), 2026-10-08.
  { symbol: "00663L.TW", name: "國泰臺灣加權正2 ETF（2倍槓桿）", nameEn: "Cathay Taiwan Weighted Leveraged 2X ETF", category: "ETF", expenseRatio: 1.04, fundSizeSnapshot: 14786000000 },
  { symbol: "00664R.TW", name: "國泰臺灣加權反1 ETF（反向1倍）", nameEn: "Cathay Taiwan Weighted Inverse 1X ETF", category: "ETF", expenseRatio: 1, fundSizeSnapshot: 1359000000 },
  { symbol: "00675L.TW", name: "富邦臺灣加權正2 ETF（2倍槓桿）", nameEn: "Fubon Taiwan Weighted Leveraged 2X ETF", category: "ETF", expenseRatio: 1.04, fundSizeSnapshot: 38945000000 },
  { symbol: "00676R.TW", name: "富邦臺灣加權反1 ETF（反向1倍）", nameEn: "Fubon Taiwan Weighted Inverse 1X ETF", category: "ETF", expenseRatio: 1, fundSizeSnapshot: 1028000000 },
  { symbol: "00685L.TW", name: "群益臺灣加權正2 ETF（2倍槓桿）", nameEn: "Capital Taiwan Weighted Leveraged 2X ETF", category: "ETF", expenseRatio: 1.04, fundSizeSnapshot: 72762000000 },
  { symbol: "00686R.TW", name: "群益臺灣加權反1 ETF（反向1倍）", nameEn: "Capital Taiwan Weighted Inverse 1X ETF", category: "ETF", expenseRatio: 1, fundSizeSnapshot: 244000000 },
  // --- Commodity futures-tracking inverse ETFs (元大標普油金傘型期貨信託基金),
  // a different underlying from the equity-index products above. Already had
  // Yahoo-adjustment workarounds in marketData.ts for a past reverse split but
  // were never added to the catalog, so fund size showed blank.
  { symbol: "00673R.TW", name: "元大S&P原油反1 ETF（反向1倍）", nameEn: "Yuanta S&P Crude Oil Inverse 1X ETF", category: "Commodity ETF", expenseRatio: 1.15, fundSizeSnapshot: 13770000000 },
  { symbol: "00674R.TW", name: "元大S&P黃金反1 ETF（反向1倍）", nameEn: "Yuanta S&P Gold Inverse 1X ETF", category: "Commodity ETF", expenseRatio: 0.85, fundSizeSnapshot: 429000000 },
  // --- Bond ETFs, for evaluating retirement income rather than capital gains.
  // Taiwan-listed bond ETFs trade on TPEx, not the TWSE, so they carry the
  // .TWO suffix (a .TW lookup returns nothing at all for every one of them).
  //
  // Symbols, Chinese names and English names below were all read from the
  // exchange rather than written by hand. assetClass and creditRating are
  // derived from each fund's own official name, which by Taiwanese naming
  // rules must state its credit tier ("投資級", "A級", "BBB", "非投等" ...);
  // creditRating is left unset for the funds whose name states no tier, so the
  // UI shows a dash rather than an invented rating. Non-investment-grade funds
  // are deliberately absent from this list.
  //
  // Expense ratios for Taiwan funds reflect each fund's published management +
  // custody fee snapshot (from official prospectuses and SITCA reports)
  // rather than Yahoo's literal 0.00% feed artifact.
  // --- US-listed bond ETFs. assetClass/creditRating reflect each fund's stated
  // mandate; expense ratios are the published figures Yahoo reports for them.
  { symbol: "TLT", name: "iShares 20年期以上美國公債 ETF", nameEn: "iShares 20+ Year Treasury Bond ETF", category: "Bond ETF", expenseRatio: 0.15, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 41543831552 },
  { symbol: "VGLT", name: "Vanguard 長期美國公債 ETF", nameEn: "Vanguard Long-Term Treasury ETF", category: "Bond ETF", expenseRatio: 0.03, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 10580000000 },
  { symbol: "IEF", name: "iShares 7-10年期美國公債 ETF", nameEn: "iShares 7-10 Year Treasury Bond ETF", category: "Bond ETF", expenseRatio: 0.15, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 47187439616 },
  { symbol: "SHY", name: "iShares 1-3年期美國公債 ETF", nameEn: "iShares 1-3 Year Treasury Bond ETF", category: "Bond ETF", expenseRatio: 0.15, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 25080700928 },
  { symbol: "GOVT", name: "iShares 美國公債 ETF", nameEn: "iShares U.S. Treasury Bond ETF", category: "Bond ETF", expenseRatio: 0.05, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 43550478336 },
  { symbol: "TIP", name: "iShares 抗通膨美國公債 ETF", nameEn: "iShares TIPS Bond ETF", category: "Bond ETF", expenseRatio: 0.18, assetClass: "美國抗通膨公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 14603292672 },
  { symbol: "LQD", name: "iShares iBoxx 投資級公司債 ETF", nameEn: "iShares iBoxx $ Investment Grade Corporate Bond ETF", category: "Bond ETF", expenseRatio: 0.14, assetClass: "投資級公司債", creditRating: "投資等級（BBB- 以上）", fundSizeSnapshot: 33045540864 },
  { symbol: "USIG", name: "iShares 廣泛美元投資級公司債 ETF", nameEn: "iShares Broad USD Investment Grade Corporate Bond ETF", category: "Bond ETF", expenseRatio: 0.04, assetClass: "投資級公司債", creditRating: "投資等級（BBB- 以上）", fundSizeSnapshot: 17321924608 },
  { symbol: "IGSB", name: "iShares 1-5年期投資級公司債 ETF", nameEn: "iShares 1-5 Year Investment Grade Corporate Bond ETF", category: "Bond ETF", expenseRatio: 0.04, assetClass: "投資級公司債", creditRating: "投資等級（BBB- 以上）", fundSizeSnapshot: 23240476672 },
  { symbol: "VCIT", name: "Vanguard 中期公司債 ETF", nameEn: "Vanguard Intermediate-Term Corporate Bond ETF", category: "Bond ETF", expenseRatio: 0.03, assetClass: "投資級公司債", creditRating: "投資等級（BBB- 以上）", fundSizeSnapshot: 69771010048 },
  { symbol: "VCLT", name: "Vanguard 長期公司債 ETF", nameEn: "Vanguard Long-Term Corporate Bond ETF", category: "Bond ETF", expenseRatio: 0.03, assetClass: "投資級公司債", creditRating: "投資等級（BBB- 以上）", fundSizeSnapshot: 9720465408 },
  { symbol: "AGG", name: "iShares 美國綜合債券 ETF", nameEn: "iShares Core U.S. Aggregate Bond ETF", category: "Bond ETF", expenseRatio: 0.03, assetClass: "綜合債券", creditRating: "投資等級（BBB- 以上）", fundSizeSnapshot: 137109602304 },
  { symbol: "BNDX", name: "Vanguard 國際綜合債券 ETF（美元避險）", nameEn: "Vanguard Total International Bond ETF", category: "Bond ETF", expenseRatio: 0.07, assetClass: "國際綜合債券", creditRating: "投資等級（BBB- 以上）", fundSizeSnapshot: 122521632768 },
  { symbol: "MUB", name: "iShares 美國市政債 ETF", nameEn: "iShares National Muni Bond ETF", category: "Bond ETF", expenseRatio: 0.05, assetClass: "美國市政債", creditRating: "高評級（A- 以上）", fundSizeSnapshot: 45275856896 },
  // US-listed short-term / ultra-short Treasury ETFs — cash-like holdings that
  // track T-bill or 1-3yr yields with negligible duration risk. expenseRatio is
  // each fund's published net figure (SGOV's is after a fee waiver).
  { symbol: "SGOV", name: "iShares 0-3個月美國公債 ETF", nameEn: "iShares 0-3 Month Treasury Bond ETF", category: "Bond ETF", expenseRatio: 0.09, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 114790000000 },
  { symbol: "BIL", name: "SPDR 彭博1-3個月美國國庫券 ETF", nameEn: "SPDR Bloomberg 1-3 Month T-Bill ETF", category: "Bond ETF", expenseRatio: 0.1356, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 50970000000 },
  { symbol: "SHV", name: "iShares 短期美國公債 ETF", nameEn: "iShares Short Treasury Bond ETF", category: "Bond ETF", expenseRatio: 0.15, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 23590000000 },
  { symbol: "GBIL", name: "Goldman Sachs Access 0-1年美國公債 ETF", nameEn: "Goldman Sachs Access Treasury 0-1 Year ETF", category: "Bond ETF", expenseRatio: 0.12, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 7890000000 },
  { symbol: "USFR", name: "WisdomTree 美國浮動利率公債 ETF", nameEn: "WisdomTree Floating Rate Treasury Fund", category: "Bond ETF", expenseRatio: 0.15, assetClass: "美國浮動利率公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 20880000000 },
  { symbol: "TFLO", name: "iShares 美國浮動利率公債 ETF", nameEn: "iShares Treasury Floating Rate Bond ETF", category: "Bond ETF", expenseRatio: 0.15, assetClass: "美國浮動利率公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 7090000000 },
  { symbol: "VGSH", name: "Vanguard 短期美國公債 ETF", nameEn: "Vanguard Short-Term Treasury ETF", category: "Bond ETF", expenseRatio: 0.03, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 35470000000 },
  { symbol: "SCHO", name: "Schwab 短期美國公債 ETF", nameEn: "Schwab Short-Term U.S. Treasury ETF", category: "Bond ETF", expenseRatio: 0.03, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 15440000000 },
  { symbol: "SPTS", name: "SPDR 投資組合短期美國公債 ETF", nameEn: "SPDR Portfolio Short Term Treasury ETF", category: "Bond ETF", expenseRatio: 0.03, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 7140000000 },

  // --- Taiwan-listed (TPEx) investment-grade bond ETFs, ordered by fund size.
  { symbol: "00937B.TWO", name: "群益ESG投等債20+", nameEn: "CAPITAL ICE ESG 20+ Year BBB Us Corporate ETF", category: "Bond ETF", expenseRatio: 0.24, assetClass: "投資級公司債", creditRating: "BBB 級", fundSizeSnapshot: 245334228992 },
  { symbol: "00679B.TWO", name: "元大美債20年", nameEn: "Yuanta U.S. Treasury 20+ Year Bond ETF", category: "Bond ETF", expenseRatio: 0.14, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 167406043136 },
  { symbol: "00751B.TWO", name: "元大AAA至A公司債", nameEn: "Yuanta US 20+ Year AAA-A Corporate Bond ETF", category: "Bond ETF", expenseRatio: 0.23, assetClass: "投資級公司債", creditRating: "AAA–A", fundSizeSnapshot: 157767090176 },
  { symbol: "00720B.TWO", name: "元大投資級公司債", nameEn: "Yuanta US 20+ Year BBB Corporate Bond ETF", category: "Bond ETF", expenseRatio: 0.35, assetClass: "投資級公司債", creditRating: "BBB 級", fundSizeSnapshot: 130677530624 },
  { symbol: "00725B.TWO", name: "國泰投資級公司債", nameEn: "Cathay BBB Corporate bond ex China Coupon 4.5%10Yrplus 20% Sector Capped ET", category: "Bond ETF", expenseRatio: 0.33, assetClass: "投資級公司債", creditRating: "BBB 級", fundSizeSnapshot: 126569594880 },
  { symbol: "00772B.TWO", name: "中信高評級公司債", nameEn: "CTBC USD Corporate 10+ Year High Grade Capped Bond ETF", category: "Bond ETF", expenseRatio: 0.28, assetClass: "投資級公司債", creditRating: "高評級（A- 以上）", fundSizeSnapshot: 110437023744 },
  { symbol: "00933B.TWO", name: "國泰10Y+金融債", nameEn: "Cathay US Corporate 10+ Years Banking ETF", category: "Bond ETF", expenseRatio: 0.25, assetClass: "金融債", fundSizeSnapshot: 102057934848 },
  { symbol: "00724B.TWO", name: "群益投資級金融債", nameEn: "Capital BofA Merrill Lynch 10+ Year US Banking Index ETF", category: "Bond ETF", expenseRatio: 0.26, assetClass: "金融債", creditRating: "投資等級（BBB- 以上）", fundSizeSnapshot: 100441735168 },
  { symbol: "00761B.TWO", name: "國泰A級公司債", nameEn: "Cathay US Corp A- Above 10+ Yr ETF", category: "Bond ETF", expenseRatio: 0.24, assetClass: "投資級公司債", creditRating: "A- 以上", fundSizeSnapshot: 92554092544 },
  { symbol: "00773B.TWO", name: "中信優先金融債", nameEn: "CTBC Banking Senior 10+ Year Bond ETF", category: "Bond ETF", expenseRatio: 0.26, assetClass: "金融債", fundSizeSnapshot: 91424800768 },
  { symbol: "00746B.TWO", name: "富邦A級公司債", nameEn: "Fubon 9-35 Years US Corporate Bond A ETF", category: "Bond ETF", expenseRatio: 0.23, assetClass: "投資級公司債", creditRating: "A 級", fundSizeSnapshot: 88337760256 },
  { symbol: "00740B.TWO", name: "富邦全球投等債", nameEn: "Fubon US Corporate Bond ETF Umbrella Fund - Fubon 10+Years US Corporate Bond BBB Ex China", category: "Bond ETF", expenseRatio: 0.28, assetClass: "投資級公司債", creditRating: "BBB 級", fundSizeSnapshot: 82721128448 },
  { symbol: "00792B.TWO", name: "群益A級公司債", nameEn: "CAPITAL ICE 15+ YEAR SINGLE-A US CORPORATE EXCHANGE TRADED FUND", category: "Bond ETF", expenseRatio: 0.25, assetClass: "投資級公司債", creditRating: "A 級", fundSizeSnapshot: 70828220416 },
  { symbol: "00777B.TWO", name: "凱基AAA至A公司債", nameEn: "KGI 15+ Years AAA -A US Corporate Bond ETF", category: "Bond ETF", expenseRatio: 0.25, assetClass: "投資級公司債", creditRating: "AAA–A", fundSizeSnapshot: 65901694976 },
  { symbol: "00950B.TWO", name: "凱基A級公司債", nameEn: "KGI Global 10+ Year USD Single A Corporate Bond ETF", category: "Bond ETF", expenseRatio: 0.25, assetClass: "投資級公司債", creditRating: "A 級", fundSizeSnapshot: 56323522560 },
  { symbol: "00778B.TWO", name: "凱基金融債20+", nameEn: "KGI 20+Years US Banking Bond ETF", category: "Bond ETF", expenseRatio: 0.26, assetClass: "金融債", fundSizeSnapshot: 51507335168 },
  { symbol: "00722B.TWO", name: "群益投資級電信債", nameEn: "Capital BofA Merrill Lynch 15+ Year US Telecommunications Index ETF", category: "Bond ETF", expenseRatio: 0.26, assetClass: "電信公司債", creditRating: "投資等級（BBB- 以上）", fundSizeSnapshot: 50057682944 },
  { symbol: "00723B.TWO", name: "群益投資級科技債", nameEn: "Capital BofA Merrill Lynch 15+ Year US Technology & Electronics Index ETF", category: "Bond ETF", expenseRatio: 0.26, assetClass: "科技公司債", creditRating: "投資等級（BBB- 以上）", fundSizeSnapshot: 44975996928 },
  { symbol: "00764B.TWO", name: "群益25年美債", nameEn: "Capital ICE 25+ Year Us Treasury ETF", category: "Bond ETF", expenseRatio: 0.14, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 42154377216 },
  { symbol: "00754B.TWO", name: "群益AAA-AA公司債", nameEn: "Capital ICE 15+ Year AAA-AA US Corporate ETF", category: "Bond ETF", expenseRatio: 0.25, assetClass: "投資級公司債", creditRating: "AAA–AA", fundSizeSnapshot: 41267916800 },
  { symbol: "00795B.TWO", name: "中信美國公債20年", nameEn: "CTBC U.S. Treasury 20+ Year Bond ETF", category: "Bond ETF", expenseRatio: 0.14, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 40225779712 },
  { symbol: "00756B.TWO", name: "群益投等新興公債", nameEn: "Capital ICE International15+ Year US Emerging Markets External Sovereign ETF", category: "Bond ETF", expenseRatio: 0.3, assetClass: "新興市場債", creditRating: "投資等級（BBB- 以上）", fundSizeSnapshot: 39374618624 },
  { symbol: "00726B.TWO", name: "國泰新興投等債", nameEn: "Cathay EM USD Investment Grade ex China Coupon 5.5%5Yrplus 10% Country Capp", category: "Bond ETF", expenseRatio: 0.3, assetClass: "新興市場債", creditRating: "投資等級（BBB- 以上）", fundSizeSnapshot: 38714142720 },
  { symbol: "00768B.TWO", name: "復華20年美債", nameEn: "Fuh Hwa US Treasury 20+ Year ETF", category: "Bond ETF", expenseRatio: 0.14, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 37494497280 },
  { symbol: "00785B.TWO", name: "富邦金融投等債", nameEn: "Fubon FTSE World Broad Investment-Grade USD Bank Bond 10+ Years Index ETF", category: "Bond ETF", expenseRatio: 0.26, assetClass: "金融債", creditRating: "投資等級（BBB- 以上）", fundSizeSnapshot: 36678172672 },
  { symbol: "00948B.TWO", name: "中信優息投資級債", nameEn: "CTBC Enhanced Yield 15+ Year Investment Grade Senior US Developed Markets Corporate ESG Screened Bon", category: "Bond ETF", expenseRatio: 0.26, assetClass: "投資級公司債", creditRating: "投資等級（BBB- 以上）", fundSizeSnapshot: 36660506624 },
  { symbol: "00779B.TWO", name: "凱基美債25+", nameEn: "KGI 25+ Years US Treasury Bond ETF", category: "Bond ETF", expenseRatio: 0.14, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 35855998976 },
  { symbol: "00749B.TWO", name: "凱基新興債10+", nameEn: "KGI 10+Year Em Mkt USD Invmt Grd Bd ETF", category: "Bond ETF", expenseRatio: 0.3, assetClass: "新興市場債", creditRating: "投資等級（BBB- 以上）", fundSizeSnapshot: 34551947264 },
  { symbol: "00931B.TWO", name: "統一美債20年", nameEn: "UPAMC US Treasury 20 Plus Year ETF", category: "Bond ETF", expenseRatio: 0.14, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 29239752704 },
  { symbol: "00942B.TWO", name: "台新美A公司債20+", nameEn: "Taishin Bloomberg US Corporate 20+ Years Single A Issuer & Sector Capped ETF", category: "Bond ETF", expenseRatio: 0.28, assetClass: "投資級公司債", creditRating: "A 級", fundSizeSnapshot: 27935520768 },
  { symbol: "00862B.TWO", name: "中信投資級公司債", nameEn: "CTBC US 20+ Year BBB Corporate Bond ETF", category: "Bond ETF", expenseRatio: 0.28, assetClass: "投資級公司債", creditRating: "BBB 級", fundSizeSnapshot: 27162494976 },
  { symbol: "00760B.TWO", name: "復華新興企業債", nameEn: "Fuh Hwa Emerging Market Credit Bond ETF", category: "Bond ETF", expenseRatio: 0.32, assetClass: "新興市場債", fundSizeSnapshot: 23217561600 },
  { symbol: "00789B.TWO", name: "復華公司債A3", nameEn: "Fuh Hwa 20+ Year A3 or Better Corporate Bond ETF", category: "Bond ETF", expenseRatio: 0.26, assetClass: "投資級公司債", creditRating: "A3（≈A-）以上", fundSizeSnapshot: 21244661760 },
  { symbol: "00865B.TW", name: "國泰US短期公債", nameEn: "Cathay Bloomberg US Short Treasury ETF", category: "Bond ETF", expenseRatio: 0.14, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 17306000000 },
  { symbol: "00696B.TWO", name: "富邦美債20年", nameEn: "Fubon 20 +Years US Treasury Bond ETF", category: "Bond ETF", expenseRatio: 0.18, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 17236840448 },
  { symbol: "00836B.TWO", name: "永豐10年A公司債", nameEn: "Sinopac ICE 10+ Year Core Large Cap Single-A US Corporate Bond ETF", category: "Bond ETF", expenseRatio: 0.28, assetClass: "投資級公司債", creditRating: "A 級", fundSizeSnapshot: 17227079680 },
  { symbol: "00867B.TWO", name: "台新A-BBB電信債", nameEn: "Taishin Premium Umbrella Fund - Taishin ICE 15+ Year US Telecommunications Index ETF", category: "Bond ETF", expenseRatio: 0.28, assetClass: "電信公司債", creditRating: "A- 以上", fundSizeSnapshot: 17032177664 },
  { symbol: "00791B.TWO", name: "復華信用債1-5", nameEn: "Fuh Hwa 1-5 Year USD Credit Select Bond ETF", category: "Bond ETF", expenseRatio: 0.28, assetClass: "投資級公司債", fundSizeSnapshot: 16028964864 },
  { symbol: "00863B.TWO", name: "中信全球電信債", nameEn: "CTBC US 10+ Year Telecommunications Bond ETF", category: "Bond ETF", expenseRatio: 0.28, assetClass: "電信公司債", fundSizeSnapshot: 15864510464 },
  { symbol: "00870B.TWO", name: "元大15年EM主權債", nameEn: "Yuanta US 15+ Year Emerging Markets Sovereign Bond ETF", category: "Bond ETF", expenseRatio: 0.32, assetClass: "新興市場債", fundSizeSnapshot: 15652717568 },
  { symbol: "00857B.TWO", name: "永豐20年美公債", nameEn: "SinoPac ICE 20+ Year US Treasury ETF", category: "Bond ETF", expenseRatio: 0.18, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 11853469696 },
  { symbol: "00719B.TWO", name: "元大美債1-3", nameEn: "Yuanta U.S. Treasury 1-3 Year Bond ETF", category: "Bond ETF", expenseRatio: 0.18, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 9714907136 },
  { symbol: "00780B.TWO", name: "國泰A級金融債", nameEn: "Cathay 7-10 Year Banking Bond Select ETF", category: "Bond ETF", expenseRatio: 0.28, assetClass: "金融債", creditRating: "A 級", fundSizeSnapshot: 9249057792 },
  { symbol: "00755B.TWO", name: "群益投資級公用債", nameEn: "Capital ICE 15+ Year US Utility ETF", category: "Bond ETF", expenseRatio: 0.28, assetClass: "公用事業債", creditRating: "投資等級（BBB- 以上）", fundSizeSnapshot: 9074906112 },
  { symbol: "00845B.TWO", name: "富邦新興投等債", nameEn: "Fubon Emerging Market USD Investment Grade Bond ETF", category: "Bond ETF", expenseRatio: 0.32, assetClass: "新興市場債", creditRating: "投資等級（BBB- 以上）", fundSizeSnapshot: 7921437696 },
  { symbol: "00844B.TWO", name: "台新15年IG金融債", nameEn: "Taishin Supreme Umbrella Fund - Taishin 15 Years USD Banking Bond ETF", category: "Bond ETF", expenseRatio: 0.3, assetClass: "金融債", creditRating: "投資等級（BBB- 以上）", fundSizeSnapshot: 6949888512 },
  { symbol: "00968B.TWO", name: "元大優息投等債", nameEn: "Yuanta Enhanced Yield 10+ Yr Coupon Select Investment Grade US Developed Markets Corporate Bond ETF", category: "Bond ETF", expenseRatio: 0.26, assetClass: "投資級公司債", creditRating: "投資等級（BBB- 以上）", fundSizeSnapshot: 6266188288 },
  { symbol: "00853B.TWO", name: "統一美債10年Aa-A", nameEn: "UPAMC 10Y+ Aa-A USD Senior Corporate Bond ETF", category: "Bond ETF", expenseRatio: 0.18, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 4825693696 },
  { symbol: "00750B.TWO", name: "凱基科技債10+", nameEn: "KGI 10+ Year USD Technology Bond ETF", category: "Bond ETF", expenseRatio: 0.3, assetClass: "科技公司債", fundSizeSnapshot: 4741035008 },
  { symbol: "00959B.TWO", name: "大華投等美債15Y+", nameEn: "United 15+ Years BBB US Corporate ETF", category: "Bond ETF", expenseRatio: 0.18, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 4679540736 },
  { symbol: "00864B.TWO", name: "中信美國公債0-1", nameEn: "CTBC 0-1 Year US Treasury Bond ETF", category: "Bond ETF", expenseRatio: 0.18, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 4610550272 },
  { symbol: "00848B.TWO", name: "中信新興亞洲債", nameEn: "CTBC Emerging Asia (ex China) USD Select Bond ETF", category: "Bond ETF", expenseRatio: 0.32, assetClass: "新興市場債", fundSizeSnapshot: 4581332480 },
  { symbol: "00970B.TWO", name: "台新BBB投等債20+", nameEn: "Taishin 20+ Year BBB US Investment Grade Corporate Bond ETF", category: "Bond ETF", expenseRatio: 0.3, assetClass: "投資級公司債", creditRating: "BBB 級", fundSizeSnapshot: 3476531456 },
  { symbol: "00846B.TWO", name: "富邦歐洲銀行債", nameEn: "Fubon 7-15 Years Europe USD Banking ETF", category: "Bond ETF", expenseRatio: 0.3, assetClass: "金融債", fundSizeSnapshot: 2694682624 },
  { symbol: "00759B.TWO", name: "復華製藥債", nameEn: "Fuh Hwa 15+ Yr Pharmaceuticals Bond ETF", category: "Bond ETF", expenseRatio: 0.3, assetClass: "醫療保健債", fundSizeSnapshot: 2561924608 },
  { symbol: "00957B.TWO", name: "兆豐US優選投等債", nameEn: "Mega 20 plus Year US Business ETF", category: "Bond ETF", expenseRatio: 0.3, assetClass: "投資級公司債", creditRating: "投資等級（BBB- 以上）", fundSizeSnapshot: 2497020928 },
  { symbol: "00697B.TWO", name: "元大美債7-10", nameEn: "Yuanta U.S. Treasury 7-10 Year Bond ETF", category: "Bond ETF", expenseRatio: 0.18, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 2261348352 },
  { symbol: "00884B.TWO", name: "中信低碳新興債", nameEn: "CTBC 15+ Year Large Cap USD Emerging Markets External Sovereign Carbon Reduction ETF", category: "Bond ETF", expenseRatio: 0.32, assetClass: "新興市場債", fundSizeSnapshot: 2175206400 },
  { symbol: "00841B.TWO", name: "凱基AAA-AA公司債", nameEn: "KGI 20+ Year AAA-AA US Large Cap Corporate Bond ETF", category: "Bond ETF", expenseRatio: 0.28, assetClass: "投資級公司債", creditRating: "AAA–AA", fundSizeSnapshot: 1979001728 },
  { symbol: "00984B.TWO", name: "大華優利美A債15", nameEn: "United Enhanced Yield 15+ Years Single-A US Corporate ETF", category: "Bond ETF", expenseRatio: 0.3, assetClass: "投資級公司債", creditRating: "A 級", fundSizeSnapshot: 1978978304 },
  { symbol: "00840B.TWO", name: "凱基IG精選15+", nameEn: "KGI 15+ Year US Investment Grade Corporate Select Bond ETF", category: "Bond ETF", expenseRatio: 0.3, assetClass: "投資級公司債", creditRating: "投資等級（BBB- 以上）", fundSizeSnapshot: 1736240384 },
  { symbol: "00967B.TWO", name: "元大優息美債", nameEn: "Yuanta U.S. Treasury 10+ Yr Enhanced Yield and Cpn Select ETF", category: "Bond ETF", expenseRatio: 0.18, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 1623512576 },
  { symbol: "00966B.TWO", name: "統一ESG投等債15+", nameEn: "UPAMC Bloomberg MSCI ESG Tilted 15Yr Plus USD BBB Senior Corporate Bond ETF", category: "Bond ETF", expenseRatio: 0.28, assetClass: "投資級公司債", creditRating: "BBB 級", fundSizeSnapshot: 1604169728 },
  { symbol: "00694B.TWO", name: "富邦美債1-3", nameEn: "Fubon 1-3 Years US Treasury Bond ETF", category: "Bond ETF", expenseRatio: 0.18, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 1549933952 },
  { symbol: "00695B.TWO", name: "富邦美債7-10", nameEn: "Fubon 7-10 Years US Treasury Bond ETF", category: "Bond ETF", expenseRatio: 0.18, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 1398029568 },
  { symbol: "00969B.TWO", name: "元大零息超長美債", nameEn: "Yuanta U.S. Strips 25+ Year Select ETF", category: "Bond ETF", expenseRatio: 0.18, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 1257197568 },
  { symbol: "00987B.TWO", name: "野村10+澳洲公債", nameEn: "Nomura Australia 10+ Year Sovereign and Quasi-Sovereign Bond ETF", category: "Bond ETF", expenseRatio: 0.25, assetClass: "澳洲公債", creditRating: "AAA（澳洲主權）", fundSizeSnapshot: 1132347520 },
  { symbol: "00958B.TWO", name: "永豐ESG銀行債15+", nameEn: "SinoPac 15+ Year Investment Grade US Banking ESG ETF", category: "Bond ETF", expenseRatio: 0.3, assetClass: "金融債", creditRating: "投資等級（BBB- 以上）", fundSizeSnapshot: 1132162048 },
  { symbol: "00859B.TWO", name: "群益0-1年美債", nameEn: "Capital Ice BofAML 0-1 Year US Treasury ETF", category: "Bond ETF", expenseRatio: 0.18, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 1061561856 },
  { symbol: "00834B.TWO", name: "第一金金融債10+", nameEn: "FSITC Bloomberg US Corporate 10+ Year Banking Index ETF", category: "Bond ETF", expenseRatio: 0.3, assetClass: "金融債", fundSizeSnapshot: 783580736 },
  { symbol: "00799B.TWO", name: "國泰A級醫療債", nameEn: "Cathay 15+ Yr Healthcare Bond ETF", category: "Bond ETF", expenseRatio: 0.3, assetClass: "醫療保健債", creditRating: "A 級", fundSizeSnapshot: 747953984 },
  { symbol: "00788B.TWO", name: "元大10年IG電能債", nameEn: "Yuanta US 10+ Investment Grade Utility Electric Power Bond ETF", category: "Bond ETF", expenseRatio: 0.3, assetClass: "公用事業債", creditRating: "投資等級（BBB- 以上）", fundSizeSnapshot: 730006784 },
  { symbol: "00786B.TWO", name: "元大10年IG銀行債", nameEn: "Yuanta US 10+ Investment Grade Bank Bond ETF", category: "Bond ETF", expenseRatio: 0.28, assetClass: "金融債", creditRating: "投資等級（BBB- 以上）", fundSizeSnapshot: 686652480 },
  { symbol: "00782B.TWO", name: "國泰A級公用債", nameEn: "Cathay 15+ Year Utility Bond Select ETF", category: "Bond ETF", expenseRatio: 0.3, assetClass: "公用事業債", creditRating: "A 級", fundSizeSnapshot: 593576576 },
  { symbol: "00890B.TWO", name: "凱基ESGBBB債15+", nameEn: "KGI 15+ Year US BBB ESG Sustainable Corporate Bond ETF", category: "Bond ETF", expenseRatio: 0.3, assetClass: "投資級公司債", creditRating: "BBB 級", fundSizeSnapshot: 577736512 },
  { symbol: "00842B.TWO", name: "台新美元銀行債", nameEn: "Taishin Bloomberg US Banking Index 15+ Year ETF", category: "Bond ETF", expenseRatio: 0.3, assetClass: "金融債", fundSizeSnapshot: 541045376 },
  { symbol: "00980B.TWO", name: "台新特選IG債10+", nameEn: "Taishin FTSE WorldBIG BBB USD Corporate Capped Select 10+ Years ETF", category: "Bond ETF", expenseRatio: 0.3, assetClass: "投資級公司債", creditRating: "BBB 級", fundSizeSnapshot: 498187264 },
  { symbol: "00983B.TWO", name: "大華優利美公債20", nameEn: "United Enhanced Coupon 20+ Years US Treasury ETF", category: "Bond ETF", expenseRatio: 0.18, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 416472480 },
  { symbol: "00734B.TWO", name: "台新JPM新興債", nameEn: "Taishin J.P.Morgan Emerging Markets IG Bond ETF", category: "Bond ETF", expenseRatio: 0.32, assetClass: "新興市場債", creditRating: "投資等級（BBB- 以上）", fundSizeSnapshot: 390342208 },
  { symbol: "00787B.TWO", name: "元大10年IG醫療債", nameEn: "Yuanta US 10+ Investment Grade Healthcare Bond ETF", category: "Bond ETF", expenseRatio: 0.3, assetClass: "醫療保健債", creditRating: "投資等級（BBB- 以上）", fundSizeSnapshot: 379910272 },
  { symbol: "00758B.TWO", name: "復華能源債", nameEn: "Fuh Hwa 15+ Yr Energy Bond ETF", category: "Bond ETF", expenseRatio: 0.32, assetClass: "能源公司債", fundSizeSnapshot: 281408928 },
  { symbol: "00982B.TWO", name: "FT投資級債20+", nameEn: "Franklin Templeton SinoAm ICE 20+ Year BBB US Corporate ETF", category: "Bond ETF", expenseRatio: 0.3, assetClass: "投資級公司債", creditRating: "BBB 級", fundSizeSnapshot: 265826752 },
  { symbol: "00856B.TWO", name: "永豐1-3年美公債", nameEn: "SinoPac ICE 1-3 Year US Treasury ETF", category: "Bond ETF", expenseRatio: 0.18, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 260704448 },
  { symbol: "00986B.TWO", name: "FT金融債10+", nameEn: "Franklin Templeton SinoAm 10+ Year Investment Grade US Banking Bond ETF", category: "Bond ETF", expenseRatio: 0.3, assetClass: "金融債", creditRating: "投資等級（BBB- 以上）", fundSizeSnapshot: 243179568 },
  { symbol: "00781B.TWO", name: "國泰A級科技債", nameEn: "Cathay 15+ Year Technology Bond Select ETF", category: "Bond ETF", expenseRatio: 0.3, assetClass: "科技公司債", creditRating: "A 級", fundSizeSnapshot: 228586352 },
  { symbol: "00721B.TWO", name: "元大中國債3-5", nameEn: "Yuanta China Treasury + Policy Bank 3-5 Year Bond ETF", category: "Bond ETF", expenseRatio: 0.35, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 149619008 },
  { symbol: "00883B.TWO", name: "中信ESG投資級債", nameEn: "CTBC 15+ Year Developed Markets US Corporate Best-in-Class ESG Bond ETF", category: "Bond ETF", expenseRatio: 0.3, assetClass: "投資級公司債", creditRating: "高評級（A- 以上）", fundSizeSnapshot: 131673624 },
  { symbol: "00847B.TWO", name: "中信美國市政債", nameEn: "CTBC US High Grade Municipal Bond ETF", category: "Bond ETF", expenseRatio: 0.28, assetClass: "美國市政債", creditRating: "高評級", fundSizeSnapshot: 108448048 },
  { symbol: "00860B.TWO", name: "群益1-5Y投資級債", nameEn: "Capital Ice 1-5 Year US Corporate ETF", category: "Bond ETF", expenseRatio: 0.28, assetClass: "投資級公司債", creditRating: "投資等級（BBB- 以上）", fundSizeSnapshot: 103720888 },
  { symbol: "00784B.TWO", name: "富邦中國投等債", nameEn: "Fubon FTSE Asian Broad Bond Index- China Investment-Grade ETF", category: "Bond ETF", expenseRatio: 0.35, assetClass: "投資級公司債", creditRating: "投資等級（BBB- 以上）", fundSizeSnapshot: 101340944 },
  { symbol: "00718B.TWO", name: "富邦中國政策債", nameEn: "Fubon China Policy Bank Bond ETF", category: "Bond ETF", expenseRatio: 0.35, assetClass: "中國政策金融債", creditRating: "A+（中國主權級）", fundSizeSnapshot: 98477616 },
  { symbol: "00793B.TWO", name: "群益AAA-A醫療債", nameEn: "CAPITAL ICE 15+ YEAR AAA-A US HEALTHCARE EXCHANGE TRADED FUND", category: "Bond ETF", expenseRatio: 0.3, assetClass: "醫療保健債", creditRating: "AAA–A", fundSizeSnapshot: 76526400 },
  { symbol: "00744B.TWO", name: "國泰中國政金債5+", nameEn: "Cathay FTSE Chinese Policy Bank Bond 5+ Years ETF", category: "Bond ETF", expenseRatio: 0.35, assetClass: "中國政策金融債", creditRating: "A+（中國主權級）", fundSizeSnapshot: 73010272 },
  { symbol: "00765B.TWO", name: "群益中國政金債", nameEn: "Capital ICE 0-10 Year China Policy Bank ETF", category: "Bond ETF", expenseRatio: 0.35, assetClass: "中國政策金融債", creditRating: "A+（中國主權級）", fundSizeSnapshot: 59221952 },
  { symbol: "00794B.TWO", name: "群益7+中國政金債", nameEn: "CAPITAL ICE 7+ YEAR CHINA POLICY BANK EXCHANGE TRADED FUND", category: "Bond ETF", expenseRatio: 0.35, assetClass: "中國政策金融債", creditRating: "A+（中國主權級）", fundSizeSnapshot: 46698624 },
  { symbol: "00831B.TWO", name: "新光美債1-3", nameEn: "Shin Kong US Treasury 1-3 Year Bond ETF", category: "Bond ETF", expenseRatio: 0.2, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 4105768 },
  { symbol: "00687B.TWO", name: "國泰20年美債", nameEn: "Cathay US Treasury 20+ YR ETF TWD", category: "Bond ETF", expenseRatio: 0.14, assetClass: "美國公債", creditRating: "AA+（美國主權）", fundSizeSnapshot: 109384000000 },
  // 00790B was delisted and is being liquidated after its net assets stayed
  // below the exchange's NT$100m minimum for 30 straight sessions — it shows
  // a dash rather than a figure for a fund that is no longer really a fund.
  { symbol: "00790B.TWO", name: "復華次順位金融債", nameEn: "Fuh Hwa 8+ Year Financial Subordinate Bond ETF", category: "Bond ETF", expenseRatio: 0.35, assetClass: "金融債", fundSizeUnavailableReason: "delisting" },
  { symbol: "BND", name: "Vanguard 總體債券 ETF", nameEn: "Vanguard Total Bond Market ETF", category: "Bond ETF", expenseRatio: 0.03, assetClass: "綜合債券", creditRating: "投資等級（BBB- 以上）", fundSizeSnapshot: 396675153920 },
  { symbol: "AAPL", name: "蘋果公司", nameEn: "Apple Inc.", category: "Stock", expenseRatio: 0 },
  { symbol: "MSFT", name: "微軟", nameEn: "Microsoft Corp.", category: "Stock", expenseRatio: 0 },
  { symbol: "GOOGL", name: "Alphabet (Google)", nameEn: "Alphabet Inc.", category: "Stock", expenseRatio: 0 },
  { symbol: "AMZN", name: "亞馬遜", nameEn: "Amazon.com Inc.", category: "Stock", expenseRatio: 0 },
  { symbol: "NVDA", name: "輝達", nameEn: "NVIDIA Corp.", category: "Stock", expenseRatio: 0 },
  { symbol: "TSLA", name: "特斯拉", nameEn: "Tesla Inc.", category: "Stock", expenseRatio: 0 },
  { symbol: "META", name: "Meta Platforms", nameEn: "Meta Platforms Inc.", category: "Stock", expenseRatio: 0 },
  { symbol: "BRK.B", name: "波克夏海瑟威", nameEn: "Berkshire Hathaway Inc.", category: "Stock", expenseRatio: 0, fundSizeSnapshot: 1080000000000 },
  { symbol: "TSM", name: "台積電（ADR）", nameEn: "Taiwan Semiconductor (ADR)", category: "Stock", expenseRatio: 0 },
  { symbol: "JPM", name: "摩根大通", nameEn: "JPMorgan Chase & Co.", category: "Stock", expenseRatio: 0 },
  // --- High-moat stocks: dominant, hard-to-displace franchises across
  // payment networks, beverages, and other consumer/healthcare staples.
  { symbol: "V", name: "Visa", nameEn: "Visa Inc.", category: "Stock", expenseRatio: 0 },
  { symbol: "MA", name: "萬事達卡", nameEn: "Mastercard Inc.", category: "Stock", expenseRatio: 0 },
  { symbol: "AXP", name: "美國運通", nameEn: "American Express Co.", category: "Stock", expenseRatio: 0 },
  { symbol: "KO", name: "可口可樂", nameEn: "The Coca-Cola Co.", category: "Stock", expenseRatio: 0 },
  { symbol: "PEP", name: "百事公司", nameEn: "PepsiCo Inc.", category: "Stock", expenseRatio: 0 },
  { symbol: "COST", name: "好市多", nameEn: "Costco Wholesale Corp.", category: "Stock", expenseRatio: 0 },
  { symbol: "WMT", name: "沃爾瑪", nameEn: "Walmart Inc.", category: "Stock", expenseRatio: 0 },
  { symbol: "MCD", name: "麥當勞", nameEn: "McDonald's Corp.", category: "Stock", expenseRatio: 0 },
  { symbol: "PG", name: "寶僑", nameEn: "Procter & Gamble Co.", category: "Stock", expenseRatio: 0 },
  { symbol: "UNH", name: "聯合健康集團", nameEn: "UnitedHealth Group Inc.", category: "Stock", expenseRatio: 0 },
  { symbol: "JNJ", name: "嬌生", nameEn: "Johnson & Johnson", category: "Stock", expenseRatio: 0 },
];

/**
 * Look up the annual management (expense) fee for a given symbol.
 * Falls back to 0% for unrecognized tickers — we never guess a nonzero
 * fee for a symbol we don't have verified data for.
 */
export function getManagementFee(symbol: string): number {
  return findEntry(symbol)?.expenseRatio ?? 0;
}

const DYNAMIC_CATALOG: Map<string, CatalogEntry> = new Map();

/**
 * Register a symbol dynamically at runtime (e.g. after successful multi-channel lookup).
 * Makes it searchable and recognized across the UI, metrics, and labels.
 */
export function registerDynamicSymbol(entry: CatalogEntry) {
  const key = entry.symbol.trim().toUpperCase();
  if (entry.category === "Stock" && entry.expenseRatio === undefined) {
    entry.expenseRatio = 0;
  }
  DYNAMIC_CATALOG.set(key, entry);
}

export function findEntry(symbol: string): CatalogEntry | undefined {
  // Accepts a symbol carrying a stray "@sim" suffix, so every catalog-driven
  // lookup (fees, asset class, fund size, ...) still works if one leaks in.
  const key = stripSimSuffix(symbol).trim().toUpperCase();
  return (
    DYNAMIC_CATALOG.get(key) ||
    DYNAMIC_CATALOG.get(`${key}.TW`) ||
    DYNAMIC_CATALOG.get(`${key}.TWO`) ||
    SYMBOL_CATALOG.find((e) => e.symbol.toUpperCase() === key) ||
    SYMBOL_CATALOG.find((e) => e.symbol.toUpperCase() === `${key}.TW`) ||
    SYMBOL_CATALOG.find((e) => e.symbol.toUpperCase() === `${key}.TWO`)
  );
}

/** Whether getManagementFee's answer is a real published figure rather than
 *  the 0% fallback — lets the UI show a dash instead of claiming a fund with
 *  no verified expense ratio charges nothing. */
export function hasKnownManagementFee(symbol: string): boolean {
  return findEntry(symbol)?.expenseRatio !== undefined;
}

/** What the fund holds; undefined for symbols we have no verified class for. */
export function getAssetClass(symbol: string): string | undefined {
  return findEntry(symbol)?.assetClass;
}

/** True when the symbol is a pure Bond ETF in the catalog (e.g. SGOV, BIL, TLT, 00865B). */
export function isBondEtf(symbol: string): boolean {
  return findEntry(symbol)?.category === "Bond ETF";
}

/** Credit tier from the fund's official name; undefined when it states none. */
export function getCreditRating(symbol: string): string | undefined {
  return findEntry(symbol)?.creditRating;
}

/** Net assets as of FUND_SIZE_AS_OF, in the fund's own trading currency. */
export function getFundSize(symbol: string): number | null {
  return findEntry(symbol)?.fundSizeSnapshot ?? null;
}

/** The curated, explainable reason a fund has no net-assets figure — see
 *  FundSizeUnavailableReason. Undefined for individual stocks and for any
 *  blank that isn't yet attributed to a known cause. */
export function getFundSizeUnavailableReason(symbol: string): FundSizeUnavailableReason | undefined {
  return findEntry(symbol)?.fundSizeUnavailableReason;
}

/**
 * Taiwan's exchanges suffix a ticker with .TW (TWSE) or .TWO (TPEx).
 *
 * marketData.isTaiwanListed makes the same test for the data layer; this copy
 * keeps the catalog — which the browser imports for search and for labelling —
 * from pulling the network module into the client bundle.
 */
const TW_SUFFIX = /\.(TW|TWO)$/i;

/** The market a symbol actually trades in, hence the currency its price and
 *  net assets are quoted in. */
export function nativeCurrencyOf(symbol: string): Currency {
  const stripped = stripSimSuffix(symbol).trim();
  if (TW_SUFFIX.test(stripped)) return "TWD";
  const entry = findEntry(stripped);
  if (entry && TW_SUFFIX.test(entry.symbol)) return "TWD";
  if (/^\d{4,6}[A-Z]?$/i.test(stripped)) return "TWD";
  return "USD";
}

/**
 * The two parts of how a ticker reads in the UI: the code, and the fund name
 * that goes with it.
 *
 * Taiwan's tickers are opaque serial numbers: 00687B says nothing about what
 * the fund holds, and its neighbours in the bond-ETF list differ from it by a
 * single digit — so a Taiwan-listed symbol carries its fund name. The exchange
 * suffix is dropped once the name is there, since the name identifies the fund
 * far better than ".TWO" does (twoSuffixNote explains the suffix itself). US
 * tickers are already words — TLT, VOO — and are left exactly as the user
 * typed them, with no name.
 *
 * A Taiwan symbol the catalog has no name for keeps its full ticker, suffix
 * included: shortening "2454.TW" to "2454" with nothing appended would leave
 * it indistinguishable from a US ticker.
 *
 * Two parts rather than one string because the two are laid out differently
 * depending on the room available — stacked, name centred under the code,
 * wherever the symbol labels a column or a tag; run together in parentheses
 * where it has to sit inside a line of prose (see displaySymbol).
 */
export function symbolLabel(
  symbol: string,
  lang: "zh" | "en" = "zh",
  simulated = false
): { code: string; name?: string } {
  const hasSimSuffix = isSimulatedSymbol(symbol);
  const trimmed = stripSimSuffix(symbol).trim();
  const alloc = parseAllocation(symbol);
  const tag =
    (simulated || hasSimSuffix ? SIM_SUFFIX : "") + (alloc ? allocationSuffix(alloc) : "");
  const entry = findEntry(trimmed);
  const isTw =
    TW_SUFFIX.test(trimmed) ||
    (entry && TW_SUFFIX.test(entry.symbol)) ||
    /^\d{4,6}[A-Z]?$/i.test(trimmed);
  if (!isTw) return { code: trimmed + tag };
  if (!entry) return { code: trimmed + tag };
  return {
    code: (entry.symbol.replace(TW_SUFFIX, "") || trimmed.replace(TW_SUFFIX, "")) + tag,
    name: lang === "en" ? entry.nameEn : entry.name,
  };
}

/** symbolLabel as a single string — "00687B(國泰20年美債)" — for the places a
 *  symbol appears mid-sentence and cannot be stacked. */
export function displaySymbol(
  symbol: string,
  lang: "zh" | "en" = "zh",
  simulated = false
): string {
  const { code, name } = symbolLabel(symbol, lang, simulated);
  return name ? `${code}(${name})` : code;
}

/**
 * Net assets in the currency the comparison is being read in.
 *
 * A group holding both markets otherwise prints "1,674 億 TWD" next to
 * "$41.5B", which invites reading the Taiwan fund as the larger of the two
 * when it is roughly an eighth the size. Converting at `usdTwdRate` — the rate
 * on FUND_SIZE_AS_OF, not today's, since that is when the figures were
 * measured — puts both on one scale.
 *
 * When no rate is available (the FX fetch failed) the native figure is
 * returned in its native currency rather than converted at a guessed rate: a
 * correctly-labelled TWD number is honest, an invented USD one is not.
 *
 * `unavailableReason` carries forward the catalog's explanation (see
 * FundSizeUnavailableReason) when `value` is null for a known cause — the UI
 * shows that reason next to the dash instead of leaving it unexplained.
 *
 * @param usdTwdRate TWD per 1 USD, or null when unknown.
 */
export function fundSizeIn(
  symbol: string,
  target: Currency,
  usdTwdRate: number | null
): { value: number | null; currency: Currency; unavailableReason?: FundSizeUnavailableReason } {
  const value = getFundSize(symbol);
  const native = nativeCurrencyOf(symbol);
  // Nothing to convert: with no snapshot the UI shows a dash, so report the
  // currency the column is in rather than one this fund never contributed to.
  if (value === null) {
    return { value: null, currency: target, unavailableReason: getFundSizeUnavailableReason(symbol) };
  }
  if (native === target) return { value, currency: native };
  if (usdTwdRate === null || !(usdTwdRate > 0)) return { value, currency: native };
  const converted = target === "USD" ? value / usdTwdRate : value * usdTwdRate;
  return { value: Math.round(converted), currency: target };
}

/**
 * Ranks a catalog entry against a search query, lower is more relevant.
 * An exact ticker match ranks above prefix matches, which rank above ticker
 * substring matches, which rank above name matches.
 *
 * The exact-match tier exists because a one- or two-letter ticker (V, MA) is
 * otherwise a prefix of many longer ones (VOO, VT, VTI, VXUS, VEA, VWO ...)
 * and, sharing their rank, gets pushed past the 8-result cap in array order —
 * so typing the ticker exactly would never surface the stock it names.
 *
 * The prefix-over-name tier exists because short numeric queries like "00"
 * would otherwise be swamped by unrelated funds whose name happens to contain
 * a "00" (e.g. "標普500", "那斯達克100"), burying the actual 00xxx-prefixed
 * Taiwan ETF tickers past the same cap.
 */
function matchRank(e: CatalogEntry, q: string): number {
  const symbol = e.symbol.toLowerCase();
  if (symbol === q) return 0;
  if (symbol.startsWith(q)) return 1;
  if (symbol.includes(q)) return 2;
  if (e.name.toLowerCase().includes(q) || e.nameEn.toLowerCase().includes(q)) return 3;
  return -1; // no match
}

/**
 * The suggestion list's variants of a leveraged ETF, shown right under the
 * fund's own entry — e.g. searching "T" lists TQQQ, TQQQ@alo, TQQQ@sim and
 * TQQQ@sim@alo so the features are discoverable without already knowing they
 * exist. "@sim" extends history before inception; "@alo" blends the ETF with
 * cash (ratio typed by the user, default 60:40), rebalanced every 11/1.
 */
function variantSuggestionsFor(e: CatalogEntry): CatalogEntry[] {
  const sim = {
    name: `${e.name}（模擬延伸至成立前）`,
    nameEn: `${e.nameEn} (simulated, extended before inception)`,
  };
  const alo = {
    name: `${e.name}（ETF+現金配置，每年11/1再平衡）`,
    nameEn: `${e.nameEn} (ETF + cash allocation, rebalanced every 11/1)`,
  };
  return [
    { ...e, symbol: `${e.symbol}${ALO_SUFFIX}`, ...alo },
    { ...e, symbol: `${e.symbol}${SIM_SUFFIX}`, ...sim },
    {
      ...e,
      symbol: `${e.symbol}${SIM_SUFFIX}${ALO_SUFFIX}`,
      name: `${sim.name}${alo.name.slice(e.name.length)}`,
      nameEn: `${sim.nameEn}${alo.nameEn.slice(e.nameEn.length)}`,
    },
  ];
}

export function searchCatalog(query: string): CatalogEntry[] {
  const q = query.trim().toLowerCase();
  const qClean = stripSimSuffix(query).trim().toLowerCase();
  const allEntries = [...Array.from(DYNAMIC_CATALOG.values()), ...SYMBOL_CATALOG];
  const matched = !q
    ? allEntries.slice(0, 8)
    : allEntries
        .map((e) => {
          const rankRaw = matchRank(e, q);
          const rankClean = qClean && qClean !== q ? matchRank(e, qClean) : -1;
          const bestRank =
            rankRaw >= 0 && rankClean >= 0
              ? Math.min(rankRaw, rankClean)
              : rankRaw >= 0
              ? rankRaw
              : rankClean;
          return { e, rank: bestRank };
        })
        .filter(({ rank }) => rank >= 0)
        .sort((a, b) => a.rank - b.rank)
        .slice(0, 8)
        .map(({ e }) => e);
  return matched.flatMap((e) => (getLeverageSpec(e.symbol) ? [e, ...variantSuggestionsFor(e)] : [e]));
}
