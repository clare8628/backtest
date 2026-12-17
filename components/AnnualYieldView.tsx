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
  const height = 360;
  const padding = { top: 36, right: 24, bottom: 42, left: 56 };
  const plotW = width - padding.left - padding.right;
  const plotH = height - padding.top - padding.bottom;

  const { yMin, yMax, ticks: yTicks } = niceBounds(rawMin, rawMax);
  const ySpan = Math.max(1e-6, yMax - yMin);
  const yOf = (val: number) => padding.top + ((yMax - val) / ySpan) * plotH;
  const zeroY = yOf(0);

  const groupSlotW = plotW / years.length;
  const groupInnerW = Math.min(groupSlotW * 0.78, Math.max(40, series.length * 34));
  const barGap = series.length > 1 ? Math.min(4, groupInnerW * 0.08) : 0;
  const barW = Math.max(5, (groupInnerW - barGap * (series.length - 1)) / series.length);
  const showDirectLabels = years.length * series.length <= 36 && barW >= 18;

  const activeYear = hoveredYear ?? years[years.length - 1];

  return (
    <div className="flex flex-col gap-3">
      {/* 上方：純 SVG 年度堆疊分組長條圖（股票型＝殖利率＋資本利得；純債＝僅殖利率） */}
      <div className="relative w-full rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-3 shadow-xs overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 pb-1 text-[11px] opacity-80">
          <span className="font-semibold">{T.annualYieldAxis}</span>
          {hasStackedSeries && (
            <div className="flex items-center gap-3">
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
        </div>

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
                {/* 年度感應底區（有金融危機的年度加上極淡玫瑰紅底帶） */}
                <rect
                  x={slotX + 2}
                  y={padding.top}
                  width={Math.max(0, groupSlotW - 4)}
                  height={plotH}
                  rx={6}
                  fill={hasCrisis ? "#E11D48" : isHovered ? "var(--orchid-ink)" : "transparent"}
                  fillOpacity={
                    hasCrisis ? (isHovered ? 0.12 : 0.045) : isHovered ? 0.06 : 0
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
                  const labelY =
                    totalVal >= 0
                      ? Math.max(padding.top + 10, topMostY - 5)
                      : Math.min(padding.top + plotH - 2, bottomMostY + 11);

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

                      {(showDirectLabels || isHovered) && (
                        <text
                          x={barX + barW / 2}
                          y={labelY}
                          textAnchor="middle"
                          fontSize={barW >= 24 ? 10 : 9}
                          fontWeight={600}
                          fill={color}
                          style={{ pointerEvents: "none" }}
                        >
                          {capVal !== null ? formatSignedPct(totalVal, 1) : `${totalVal.toFixed(1)}%`}
                        </text>
                      )}
                    </g>
                  );
                })}

                {/* X 軸年度標籤 */}
                <text
                  x={slotX + groupSlotW / 2}
                  y={height - 14}
                  textAnchor="middle"
                  fontSize={11}
                  fontWeight={isHovered || hasCrisis ? 700 : 500}
                  fill={hasCrisis && isHovered ? "#DC2626" : "currentColor"}
                  opacity={isHovered ? 1 : 0.75}
                >
                  {year}
                  {isPartial ? "*" : ""}
                </text>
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
