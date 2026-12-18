"use client";

import { useMemo, useState } from "react";
import { AnnualYieldPoint, ChartSeries, Currency } from "@/lib/types";
import { Lang, t } from "@/lib/i18n";
import { symbolLabel } from "@/lib/symbolCatalog";
import { averageAnnualYield } from "@/lib/backtest";
import { CrisisEvent, SERIES_COLORS } from "./PerformanceChart";

interface Props {
  series: ChartSeries[];
  lang: Lang;
  crises?: CrisisEvent[];
  colorBySymbol?: Record<string, string>;
}

function currencyPrefix(currency: Currency): string {
  return currency === "USD" ? "$" : "NT$";
}

function formatDivAmount(amount: number, currency: Currency): string {
  const digits = amount >= 10 ? 2 : 3;
  return `${currencyPrefix(currency)}${amount.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: digits,
  })}`;
}

function formatSignedPct(val: number, digits = 1): string {
  const sign = val > 0 ? "+" : "";
  return `${sign}${val.toFixed(digits)}%`;
}

function niceBounds(rawMin: number, rawMax: number): { yMin: number; yMax: number; ticks: number[] } {
  const top = rawMax <= 0 ? 5 : rawMax * 1.15;
  const bottom = rawMin < 0 ? rawMin * 1.15 : 0;
  const span = Math.max(5, top - bottom);
  const rawStep = span / 4;
  const step =
    rawStep <= 1
      ? 1
      : rawStep <= 2
      ? 2
      : rawStep <= 5
      ? 5
      : rawStep <= 10
      ? 10
      : rawStep <= 20
      ? 20
      : Math.ceil(rawStep / 10) * 10;

  const yMax = Math.max(step, Math.ceil(top / step) * step);
  const yMin = bottom < 0 ? Math.floor(bottom / step) * step : 0;

  const ticks: number[] = [];
  for (let v = yMin; v <= yMax + 1e-9; v += step) {
    ticks.push(Math.round(v * 100) / 100);
  }
  return { yMin, yMax, ticks };
}

export default function AnnualYieldView({ series, lang, crises = [], colorBySymbol }: Props) {
  const T = t(lang);
  const colorOf = (symbol: string, idx: number) =>
    colorBySymbol?.[symbol] ?? SERIES_COLORS[idx % SERIES_COLORS.length];
  const [hoveredYear, setHoveredYear] = useState<number | null>(null);
  const [hoveredSymbol, setHoveredSymbol] = useState<string | null>(null);
  const [hoveredCrisisDate, setHoveredCrisisDate] = useState<string | null>(null);
  const [viewLayout, setViewLayout] = useState<"shared" | "split">("shared");
  const [hoveredSegment, setHoveredSegment] = useState<{
    symbol: string;
    code: string;
    year: number;
    part: "yield" | "capitalGain";
    value: number;
    total: number;
    isBond: boolean;
    x: number;
    y: number;
    color: string;
  } | null>(null);

  const {
    years,
    partialYears,
    lookup,
    periodAverages,
    rawMin,
    rawMax,
    maxAbs,
    hasAnyData,
    hasStackedSeries,
  } = useMemo(() => {
    const yearSet = new Set<number>();
    const partialSet = new Set<number>();
    const map = new Map<string, Map<number, AnnualYieldPoint>>();
    const avgs = new Map<string, number | null>();
    let maxPos = 0;
    let minNeg = 0;
    let absMax = 0;
    let anyData = false;
    let anyStacked = false;

    for (const s of series) {
      const pts = s.annualYields ?? [];
      if (pts.length > 0) anyData = true;
      const byYear = new Map<number, AnnualYieldPoint>();
      for (const p of pts) {
        yearSet.add(p.year);
        if (p.partial) partialSet.add(p.year);
        byYear.set(p.year, p);

        const divVal = Math.max(0, p.yieldPct ?? 0);
        const capVal = p.capitalGainPct ?? null;
        if (capVal !== null) anyStacked = true;

        const posTop = divVal + (capVal !== null && capVal > 0 ? capVal : 0);
        const negBot = capVal !== null && capVal < 0 ? capVal : 0;
        if (posTop > maxPos) maxPos = posTop;
        if (negBot < minNeg) minNeg = negBot;

        const total = p.totalReturnPct !== undefined ? p.totalReturnPct : p.yieldPct;
        if (total !== null && Math.abs(total) > absMax) absMax = Math.abs(total);
      }
      map.set(s.symbol, byYear);
      avgs.set(s.symbol, averageAnnualYield(pts));
    }

    return {
      years: [...yearSet].sort((a, b) => a - b),
      partialYears: partialSet,
      lookup: map,
      periodAverages: avgs,
      rawMin: minNeg,
      rawMax: maxPos,
      maxAbs: absMax,
      hasAnyData: anyData,
      hasStackedSeries: anyStacked,
    };
  }, [series]);

  const { crisesByYear, visibleCrises } = useMemo(() => {
    const yearSet = new Set(years);
    const grouped = new Map<number, CrisisEvent[]>();
    const list: CrisisEvent[] = [];
    for (const c of crises) {
      const y = Number(c.date.slice(0, 4));
      if (!yearSet.has(y)) continue;
      list.push(c);
      const arr = grouped.get(y) ?? [];
      arr.push(c);
      grouped.set(y, arr);
    }
    return { crisesByYear: grouped, visibleCrises: list };
  }, [crises, years]);

  if (!hasAnyData || years.length === 0) {
    return (
      <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-8 text-center text-sm opacity-75">
        {T.annualYieldNoData}
      </div>
    );
  }

  const width = 840;
  const paddingLeft = 56;
  const paddingRight = 24;
  const plotW = width - paddingLeft - paddingRight;
  const groupSlotW = plotW / years.length;
  // 依每年度欄位寬度分三段自適應：正常水平 → 擁擠 -45° → 更擁擠 -90° 並縮小字體
  const yearLabelMode: "horizontal" | "angled45" | "vertical90" =
    groupSlotW < 24 ? "vertical90" : groupSlotW < 42 ? "angled45" : "horizontal";
  const yearFontSize =
    yearLabelMode === "vertical90"
      ? groupSlotW < 14
        ? 8
        : 8.5
      : yearLabelMode === "angled45"
      ? 10
      : 11;
  const extraBottom = yearLabelMode === "horizontal" ? 0 : 8;
  const padding = {
    top: 36,
    right: paddingRight,
    bottom: 42 + extraBottom,
    left: paddingLeft,
  };
  const height = 360 + extraBottom;
  const plotH = height - padding.top - padding.bottom;

  const renderYearLabel = (
    year: number,
    slotX: number,
    plotBottomY: number,
    horizontalY: number,
    isHovered: boolean,
    hasCrisis: boolean,
    isPartial: boolean,
    baseOpacity: number
  ) => {
    const centerX = slotX + groupSlotW / 2;
    const isVertical = yearLabelMode === "vertical90";
    const isAngled = yearLabelMode === "angled45";
    const labelX = isAngled ? centerX + 2 : centerX;
    const labelY = isVertical
      ? plotBottomY + 8
      : isAngled
      ? plotBottomY + 14
      : horizontalY;
    const angle = isVertical ? -90 : isAngled ? -45 : 0;

    return (
      <text
        x={labelX}
        y={labelY}
        textAnchor={angle === 0 ? "middle" : "end"}
        dominantBaseline={isVertical ? "central" : undefined}
        transform={angle !== 0 ? `rotate(${angle} ${labelX} ${labelY})` : undefined}
        fontSize={yearFontSize}
        fontWeight={isHovered || hasCrisis ? 700 : 500}
        fill={hasCrisis && isHovered ? "#DC2626" : "currentColor"}
        opacity={isHovered ? 1 : baseOpacity}
      >
        {year}
        {isPartial ? "*" : ""}
      </text>
    );
  };

  const { yMin, yMax, ticks: yTicks } = niceBounds(rawMin, rawMax);
  const ySpan = Math.max(1e-6, yMax - yMin);
  const yOf = (val: number) => padding.top + ((yMax - val) / ySpan) * plotH;
  const zeroY = yOf(0);

  const groupInnerW = Math.min(groupSlotW * 0.72, Math.max(34, series.length * 32));
  const barGap = series.length > 1 ? Math.min(3.5, groupInnerW * 0.07) : 0;
  const barW = Math.max(5, (groupInnerW - barGap * (series.length - 1)) / series.length);
  const barPitch = series.length > 1 ? barW + barGap : groupSlotW;
  const showDirectLabels = years.length * series.length <= 48 && barPitch >= 12;

  // 長條頂端／底端報酬百分比標籤：欄位偏窄（< 36px）時自動轉 -90° 垂直顯示避免重疊
  const renderBarValueLabel = (
    text: string,
    cx: number,
    topMostY: number,
    bottomMostY: number,
    totalVal: number,
    plotTop: number,
    plotBottom: number,
    pitch: number,
    color: string,
    horizFontSize: number
  ) => {
    const isVertical = pitch < 36;
    if (!isVertical) {
      const y =
        totalVal >= 0
          ? Math.max(plotTop + 10, topMostY - 5)
          : Math.min(plotBottom - 2, bottomMostY + 11);
      return (
        <text
          x={cx}
          y={y}
          textAnchor="middle"
          fontSize={horizFontSize}
          fontWeight={600}
          fill={color}
          style={{ pointerEvents: "none" }}
        >
          {text}
        </text>
      );
    }

    const vFontSize = pitch < 14 ? 8 : 8.5;
    const estLen = text.length * vFontSize * 0.62;
    const cy =
      totalVal >= 0
        ? Math.max(plotTop + estLen + 2, topMostY - 4)
        : Math.min(plotBottom - estLen - 2, bottomMostY + 4);
    return (
      <text
        x={cx}
        y={cy}
        textAnchor={totalVal >= 0 ? "start" : "end"}
        dominantBaseline="central"
        transform={`rotate(-90 ${cx} ${cy})`}
        fontSize={vFontSize}
        fontWeight={600}
        fill={color}
        style={{ pointerEvents: "none" }}
      >
        {text}
      </text>
    );
  };

  const activeYear = hoveredYear ?? years[years.length - 1];

  return (
    <div className="flex flex-col gap-3">
      {/* 上方：純 SVG 年度堆疊分組長條圖（股票型＝殖利率＋資本利得；純債＝僅殖利率） */}
      <div className="relative w-full rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-3 shadow-xs overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 pb-1.5 text-[11px]">
          <span className="font-semibold opacity-80">{T.annualYieldAxis}</span>
          <div className="flex flex-wrap items-center gap-3">
            {hasStackedSeries && (
              <div className="flex items-center gap-3 opacity-80">
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="w-2.5 h-2.5 rounded-[2px] inline-block"
                    style={{ background: "currentColor", opacity: 0.78 }}
                  />
                  <span>
                    {lang === "zh" ? `實心＝${T.annualYieldDivLabel}（上）` : `Solid = ${T.annualYieldDivLabel} (top)`}
                  </span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="w-2.5 h-2.5 rounded-[2px] inline-block"
                    style={{
                      background: "color-mix(in srgb, currentColor 22%, transparent)",
                      border: "1.2px solid currentColor",
                      opacity: 0.8,
                    }}
                  />
                  <span>
                    {lang === "zh" ? `淺色框＝${T.annualYieldCapGainLabel}（下）` : `Tinted = ${T.annualYieldCapGainLabel} (bottom)`}
                  </span>
                </span>
              </div>
            )}

            {series.length > 1 && (
              <div className="flex p-0.5 bg-[var(--background)] rounded-full border border-[var(--line)]">
                {(["shared", "split"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      setViewLayout(m);
                      setHoveredSegment(null);
                    }}
                    className="px-2.5 py-0.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer"
                    style={{
                      background: viewLayout === m ? "var(--orchid-ink)" : "transparent",
                      color: viewLayout === m ? "white" : "inherit",
                    }}
                  >
                    {m === "shared" ? T.annualYieldSharedAxis : T.annualYieldSplitLanes}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {viewLayout === "split" && series.length > 1 ? (() => {
          const laneH = 128;
          const laneGap = 14;
          const lanePadTop = 22;
          const lanePadBottom = 10;
          const splitTop = 26;
          const splitBottom = yearLabelMode === "horizontal" ? 34 : 48;
          const totalH = splitTop + series.length * laneH + (series.length - 1) * laneGap + splitBottom;
          const splitBarW = Math.max(8, Math.min(groupSlotW * 0.54, 30));
          const showSplitLabels = years.length <= 24 && groupSlotW >= 12;

          return (
            <svg
              viewBox={`0 0 ${width} ${totalH}`}
              className="w-full select-none"
              style={{ minWidth: 320, maxWidth: "100%", height: "auto", display: "block" }}
              role="img"
              aria-label={T.annualYieldAxis}
              onMouseLeave={() => {
                setHoveredYear(null);
                setHoveredSegment(null);
              }}
            >
              {/* 貫穿所有分層的年度斑馬底紋、危機底帶、垂直分隔線與頂部紅點 */}
              {years.map((year, yi) => {
                const slotX = padding.left + yi * groupSlotW;
                const isHovered = hoveredYear === year;
                const isPartial = partialYears.has(year);
                const yearCrises = crisesByYear.get(year) ?? [];
                const hasCrisis = yearCrises.length > 0;
                const bandH = totalH - splitTop - splitBottom;

                return (
                  <g
                    key={`bg-${year}`}
                    onMouseEnter={() => setHoveredYear(year)}
                    style={{ cursor: "pointer" }}
                  >
                    {yi > 0 && (
                      <line
                        x1={slotX}
                        x2={slotX}
                        y1={splitTop}
                        y2={totalH - splitBottom}
                        stroke="var(--line)"
                        strokeWidth={1}
                        strokeDasharray="2 3"
                        opacity={0.55}
                      />
                    )}
                    <rect
                      x={slotX + 1.5}
                      y={splitTop}
                      width={Math.max(0, groupSlotW - 3)}
                      height={bandH}
                      rx={5}
                      fill={hasCrisis ? "#E11D48" : isHovered ? "var(--orchid-ink)" : "currentColor"}
                      fillOpacity={
                        hasCrisis
                          ? isHovered
                            ? 0.12
                            : 0.05
                          : isHovered
                          ? 0.065
                          : yi % 2 === 0
                          ? 0.032
                          : 0
                      }
                    />
                    {hasCrisis && (
                      <g>
                        {isHovered && (
                          <line
                            x1={slotX + 6}
                            x2={slotX + groupSlotW - 6}
                            y1={splitTop}
                            y2={splitTop}
                            stroke="#DC2626"
                            strokeWidth={2}
                            strokeLinecap="round"
                          />
                        )}
                        <circle
                          cx={slotX + groupSlotW / 2}
                          cy={splitTop - 11}
                          r={yearCrises.length > 1 ? 7 : isHovered ? 5 : 4}
                          fill="#DC2626"
                          stroke="var(--surface)"
                          strokeWidth={1.5}
                        />
                        {yearCrises.length > 1 && (
                          <text
                            x={slotX + groupSlotW / 2}
                            y={splitTop - 7.5}
                            textAnchor="middle"
                            fontSize={8.5}
                            fontWeight={700}
                            fill="#FFFFFF"
                          >
                            {yearCrises.length}
                          </text>
                        )}
                      </g>
                    )}
                    {renderYearLabel(
                      year,
                      slotX,
                      totalH - splitBottom,
                      totalH - 11,
                      isHovered,
                      hasCrisis,
                      isPartial,
                      0.78
                    )}
                  </g>
                );
              })}

              {/* 各標的獨立 Y 軸分層子圖 */}
              {series.map((s, si) => {
                const laneTop = splitTop + si * (laneH + laneGap);
                const innerTop = laneTop + lanePadTop;
                const innerH = laneH - lanePadTop - lanePadBottom;
                const color = colorOf(s.symbol, si);
                const { code, name } = symbolLabel(s.symbol, lang, s.simulated);
                const isBond = !!s.isBondEtf;
                const isDimmed = hoveredSymbol !== null && hoveredSymbol !== s.symbol;

                // 計算此標的專屬 Y 軸範圍
                let sMin = 0;
                let sMax = 0;
                for (const p of s.annualYields ?? []) {
                  const d = Math.max(0, p.yieldPct ?? 0);
                  const c = p.capitalGainPct ?? null;
                  const topVal = d + (c !== null && c > 0 ? c : 0);
                  const botVal = c !== null && c < 0 ? c : 0;
                  if (topVal > sMax) sMax = topVal;
                  if (botVal < sMin) sMin = botVal;
                }
                const { yMin: lMin, yMax: lMax, ticks: lTicks } = niceBounds(sMin, sMax);
                const lSpan = Math.max(1e-6, lMax - lMin);
                const lyOf = (val: number) => innerTop + ((lMax - val) / lSpan) * innerH;
                const lZeroY = lyOf(0);
                // 精簡 Y 軸刻度（保留最大、0、最小避免擁擠）
                const shownTicks = [...new Set([lMax, 0, ...(lMin < 0 ? [lMin] : [])])];

                return (
                  <g key={`lane-${s.symbol}`} opacity={isDimmed ? 0.25 : 1}>
                    {/* 分層分隔線 */}
                    {si > 0 && (
                      <line
                        x1={padding.left}
                        x2={width - padding.right}
                        y1={laneTop - laneGap / 2}
                        y2={laneTop - laneGap / 2}
                        stroke="var(--line)"
                        strokeWidth={1}
                        opacity={0.7}
                      />
                    )}

                    {/* 標的分層標題 */}
                    <g
                      onMouseEnter={() => setHoveredSymbol(s.symbol)}
                      onMouseLeave={() => setHoveredSymbol(null)}
                      style={{ cursor: "pointer" }}
                    >
                      <rect x={padding.left} y={laneTop + 3} width={8} height={8} rx={2} fill={color} />
                      <text
                        x={padding.left + 13}
                        y={laneTop + 11}
                        fontSize={11}
                        fontWeight={700}
                        fill={color}
                      >
                        {code}
                        {name ? ` ${name}` : ""}
                        {isBond ? ` · ${T.annualYieldBondOnlyTag}` : ""}
                      </text>
                    </g>

                    {/* 此分層專屬 Y 軸刻度與水平基準線 */}
                    {shownTicks.map((tick) => {
                      const y = lyOf(tick);
                      const isZero = tick === 0;
                      return (
                        <g key={tick}>
                          <line
                            x1={padding.left}
                            x2={width - padding.right}
                            y1={y}
                            y2={y}
                            stroke={isZero ? "currentColor" : "var(--line)"}
                            strokeDasharray={isZero ? undefined : "3 3"}
                            strokeWidth={isZero ? 1.15 : 0.9}
                            opacity={isZero ? 0.45 : 0.5}
                          />
                          <text
                            x={padding.left - 8}
                            y={y + 3.5}
                            textAnchor="end"
                            fontSize={10}
                            fill="currentColor"
                            opacity={isZero ? 0.8 : 0.6}
                          >
                            {tick % 1 === 0 ? `${tick}%` : `${tick.toFixed(1)}%`}
                          </text>
                        </g>
                      );
                    })}

                    {/* 此分層各年度長條 */}
                    {years.map((year, yi) => {
                      const pt = lookup.get(s.symbol)?.get(year);
                      if (!pt) return null;
                      const divVal = pt.yieldPct !== null ? Math.max(0, pt.yieldPct) : 0;
                      const capVal = pt.capitalGainPct ?? null;
                      const totalVal =
                        pt.totalReturnPct !== undefined ? pt.totalReturnPct : pt.yieldPct;
                      if (totalVal === null) return null;

                      const slotX = padding.left + yi * groupSlotW;
                      const barX = slotX + (groupSlotW - splitBarW) / 2;
                      const rx = Math.min(3.5, splitBarW / 2);
                      const isHovered = hoveredYear === year;

                      let capRect: { y: number; h: number; negative: boolean } | null = null;
                      if (capVal !== null && Math.abs(capVal) > 0.001) {
                        if (capVal > 0) {
                          const capTopY = lyOf(capVal);
                          capRect = { y: capTopY, h: Math.max(2, lZeroY - capTopY), negative: false };
                        } else {
                          const capBotY = lyOf(capVal);
                          capRect = { y: lZeroY, h: Math.max(2, capBotY - lZeroY), negative: true };
                        }
                      }

                      let divRect: { y: number; h: number } | null = null;
                      if (divVal > 0) {
                        if (capVal !== null && capVal > 0) {
                          const stackTopY = lyOf(capVal + divVal);
                          const capTopY = capRect ? capRect.y : lyOf(capVal);
                          divRect = { y: stackTopY, h: Math.max(2, capTopY - stackTopY) };
                        } else {
                          const divTopY = lyOf(divVal);
                          divRect = { y: divTopY, h: Math.max(2, lZeroY - divTopY) };
                        }
                      }

                      const topMostY = divRect
                        ? divRect.y
                        : capRect && !capRect.negative
                        ? capRect.y
                        : lZeroY;
                      const bottomMostY =
                        capRect && capRect.negative ? capRect.y + capRect.h : lZeroY;

                      const isCapHovered =
                        hoveredSegment?.symbol === s.symbol &&
                        hoveredSegment?.year === year &&
                        hoveredSegment?.part === "capitalGain";
                      const isDivHovered =
                        hoveredSegment?.symbol === s.symbol &&
                        hoveredSegment?.year === year &&
                        hoveredSegment?.part === "yield";

                      return (
                        <g
                          key={`${s.symbol}-${year}`}
                          onMouseEnter={() => {
                            setHoveredYear(year);
                            setHoveredSymbol(s.symbol);
                          }}
                          onMouseLeave={() => {
                            setHoveredSymbol(null);
                            setHoveredSegment(null);
                          }}
                          style={{ cursor: "pointer" }}
                        >
                          {capRect && (
                            <rect
                              x={barX}
                              y={capRect.y}
                              width={splitBarW}
                              height={capRect.h}
                              rx={divRect && !capRect.negative ? 0 : rx}
                              fill={color}
                              fillOpacity={isCapHovered ? 0.55 : pt.partial ? 0.22 : 0.34}
                              stroke={color}
                              strokeWidth={isCapHovered ? 1.8 : 1.1}
                              strokeDasharray={capRect.negative || pt.partial ? "3 2" : undefined}
                              onMouseEnter={() =>
                                setHoveredSegment({
                                  symbol: s.symbol,
                                  code,
                                  year,
                                  part: "capitalGain",
                                  value: capVal!,
                                  total: totalVal,
                                  isBond,
                                  x: barX + splitBarW / 2,
                                  y: capRect!.y + capRect!.h / 2,
                                  color,
                                })
                              }
                              onMouseLeave={() => setHoveredSegment(null)}
                            />
                          )}
                          {divRect && (
                            <rect
                              x={barX}
                              y={divRect.y}
                              width={splitBarW}
                              height={divRect.h}
                              rx={rx}
                              fill={color}
                              fillOpacity={isDivHovered ? 1 : pt.partial ? 0.72 : 0.92}
                              stroke={isDivHovered ? "var(--foreground)" : "none"}
                              strokeWidth={isDivHovered ? 1.2 : 0}
                              onMouseEnter={() =>
                                setHoveredSegment({
                                  symbol: s.symbol,
                                  code,
                                  year,
                                  part: "yield",
                                  value: pt.yieldPct ?? 0,
                                  total: totalVal,
                                  isBond,
                                  x: barX + splitBarW / 2,
                                  y: divRect!.y + divRect!.h / 2,
                                  color,
                                })
                              }
                              onMouseLeave={() => setHoveredSegment(null)}
                            />
                          )}
                          {!capRect && !divRect && (
                            <rect
                              x={barX}
                              y={lZeroY - 1.5}
                              width={splitBarW}
                              height={3}
                              rx={1.5}
                              fill={color}
                              fillOpacity={0.8}
                              onMouseEnter={() =>
                                setHoveredSegment({
                                  symbol: s.symbol,
                                  code,
                                  year,
                                  part: "yield",
                                  value: pt.yieldPct ?? 0,
                                  total: totalVal,
                                  isBond,
                                  x: barX + splitBarW / 2,
                                  y: lZeroY,
                                  color,
                                })
                              }
                              onMouseLeave={() => setHoveredSegment(null)}
                            />
                          )}
                          {(showSplitLabels || isHovered) &&
                            renderBarValueLabel(
                              capVal !== null
                                ? formatSignedPct(totalVal, 1)
                                : `${totalVal.toFixed(1)}%`,
                              barX + splitBarW / 2,
                              topMostY,
                              bottomMostY,
                              totalVal,
                              innerTop,
                              innerTop + innerH,
                              groupSlotW,
                              color,
                              9.5
                            )}
                        </g>
                      );
                    })}
                  </g>
                );
              })}

              {/* 分層模式浮動區段數值提示 */}
              {hoveredSegment && (() => {
                const seg = hoveredSegment;
                const partLabel =
                  seg.part === "yield" ? T.annualYieldDivLabel : T.annualYieldCapGainLabel;
                const valStr =
                  seg.part === "yield"
                    ? `${seg.value.toFixed(2)}%`
                    : formatSignedPct(seg.value, 2);
                const totalStr = seg.isBond
                  ? `${seg.total.toFixed(2)}%`
                  : formatSignedPct(seg.total, 2);
                const line1 = `${seg.code} · ${partLabel} ${valStr}`;
                const line2 = seg.isBond
                  ? `${seg.year}`
                  : `${seg.year} · ${lang === "zh" ? "加總" : "Total"} ${totalStr}`;
                const boxW = Math.max(150, Math.max(line1.length, line2.length) * 8 + 20);
                const boxH = 40;
                const tx = Math.min(
                  width - padding.right - boxW,
                  Math.max(padding.left, seg.x - boxW / 2)
                );
                const ty = Math.max(splitTop + 4, seg.y - boxH - 10);

                return (
                  <g style={{ pointerEvents: "none" }}>
                    <rect
                      x={tx}
                      y={ty}
                      width={boxW}
                      height={boxH}
                      rx={8}
                      fill="var(--surface)"
                      stroke={seg.color}
                      strokeWidth={1.4}
                      fillOpacity={0.96}
                    />
                    <text x={tx + 10} y={ty + 16} fontSize={10.5} fontWeight={700} fill={seg.color}>
                      {line1}
                    </text>
                    <text x={tx + 10} y={ty + 31} fontSize={9.5} fill="currentColor" opacity={0.75}>
                      {line2}
                    </text>
                  </g>
                );
              })()}
            </svg>
          );
        })() : (
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full select-none"
          style={{ minWidth: 320, maxWidth: "100%", height: "auto", display: "block" }}
          role="img"
          aria-label={T.annualYieldAxis}
          onMouseLeave={() => {
            setHoveredYear(null);
            setHoveredSegment(null);
          }}
        >
          {/* 水平網格與 Y 軸刻度 */}
          {yTicks.map((tick) => {
            const y = yOf(tick);
            const isZero = tick === 0;
            return (
              <g key={tick}>
                <line
                  x1={padding.left}
                  y1={y}
                  x2={width - padding.right}
                  y2={y}
                  stroke={isZero ? "currentColor" : "var(--line)"}
                  strokeDasharray={isZero ? undefined : "3 3"}
                  strokeWidth={isZero ? 1.25 : 1}
                  opacity={isZero ? 0.45 : 0.6}
                />
                <text
                  x={padding.left - 8}
                  y={y + 4}
                  textAnchor="end"
                  fontSize={11}
                  fill="currentColor"
                  opacity={isZero ? 0.85 : 0.65}
                  fontWeight={isZero ? 600 : 400}
                >
                  {tick % 1 === 0 ? `${tick}%` : `${tick.toFixed(1)}%`}
                </text>
              </g>
            );
          })}

          {/* 年度分組堆疊長條 */}
          {years.map((year, yi) => {
            const slotX = padding.left + yi * groupSlotW;
            const groupStartX = slotX + (groupSlotW - groupInnerW) / 2;
            const isHovered = hoveredYear === year;
            const isPartial = partialYears.has(year);
            const yearCrises = crisesByYear.get(year) ?? [];
            const hasCrisis = yearCrises.length > 0;

            return (
              <g
                key={year}
                onMouseEnter={() => setHoveredYear(year)}
                style={{ cursor: "pointer" }}
              >
                {/* 年度細垂直分隔線 */}
                {yi > 0 && (
                  <line
                    x1={slotX}
                    x2={slotX}
                    y1={padding.top}
                    y2={padding.top + plotH}
                    stroke="var(--line)"
                    strokeWidth={1}
                    strokeDasharray="2 3"
                    opacity={0.55}
                  />
                )}

                {/* 年度交替斑馬底紋（金融危機年度維持淡玫瑰紅底帶） */}
                <rect
                  x={slotX + 1.5}
                  y={padding.top}
                  width={Math.max(0, groupSlotW - 3)}
                  height={plotH}
                  rx={5}
                  fill={hasCrisis ? "#E11D48" : isHovered ? "var(--orchid-ink)" : "currentColor"}
                  fillOpacity={
                    hasCrisis
                      ? isHovered
                        ? 0.13
                        : 0.055
                      : isHovered
                      ? 0.07
                      : yi % 2 === 0
                      ? 0.035
                      : 0
                  }
                />

                {/* 危機年度頂部紅點標記（同年多筆事件顯示數字徽章） */}
                {hasCrisis && (
                  <g>
                    {isHovered && (
                      <line
                        x1={slotX + 6}
                        x2={slotX + groupSlotW - 6}
                        y1={padding.top}
                        y2={padding.top}
                        stroke="#DC2626"
                        strokeWidth={2}
                        strokeLinecap="round"
                      />
                    )}
                    <circle
                      cx={slotX + groupSlotW / 2}
                      cy={padding.top - 11}
                      r={yearCrises.length > 1 ? 7 : isHovered ? 5 : 4}
                      fill="#DC2626"
                      stroke="var(--surface)"
                      strokeWidth={1.5}
                    />
                    {yearCrises.length > 1 && (
                      <text
                        x={slotX + groupSlotW / 2}
                        y={padding.top - 7.5}
                        textAnchor="middle"
                        fontSize={8.5}
                        fontWeight={700}
                        fill="#FFFFFF"
                      >
                        {yearCrises.length}
                      </text>
                    )}
                  </g>
                )}

                {series.map((s, si) => {
                  const pt = lookup.get(s.symbol)?.get(year);
                  if (!pt) return null;
                  const divVal = pt.yieldPct !== null ? Math.max(0, pt.yieldPct) : 0;
                  const capVal = pt.capitalGainPct ?? null;
                  const totalVal =
                    pt.totalReturnPct !== undefined ? pt.totalReturnPct : pt.yieldPct;
                  if (totalVal === null) return null;

                  const color = colorOf(s.symbol, si);
                  const { code } = symbolLabel(s.symbol, lang, s.simulated);
                  const isBond = !!s.isBondEtf;
                  const barX = groupStartX + si * (barW + barGap);
                  const isDimmed = hoveredSymbol !== null && hoveredSymbol !== s.symbol;
                  const rx = Math.min(3.5, barW / 2);

                  // 堆疊順序：
                  // - 正資本利得：下半部＝資本利得（0 -> capVal），上半部＝殖利率（capVal -> capVal + divVal）
                  // - 負資本利得：下半部＝資本利得（0 軸下方 0 -> capVal），上半部＝殖利率（0 軸上方 0 -> divVal）
                  // - 純債 ETF：僅實心殖利率（0 -> divVal）
                  let capRect: { y: number; h: number; negative: boolean } | null = null;
                  if (capVal !== null && Math.abs(capVal) > 0.001) {
                    if (capVal > 0) {
                      const capTopY = yOf(capVal);
                      capRect = { y: capTopY, h: Math.max(2, zeroY - capTopY), negative: false };
                    } else {
                      const capBotY = yOf(capVal);
                      capRect = { y: zeroY, h: Math.max(2, capBotY - zeroY), negative: true };
                    }
                  }

                  let divRect: { y: number; h: number } | null = null;
                  if (divVal > 0) {
                    if (capVal !== null && capVal > 0) {
                      const stackTopY = yOf(capVal + divVal);
                      const capTopY = capRect ? capRect.y : yOf(capVal);
                      divRect = { y: stackTopY, h: Math.max(2, capTopY - stackTopY) };
                    } else {
                      const divTopY = yOf(divVal);
                      divRect = { y: divTopY, h: Math.max(2, zeroY - divTopY) };
                    }
                  }

                  // 頂端／底端加總標籤位置
                  const topMostY = divRect
                    ? divRect.y
                    : capRect && !capRect.negative
                    ? capRect.y
                    : zeroY;
                  const bottomMostY =
                    capRect && capRect.negative ? capRect.y + capRect.h : zeroY;

                  const isCapHovered =
                    hoveredSegment?.symbol === s.symbol &&
                    hoveredSegment?.year === year &&
                    hoveredSegment?.part === "capitalGain";
                  const isDivHovered =
                    hoveredSegment?.symbol === s.symbol &&
                    hoveredSegment?.year === year &&
                    hoveredSegment?.part === "yield";

                  return (
                    <g
                      key={s.symbol}
                      opacity={isDimmed ? 0.2 : 1}
                      onMouseEnter={() => setHoveredSymbol(s.symbol)}
                      onMouseLeave={() => {
                        setHoveredSymbol(null);
                        setHoveredSegment(null);
                      }}
                    >
                      {/* 下半部：年度資本利得（僅非純債 ETF） */}
                      {capRect && (
                        <rect
                          x={barX}
                          y={capRect.y}
                          width={barW}
                          height={capRect.h}
                          rx={divRect && !capRect.negative ? 0 : rx}
                          fill={color}
                          fillOpacity={isCapHovered ? 0.55 : pt.partial ? 0.22 : 0.34}
                          stroke={color}
                          strokeWidth={isCapHovered ? 1.8 : 1.1}
                          strokeDasharray={capRect.negative || pt.partial ? "3 2" : undefined}
                          onMouseEnter={() =>
                            setHoveredSegment({
                              symbol: s.symbol,
                              code,
                              year,
                              part: "capitalGain",
                              value: capVal!,
                              total: totalVal,
                              isBond,
                              x: barX + barW / 2,
                              y: capRect!.y + capRect!.h / 2,
                              color,
                            })
                          }
                          onMouseLeave={() => setHoveredSegment(null)}
                        />
                      )}

                      {/* 上半部：年度殖利率（實心） */}
                      {divRect && (
                        <rect
                          x={barX}
                          y={divRect.y}
                          width={barW}
                          height={divRect.h}
                          rx={rx}
                          fill={color}
                          fillOpacity={isDivHovered ? 1 : pt.partial ? 0.72 : 0.92}
                          stroke={isDivHovered ? "var(--foreground)" : "none"}
                          strokeWidth={isDivHovered ? 1.2 : 0}
                          onMouseEnter={() =>
                            setHoveredSegment({
                              symbol: s.symbol,
                              code,
                              year,
                              part: "yield",
                              value: pt.yieldPct ?? 0,
                              total: totalVal,
                              isBond,
                              x: barX + barW / 2,
                              y: divRect!.y + divRect!.h / 2,
                              color,
                            })
                          }
                          onMouseLeave={() => setHoveredSegment(null)}
                        />
                      )}

                      {/* 0% 彩色貼地基座標記（讓低值／0% 標的如 BIL 在每年仍清晰可見） */}
                      {!capRect && !divRect && (
                        <rect
                          x={barX}
                          y={zeroY - 1.5}
                          width={barW}
                          height={3}
                          rx={1.5}
                          fill={color}
                          fillOpacity={isDivHovered ? 1 : 0.8}
                          onMouseEnter={() =>
                            setHoveredSegment({
                              symbol: s.symbol,
                              code,
                              year,
                              part: "yield",
                              value: pt.yieldPct ?? 0,
                              total: totalVal,
                              isBond,
                              x: barX + barW / 2,
                              y: zeroY,
                              color,
                            })
                          }
                          onMouseLeave={() => setHoveredSegment(null)}
                        />
                      )}

                      {(showDirectLabels ||
                        (isHovered && (barPitch >= 10 || hoveredSymbol === s.symbol))) &&
                        renderBarValueLabel(
                          capVal !== null ? formatSignedPct(totalVal, 1) : `${totalVal.toFixed(1)}%`,
                          barX + barW / 2,
                          topMostY,
                          bottomMostY,
                          totalVal,
                          padding.top,
                          padding.top + plotH,
                          barPitch,
                          color,
                          barW >= 24 ? 10 : 9
                        )}
                    </g>
                  );
                })}

                {/* X 軸年度標籤（依寬度自動水平／-45°／-90° 防重疊） */}
                {renderYearLabel(
                  year,
                  slotX,
                  padding.top + plotH,
                  height - 14,
                  isHovered,
                  hasCrisis,
                  isPartial,
                  0.75
                )}
              </g>
            );
          })}

          {/* 滑鼠滑過上半部（殖利率）或下半部（資本利得）時的即時浮動數值提示 */}
          {hoveredSegment && (() => {
            const seg = hoveredSegment;
            const partLabel =
              seg.part === "yield" ? T.annualYieldDivLabel : T.annualYieldCapGainLabel;
            const valStr =
              seg.part === "yield"
                ? `${seg.value.toFixed(2)}%`
                : formatSignedPct(seg.value, 2);
            const totalStr = seg.isBond
              ? `${seg.total.toFixed(2)}%`
              : formatSignedPct(seg.total, 2);
            const line1 = `${seg.code} · ${partLabel} ${valStr}`;
            const line2 = seg.isBond
              ? `${seg.year}`
              : `${seg.year} · ${lang === "zh" ? "加總" : "Total"} ${totalStr}`;
            const boxW = Math.max(150, Math.max(line1.length, line2.length) * 8 + 20);
            const boxH = 40;
            const tx = Math.min(
              width - padding.right - boxW,
              Math.max(padding.left, seg.x - boxW / 2)
            );
            const ty = Math.max(padding.top + 4, seg.y - boxH - 10);

            return (
              <g style={{ pointerEvents: "none" }}>
                <rect
                  x={tx}
                  y={ty}
                  width={boxW}
                  height={boxH}
                  rx={8}
                  fill="var(--surface)"
                  stroke={seg.color}
                  strokeWidth={1.4}
                  fillOpacity={0.96}
                />
                <text
                  x={tx + 10}
                  y={ty + 16}
                  fontSize={10.5}
                  fontWeight={700}
                  fill={seg.color}
                >
                  {line1}
                </text>
                <text
                  x={tx + 10}
                  y={ty + 31}
                  fontSize={9.5}
                  fill="currentColor"
                  opacity={0.75}
                >
                  {line2}
                </text>
              </g>
            );
          })()}
        </svg>
        )}

        {/* 即時年度對比資訊列（固定高度預留危機列，避免滑鼠移入時版面跳動） */}
        <div className="mt-2 pt-2.5 border-t border-[var(--line)] flex flex-col gap-1.5 text-xs">
          {visibleCrises.length > 0 && (
            <div
              className="min-h-[32px] flex flex-wrap items-center gap-2 px-2.5 py-1 rounded-lg border transition-colors"
              style={
                (crisesByYear.get(activeYear)?.length ?? 0) > 0
                  ? {
                      background: "rgba(220, 38, 38, 0.08)",
                      borderColor: "rgba(220, 38, 38, 0.25)",
                      color: "#DC2626",
                    }
                  : {
                      background: "var(--background)",
                      borderColor: "transparent",
                      color: "var(--foreground-muted)",
                    }
              }
            >
              {(crisesByYear.get(activeYear)?.length ?? 0) > 0 ? (
                <>
                  <span className="font-bold">⚠️</span>
                  {(crisesByYear.get(activeYear) ?? []).map((c, idx) => (
                    <span key={c.date} className="font-medium">
                      {idx > 0 ? " · " : ""}
                      <span className="font-mono text-[11px] opacity-85 mr-1">{c.date}</span>
                      {lang === "zh" ? c.zh : c.en}
                    </span>
                  ))}
                </>
              ) : (
                <span className="opacity-65 text-[11px]">
                  {lang === "zh"
                    ? `${activeYear} 年無重大金融危機事件（移至下方紅點標籤可對應查看）`
                    : `No major crisis events in ${activeYear} (hover crisis tags below to inspect)`}
                </span>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <span className="font-semibold px-2 py-0.5 rounded-full bg-[var(--background)] border border-[var(--line)]">
            {activeYear}
            {partialYears.has(activeYear) ? "*" : ""}
          </span>
          {series.map((s, si) => {
            const pt = lookup.get(s.symbol)?.get(activeYear);
            const color = colorOf(s.symbol, si);
            const { code } = symbolLabel(s.symbol, lang, s.simulated);
            const isBond = !!s.isBondEtf;
            const totalVal =
              pt && pt.totalReturnPct !== undefined ? pt.totalReturnPct : pt?.yieldPct ?? null;

            return (
              <span
                key={s.symbol}
                className="inline-flex items-center gap-1.5 cursor-pointer"
                onMouseEnter={() => setHoveredSymbol(s.symbol)}
                onMouseLeave={() => setHoveredSymbol(null)}
              >
                <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ background: color }} />
                <span className="font-semibold">{code}</span>
                <span className="font-mono font-bold" style={{ color }}>
                  {totalVal !== null
                    ? isBond
                      ? `${totalVal.toFixed(2)}%`
                      : formatSignedPct(totalVal, 2)
                    : "—"}
                </span>
                {pt && !isBond && pt.capitalGainPct !== null && pt.capitalGainPct !== undefined ? (
                  <span className="opacity-70 text-[11px]">
                    ({T.annualYieldDivLabel} {pt.yieldPct !== null ? `${pt.yieldPct.toFixed(2)}%` : "—"} ＋{" "}
                    {T.annualYieldCapGainLabel} {formatSignedPct(pt.capitalGainPct, 2)})
                  </span>
                ) : pt && pt.payoutCount > 0 ? (
                  <span className="opacity-65 text-[11px]">
                    ({formatDivAmount(pt.totalDividend, s.currency)} · {pt.payoutCount}
                    {lang === "zh" ? "次" : "x"})
                  </span>
                ) : null}
              </span>
            );
          })}
          </div>
        </div>
      </div>

      {/* 歷史金融危機互動標籤列（雙向連動對應年度長條與矩陣表欄位） */}
      {visibleCrises.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 px-0.5 text-xs">
          {visibleCrises.map((c) => {
            const cYear = Number(c.date.slice(0, 4));
            const isActive = hoveredCrisisDate === c.date || hoveredYear === cYear;
            return (
              <button
                key={c.date}
                type="button"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border transition-colors cursor-pointer select-none text-xs font-medium"
                style={{
                  borderColor: isActive ? "#DC2626" : "var(--line)",
                  background: isActive ? "rgba(220, 38, 38, 0.08)" : "var(--surface)",
                  color: isActive ? "#DC2626" : "inherit",
                  boxShadow: isActive ? "0 1px 3px rgba(220, 38, 38, 0.15)" : "none",
                }}
                onMouseEnter={() => {
                  setHoveredCrisisDate(c.date);
                  setHoveredYear(cYear);
                }}
                onMouseLeave={() => {
                  setHoveredCrisisDate((cur) => (cur === c.date ? null : cur));
                  setHoveredYear((cur) => (cur === cYear ? null : cur));
                }}
                onClick={() => setHoveredYear(cYear)}
              >
                <span className="w-2 h-2 rounded-full bg-[#DC2626] shrink-0" />
                <span className="font-mono text-[11px] opacity-75">{c.date.slice(0, 7)}</span>
                <span>{lang === "zh" ? c.zh : c.en}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* 下方：年度殖利率（＋資本利得）明細矩陣表 */}
      <div className="w-full overflow-x-auto rounded-2xl border border-[var(--line)] bg-[var(--surface)] shadow-xs">
        <table className="w-full text-xs border-collapse">
          <thead>
            <tr className="border-b border-[var(--line)] bg-[var(--background)]/60">
              <th className="text-left py-2.5 px-3 font-semibold whitespace-nowrap">
                {lang === "zh" ? "標的" : "Symbol"}
              </th>
              {years.map((year) => {
                const yearCrises = crisesByYear.get(year) ?? [];
                const hasCrisis = yearCrises.length > 0;
                const isColHovered = hoveredYear === year;
                const crisisTitle = hasCrisis
                  ? yearCrises.map((c) => `${c.date} ${lang === "zh" ? c.zh : c.en}`).join("\n")
                  : undefined;
                return (
                  <th
                    key={year}
                    title={crisisTitle}
                    className="text-right py-2.5 px-2.5 font-semibold whitespace-nowrap cursor-pointer"
                    style={{
                      color: isColHovered
                        ? hasCrisis
                          ? "#DC2626"
                          : "var(--orchid-ink)"
                        : undefined,
                    }}
                    onMouseEnter={() => setHoveredYear(year)}
                    onMouseLeave={() => {
            setHoveredYear(null);
            setHoveredSegment(null);
          }}
                  >
                    <span className="inline-flex items-center justify-end gap-1">
                      {hasCrisis && (
                        <span className="w-1.5 h-1.5 rounded-full bg-[#DC2626] inline-block" />
                      )}
                      <span>
                        {year}
                        {partialYears.has(year) ? "*" : ""}
                      </span>
                    </span>
                  </th>
                );
              })}
              <th className="text-right py-2.5 px-3 font-bold whitespace-nowrap border-l border-[var(--line)]">
                {T.annualYieldPeriodAvg}
              </th>
            </tr>
          </thead>
          <tbody>
            {series.map((s, si) => {
              const color = colorOf(s.symbol, si);
              const { code, name } = symbolLabel(s.symbol, lang, s.simulated);
              const avg = periodAverages.get(s.symbol) ?? null;
              const isFocused = hoveredSymbol === s.symbol;
              const isBond = !!s.isBondEtf;

              return (
                <tr
                  key={s.symbol}
                  className="border-b border-[var(--line)] last:border-b-0 transition-colors"
                  style={{
                    background: isFocused ? "rgba(142, 79, 174, 0.05)" : undefined,
                  }}
                  onMouseEnter={() => setHoveredSymbol(s.symbol)}
                  onMouseLeave={() => setHoveredSymbol(null)}
                >
                  <td className="py-2 px-3 whitespace-nowrap">
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ background: color }} />
                      <div className="flex flex-col leading-tight">
                        <span className="font-semibold flex items-center gap-1.5">
                          <span>{code}</span>
                          {isBond && (
                            <span className="text-[9.5px] font-medium px-1.5 py-0.2 rounded bg-[var(--background)] border border-[var(--line)] opacity-75">
                              {T.annualYieldBondOnlyTag}
                            </span>
                          )}
                        </span>
                        {name && <span className="text-[10px] opacity-65 truncate max-w-[130px]">{name}</span>}
                      </div>
                    </div>
                  </td>

                  {years.map((year) => {
                    const pt = lookup.get(s.symbol)?.get(year);
                    const totalVal =
                      pt && pt.totalReturnPct !== undefined ? pt.totalReturnPct : pt?.yieldPct ?? null;
                    const capVal = pt?.capitalGainPct ?? null;
                    const intensity =
                      totalVal !== null && maxAbs > 0 ? Math.min(1, Math.abs(totalVal) / maxAbs) : 0;
                    const tintColor = totalVal !== null && totalVal < 0 ? "#DC2626" : color;

                    const tooltip =
                      pt && totalVal !== null
                        ? [
                            `${code} (${year}${pt.partial ? "*" : ""})`,
                            `${T.annualYieldDivLabel}: ${pt.yieldPct !== null ? `${pt.yieldPct.toFixed(2)}%` : "—"}`,
                            capVal !== null ? `${T.annualYieldCapGainLabel}: ${formatSignedPct(capVal, 2)}` : null,
                            `${T.annualYieldTotalDiv}: ${formatDivAmount(pt.totalDividend, s.currency)} (${pt.payoutCount})`,
                            `${T.annualYieldAvgPrice}: ${currencyPrefix(s.currency)}${pt.avgClose}`,
                          ]
                            .filter(Boolean)
                            .join("\n")
                        : undefined;

                    return (
                      <td
                        key={year}
                        className="py-2 px-2.5 text-right font-mono whitespace-nowrap"
                        title={tooltip}
                        style={{
                          background:
                            intensity > 0
                              ? `${tintColor}${Math.round(6 + intensity * 22)
                                  .toString(16)
                                  .padStart(2, "0")}`
                              : undefined,
                        }}
                        onMouseEnter={() => setHoveredYear(year)}
                        onMouseLeave={() => {
            setHoveredYear(null);
            setHoveredSegment(null);
          }}
                      >
                        {totalVal !== null ? (
                          <div className="flex flex-col items-end leading-tight">
                            <span
                              className={pt?.partial ? "opacity-80" : "font-semibold"}
                              style={{ color: totalVal < 0 ? "#DC2626" : undefined }}
                            >
                              {isBond ? `${totalVal.toFixed(2)}%` : formatSignedPct(totalVal, 2)}
                            </span>
                            {!isBond && capVal !== null && (
                              <span className="text-[10px] opacity-65">
                                {lang === "zh" ? "息" : "Y"} {pt?.yieldPct !== null && pt?.yieldPct !== undefined ? `${pt.yieldPct.toFixed(1)}%` : "—"} ·{" "}
                                {lang === "zh" ? "價" : "G"} {formatSignedPct(capVal, 1)}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="opacity-40">—</span>
                        )}
                      </td>
                    );
                  })}

                  <td className="py-2 px-3 text-right font-mono font-bold whitespace-nowrap border-l border-[var(--line)]">
                    {avg !== null ? (
                      <span style={{ color: avg < 0 ? "#DC2626" : undefined }}>
                        {isBond ? `${avg.toFixed(2)}%` : formatSignedPct(avg, 2)}
                      </span>
                    ) : (
                      <span className="opacity-40">—</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* 計算口徑說明 */}
      <p className="text-[11px] text-[var(--foreground-muted)] px-1 opacity-80">
        💡 {T.annualYieldFormulaNote}
      </p>
    </div>
  );
}
