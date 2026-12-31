/**
 * 24-hour photoperiod SVG timeline, ramp overlay geometry, sub-tracks, and
 * interactive scrubber renderers for `custom:kraut-control-light-cycle-card`.
 */

import { html, nothing, svg, type TemplateResult } from "lit";

import { type HorizontalAxisTick, renderHorizontalAxis } from "../../components/x_axis.ts";
import type { LightCyclePayload } from "../../types.ts";
import {
  buildTimelineAriaLabel,
  describeTimelineMinute,
  formatHHMM,
  type LightCycleGeometry,
  MIN_RAMP_VISUAL_W,
  MINUTES_PER_DAY,
  minToPct,
  snapCursorLeftCss,
  type TimelineSegment,
} from "./geometry.ts";

const _SVG_W = 600;
const _SVG_H = 28;
const _AXIS_TICKS: readonly HorizontalAxisTick[] = [
  { pct: 0, label: "00:00", align: "start" },
  { pct: 25, label: "06:00", align: "mid" },
  { pct: 50, label: "12:00", align: "mid" },
  { pct: 75, label: "18:00", align: "mid" },
  { pct: 100, label: "24:00", align: "end" },
];

export interface RampOverlayRect {
  x: number;
  width: number;
}

export interface RampOverlayRects {
  sunrise: RampOverlayRect[];
  sunset: RampOverlayRect[];
}

export interface RenderLightCycleTimelineContext {
  data: LightCyclePayload;
  geom: LightCycleGeometry;
  liveMin: number;
  remainMin: number | null;
  lang: string;
  scrubMin: number | null;
  stageWidthPx: number | null;
  onBarPointerDown: (ev: PointerEvent) => void;
  onBarPointerMove: (ev: PointerEvent) => void;
  onBarPointerUp: (ev: PointerEvent) => void;
  onBarPointerCancel: (ev: PointerEvent) => void;
  onBarLostPointerCapture: (ev: PointerEvent) => void;
  onBarPointerLeave: (ev: PointerEvent) => void;
  onBarBlur: () => void;
  onBarKeyDown: (ev: KeyboardEvent, liveMin: number) => void;
}

function _toSvgX(min: number, svgW: number): number {
  if (!Number.isFinite(min)) return 0;
  return (Math.max(0, Math.min(MINUTES_PER_DAY, min)) / MINUTES_PER_DAY) * svgW;
}

/**
 * Compute sunrise and sunset SVG overlay rectangles without allowing visual-minimum
 * boosts to bleed outside their lit segment or overlap on short asymmetric cycles.
 */
export function computeRampOverlayRects(geom: LightCycleGeometry, svgW = _SVG_W): RampOverlayRects {
  if (!Number.isFinite(svgW) || svgW <= 0) {
    return { sunrise: [], sunset: [] };
  }
  const toX = (min: number): number => _toSvgX(min, svgW);
  const segSpan = (seg: TimelineSegment): number =>
    Math.max(0, toX(seg.endMin) - toX(seg.startMin));

  const totalLitW = geom.litSegments.reduce((acc, seg) => acc + segSpan(seg), 0);
  if (totalLitW <= 0) {
    return { sunrise: [], sunset: [] };
  }

  const naturalSunriseW = geom.sunriseSegments.reduce((acc, seg) => acc + segSpan(seg), 0);
  const naturalSunsetW = geom.sunsetSegments.reduce((acc, seg) => acc + segSpan(seg), 0);

  // Allocate visual-minimum boost strictly from un-ramped steady-lit width so asymmetric
  // ramps on short cycles never overlap each other or overtake the opposite ramp.
  const rampTargetW = Math.min(MIN_RAMP_VISUAL_W, totalLitW / 2);
  const freeLitW = Math.max(0, totalLitW - naturalSunriseW - naturalSunsetW);
  const wantSunriseExtra =
    geom.sunriseSegments.length > 0 ? Math.max(0, rampTargetW - naturalSunriseW) : 0;
  const wantSunsetExtra =
    geom.sunsetSegments.length > 0 ? Math.max(0, rampTargetW - naturalSunsetW) : 0;
  const totalWantExtra = wantSunriseExtra + wantSunsetExtra;
  const extraScale = totalWantExtra > freeLitW ? freeLitW / totalWantExtra : 1;
  const sunriseExtra = wantSunriseExtra * extraScale;
  const sunsetExtra = Math.min(wantSunsetExtra, Math.max(0, freeLitW - sunriseExtra));

  const sunrise: RampOverlayRect[] = [];
  const lastSunriseIdx = geom.sunriseSegments.length - 1;
  for (let i = 0; i < geom.sunriseSegments.length; i += 1) {
    const seg = geom.sunriseSegments[i];
    const x = toX(seg.startMin);
    const naturalW = Math.max(0, toX(seg.endMin) - x);
    if (naturalW <= 0) continue;
    const litSeg = geom.litSegments.find(
      (ls) => seg.startMin >= ls.startMin && seg.startMin < ls.endMin,
    );
    const maxLitW = litSeg ? Math.max(0, toX(litSeg.endMin) - x) : svgW - x;
    const boostedW = i === lastSunriseIdx ? naturalW + sunriseExtra : naturalW;
    const width = Math.min(svgW - x, maxLitW, boostedW);
    sunrise.push({ x, width });
  }

  const sunset: RampOverlayRect[] = [];
  for (let i = 0; i < geom.sunsetSegments.length; i += 1) {
    const seg = geom.sunsetSegments[i];
    const xEnd = toX(seg.endMin);
    const naturalW = Math.max(0, xEnd - toX(seg.startMin));
    if (naturalW <= 0) continue;
    const litSeg = geom.litSegments.find(
      (ls) => seg.endMin > ls.startMin && seg.endMin <= ls.endMin,
    );
    const maxLitW = litSeg ? Math.max(0, xEnd - toX(litSeg.startMin)) : xEnd;
    const boostedW = i === 0 ? naturalW + sunsetExtra : naturalW;
    const width = Math.min(xEnd, maxLitW, boostedW);
    const x = Math.max(0, xEnd - width);
    sunset.push({ x, width });
  }

  return { sunrise, sunset };
}

/** Render the 24h photoperiod timeline bar, sub-tracks, cursors, scrubber tip, and hour axis. */
export function renderLightCycleTimeline(ctx: RenderLightCycleTimelineContext): TemplateResult {
  const { data: d, geom, liveMin, remainMin, lang, scrubMin, stageWidthPx } = ctx;
  const nowPct = minToPct(liveMin);
  const nowText = formatHHMM(liveMin);
  const ariaLabel = buildTimelineAriaLabel(d, liveMin, remainMin, lang);
  const inspection = scrubMin !== null ? describeTimelineMinute(scrubMin, d, geom, lang) : null;
  const activeInspection = inspection ?? describeTimelineMinute(liveMin, d, geom, lang);
  const sliderValueText = `${activeInspection.timeText} · ${activeInspection.tags.join(" · ")}`;
  const scrubPct = inspection !== null ? minToPct(inspection.minute) : null;

  const rampRects = computeRampOverlayRects(geom, _SVG_W);
  const hasPurgeTrack = geom.purgeSegments.length > 0;
  const hasQuietTrack = geom.quietSegments.length > 0;
  const dpr = globalThis.devicePixelRatio ?? 1;
  const nowCursorLeft = snapCursorLeftCss(nowPct, stageWidthPx, dpr, 4);
  const scrubCursorLeft =
    scrubPct !== null ? snapCursorLeftCss(scrubPct, stageWidthPx, dpr, 2) : null;

  return html`
    <div class="lc-timeline">
      <div class="lc-now-track" aria-hidden="true">
        <span
          class="lc-now-lbl ${inspection ? "is-dimmed" : ""}"
          style="left:clamp(16px, ${nowPct.toFixed(2)}%, calc(100% - 16px))"
        >
          ${nowText}
        </span>
        ${
          inspection && scrubPct !== null
            ? html`
              <span
                class="kc-chip is-compact lc-scrub-tip"
                style="--lc-scrub-x:${scrubPct.toFixed(2)}%"
              >
                <strong>${inspection.timeText}</strong>
                <span class="lc-scrub-tip-tags">· ${inspection.tags.join(" · ")}</span>
              </span>
            `
            : nothing
        }
      </div>
      <span
        class="kc-sr-only"
        data-sr-live="true"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        ${inspection ? sliderValueText : ""}
      </span>

      <!-- Keep the 24h clock slider physically 00:00 -> 24:00 left-to-right even in RTL locales. -->
      <div
        class="lc-bar-stage"
        dir="ltr"
        role="slider"
        tabindex="0"
        aria-orientation="horizontal"
        aria-valuemin="0"
        aria-valuemax=${MINUTES_PER_DAY - 1}
        aria-valuenow=${activeInspection.minute}
        aria-valuetext=${sliderValueText}
        aria-label=${ariaLabel}
        @pointerdown=${ctx.onBarPointerDown}
        @pointermove=${ctx.onBarPointerMove}
        @pointerup=${ctx.onBarPointerUp}
        @pointercancel=${ctx.onBarPointerCancel}
        @lostpointercapture=${ctx.onBarLostPointerCapture}
        @pointerleave=${ctx.onBarPointerLeave}
        @blur=${ctx.onBarBlur}
        @keydown=${(ev: KeyboardEvent) => ctx.onBarKeyDown(ev, liveMin)}
      >
        <div class="lc-svg-wrap">
          <svg
            class="lc-svg"
            viewBox="0 0 ${_SVG_W} ${_SVG_H}"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="lc-lit-grad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#fbbf24"></stop>
                <stop offset="100%" stop-color="#f59e0b"></stop>
              </linearGradient>
              <linearGradient id="lc-sunrise-grad" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stop-color="#312e81" stop-opacity="0.92"></stop>
                <stop offset="48%" stop-color="#ea580c" stop-opacity="0.72"></stop>
                <stop offset="100%" stop-color="#fbbf24" stop-opacity="0"></stop>
              </linearGradient>
              <linearGradient id="lc-sunset-grad" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stop-color="#f59e0b" stop-opacity="0"></stop>
                <stop offset="52%" stop-color="#ea580c" stop-opacity="0.72"></stop>
                <stop offset="100%" stop-color="#312e81" stop-opacity="0.92"></stop>
              </linearGradient>
            </defs>

            <!-- Dark-period base track -->
            <rect x="0" y="0" width="${_SVG_W}" height="${_SVG_H}" fill="#263159"></rect>

            <!-- Lit segments (supports overnight wrap) -->
            ${geom.litSegments.map((seg) => {
              const x = _toSvgX(seg.startMin, _SVG_W);
              const w = Math.max(1, _toSvgX(seg.endMin, _SVG_W) - x);
              return svg`<rect x="${x}" y="0" width="${w}" height="${_SVG_H}" fill="url(#lc-lit-grad)"></rect>`;
            })}

            <!-- Sunrise & sunset ramp overlays (clamped without overlapping opposite ramp) -->
            ${rampRects.sunrise.map(
              (rect) =>
                svg`<rect x="${rect.x}" y="0" width="${rect.width}" height="${_SVG_H}" fill="url(#lc-sunrise-grad)"></rect>`,
            )}
            ${rampRects.sunset.map(
              (rect) =>
                svg`<rect x="${rect.x}" y="0" width="${rect.width}" height="${_SVG_H}" fill="url(#lc-sunset-grad)"></rect>`,
            )}
          </svg>
        </div>

        <!-- Dedicated sub-tracks for Pre-Dark Purge & Quiet Hours (no mobile collapse / ramp clash) -->
        ${
          hasPurgeTrack || hasQuietTrack
            ? html`
              <div class="lc-subtracks" aria-hidden="true">
                ${
                  hasPurgeTrack
                    ? html`
                      <div class="lc-subtrack">
                        ${geom.purgeSegments.map((seg) => {
                          const leftPct = minToPct(seg.startMin);
                          const widthPct = minToPct(seg.endMin - seg.startMin);
                          return html`
                            <span
                              class="lc-subseg is-purge ${d.in_pre_dark_purge ? "is-active" : ""}"
                              style="left:${leftPct.toFixed(2)}%;width:${widthPct.toFixed(2)}%"
                            ></span>
                          `;
                        })}
                      </div>
                    `
                    : nothing
                }
                ${
                  hasQuietTrack
                    ? html`
                      <div class="lc-subtrack">
                        ${geom.quietSegments.map((seg) => {
                          const leftPct = minToPct(seg.startMin);
                          const widthPct = minToPct(seg.endMin - seg.startMin);
                          return html`
                            <span
                              class="lc-subseg is-quiet"
                              style="left:${leftPct.toFixed(2)}%;width:${widthPct.toFixed(2)}%"
                            ></span>
                          `;
                        })}
                      </div>
                    `
                    : nothing
                }
              </div>
            `
            : nothing
        }

        <!-- Device-pixel-snapped live wall-clock cursor with symmetric halo -->
        <div
          class="lc-now-cursor"
          style="left:${nowCursorLeft}"
          aria-hidden="true"
        ></div>

        ${
          scrubCursorLeft !== null
            ? html`
              <div
                class="lc-scrub-cursor"
                style="left:${scrubCursorLeft}"
                aria-hidden="true"
              ></div>
            `
            : nothing
        }
      </div>

      <!-- Pixel-aligned ticks & HTML hour axis labels -->
      ${renderHorizontalAxis(_AXIS_TICKS)}
    </div>
  `;
}
