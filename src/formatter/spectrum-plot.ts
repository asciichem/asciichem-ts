// Spectrum stick-plot SVG (asciichem-ruby#347): axes with ticks and
// unit labels, one stick per peak proportional to intensity, a
// title/type label, and accessible <title>/<desc>. Deterministic
// numeric formatting; a peak whose intensity is absent or non-numeric
// draws at the default intensity 1 (full height when no numeric
// intensities exist).
import { Spectrum } from "../model.js";

const WIDTH = 480;
const HEIGHT = 320;
const LEFT = 56;
const RIGHT = 20;
const TOP = 36;
const BOTTOM = 44;
const RIGHT_X = WIDTH - RIGHT;
const BOTTOM_Y = HEIGHT - BOTTOM;
const PLOT_WIDTH = RIGHT_X - LEFT;
const PLOT_HEIGHT = BOTTOM_Y - TOP;
const X_TICKS = 4;
const Y_TICKS = 3;
const FONT = "Helvetica, Arial, sans-serif";
const DEFAULT_INTENSITY = 1.0;

interface PlottedPeak {
  readonly x: number;
  readonly y: number;
}

interface PlotInfo {
  readonly label: string;
  readonly xLabel: string;
  readonly yLabel: string;
  readonly peaks: PlottedPeak[];
  readonly count: number;
  readonly low: number;
  readonly high: number;
  readonly maxY: number;
}

function escapeXml(text: string): string {
  return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeAttr(text: string): string {
  return escapeXml(text).replace(/"/g, "&quot;");
}

function numericValue(raw: string | undefined): number | undefined {
  const text = (raw ?? "").trim();
  if (text === "") return undefined;
  const value = Number(text);
  return Number.isFinite(value) ? value : undefined;
}

function peakIntensity(peak: { intensity?: string }): number {
  const raw = (peak.intensity ?? "").trim();
  if (raw === "") return DEFAULT_INTENSITY;
  const text = raw.endsWith("%") ? raw.slice(0, -1).trim() : raw;
  const value = numericValue(text);
  return value === undefined ? DEFAULT_INTENSITY : value;
}

function roundHalf(value: number, digits: number): number {
  const factor = 10 ** digits;
  const scaled = value * factor;
  const rounded = scaled >= 0 ? Math.floor(scaled + 0.5) : -Math.floor(-scaled + 0.5);
  return rounded / factor;
}

function formatPlotNumber(value: number): string {
  const normalized = value === 0 ? 0 : value;
  return String(normalized);
}

function plotNumber(value: number, digits: number): string {
  return formatPlotNumber(roundHalf(value, digits));
}

function scaleX(value: number, info: PlotInfo): string {
  const span = info.high - info.low;
  const pixel = LEFT + ((value - info.low) / span) * PLOT_WIDTH;
  return formatPlotNumber(roundHalf(pixel, 1));
}

function scaleY(value: number, info: PlotInfo): string {
  const clamped = value < 0 ? 0 : value;
  const pixel = BOTTOM_Y - (clamped / info.maxY) * PLOT_HEIGHT;
  return formatPlotNumber(roundHalf(pixel, 1));
}

function textTag(
  x: string | number,
  y: string | number,
  content: string,
  options: { size?: number; anchor?: string; weight?: number; extra?: string } = {},
): string {
  const attributes = [`x="${x}"`, `y="${y}"`];
  if (options.anchor !== undefined) attributes.push(`text-anchor="${options.anchor}"`);
  if (options.weight !== undefined) attributes.push(`font-weight="${options.weight}"`);
  if (options.extra !== undefined) attributes.push(options.extra);
  attributes.push(`font-family="${FONT}"`);
  attributes.push(`font-size="${options.size ?? 11}"`);
  attributes.push('fill="currentColor"');
  return `  <text ${attributes.join(" ")}>${escapeXml(content)}</text>`;
}

function lineTag(x1: string | number, y1: string | number, x2: string | number, y2: string | number, width: number): string {
  return `  <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="currentColor" stroke-width="${width}"/>`;
}

function axisLabel(defaultLabel: string, units: string | undefined): string {
  const trimmed = (units ?? "").trim();
  return trimmed === "" ? defaultLabel : `${defaultLabel} (${trimmed})`;
}

function plotInfo(spectrum: Spectrum): PlotInfo {
  const peaks: PlottedPeak[] = [];
  for (const peak of spectrum.peaks) {
    const x = numericValue(peak.position);
    if (x === undefined) continue;
    peaks.push({ x, y: peakIntensity(peak) });
  }
  const xs = peaks.map((peak) => peak.x);
  let low = 0.0;
  let high = 1.0;
  if (xs.length > 0) {
    low = Math.min(...xs);
    high = Math.max(...xs);
    if (high <= low) {
      low -= 1.0;
      high += 1.0;
    }
  }
  const ys = peaks.map((peak) => peak.y);
  const maxY = Math.max(DEFAULT_INTENSITY, ys.length > 0 ? Math.max(...ys) : DEFAULT_INTENSITY);
  const typeLabel = spectrum.technique !== undefined ? `spectrum[${spectrum.technique}]` : "spectrum";
  const title = (spectrum.params.title ?? "").trim();
  const label = title === "" ? typeLabel : `${typeLabel} — ${title}`;
  return {
    label,
    xLabel: axisLabel("position", spectrum.params.xunits),
    yLabel: axisLabel("intensity", spectrum.params.yunits),
    peaks,
    count: peaks.length,
    low,
    high,
    maxY,
  };
}

export function renderSpectrumPlot(spectrum: Spectrum): string {
  const info = plotInfo(spectrum);
  const lines: string[] = [];
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push(
    [
      '<svg xmlns="http://www.w3.org/2000/svg"',
      `width="${WIDTH}" height="${HEIGHT}"`,
      `viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img"`,
      `aria-label="${escapeAttr(`${info.label} stick plot`)}">`,
    ].join(" "),
  );
  lines.push(`  <title>${escapeXml(`${info.label} stick plot`)}</title>`);
  lines.push(
    `  <desc>${escapeXml(
      `${info.label} stick plot with ${info.count} peaks; x: ${info.xLabel}, y: ${info.yLabel}`,
    )}</desc>`,
  );
  lines.push('  <rect width="100%" height="100%" fill="transparent"/>');
  lines.push(textTag(LEFT, 22, info.label, { size: 14, weight: 600 }));
  lines.push(lineTag(LEFT, TOP, LEFT, BOTTOM_Y, 1));
  lines.push(lineTag(LEFT, BOTTOM_Y, RIGHT_X, BOTTOM_Y, 1));
  const span = info.high - info.low;
  for (let index = 0; index <= X_TICKS; index += 1) {
    const value = info.low + (span * index) / X_TICKS;
    const x = scaleX(value, info);
    lines.push(lineTag(x, BOTTOM_Y, x, BOTTOM_Y + 4, 1));
    lines.push(textTag(x, BOTTOM_Y + 17, plotNumber(value, 6), { anchor: "middle" }));
  }
  for (let index = 0; index <= Y_TICKS; index += 1) {
    const value = (info.maxY * index) / Y_TICKS;
    const y = scaleY(value, info);
    lines.push(lineTag(LEFT - 4, y, LEFT, y, 1));
    const labelY = roundHalf(Number(y) + 4, 1);
    lines.push(textTag(LEFT - 8, formatPlotNumber(labelY), plotNumber(value, 6), { anchor: "end" }));
  }
  lines.push(textTag(LEFT + PLOT_WIDTH / 2, HEIGHT - 8, info.xLabel, { anchor: "middle" }));
  const yLabelX = 14;
  const yLabelY = TOP + PLOT_HEIGHT / 2;
  lines.push(
    textTag(yLabelX, yLabelY, info.yLabel, {
      anchor: "middle",
      extra: `transform="rotate(-90 ${yLabelX} ${yLabelY})"`,
    }),
  );
  for (const peak of info.peaks) {
    const x = scaleX(peak.x, info);
    const y = scaleY(peak.y, info);
    lines.push(lineTag(x, BOTTOM_Y, x, y, 1.5));
  }
  lines.push("</svg>");
  return lines.join("\n");
}
