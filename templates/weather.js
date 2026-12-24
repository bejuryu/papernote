import { DEFAULT_WEATHER_CITY, SAMPLE_HOURS, WEATHER_COND } from "../adapter/weather_api.js";
import { PAPER_SPEC, TEXT_ALIGN, clamp } from "../core/protocol.js";
import { drawDashedRule, drawLabel, drawReceiptHeader, formatLocalDateTime, measureReceiptHeader, renderReceipt } from "../core/raster.js";

const WEATHER_LAYOUT = Object.freeze({
  PAD_X: 14, BOTTOM_PAD: 12, TITLE_SCALE: 1.08, TEMP_SCALE: 2.35, TEMP_MAX_PX: 72,
  INFO_SCALE: 0.82, INFO_MIN_PX: 12, INFO_LINE_SCALE: 1.36, CHART_LABEL_SCALE: 0.68, CHART_LABEL_MIN_PX: 11,
  HERO_MIN_H: 82, HERO_PAD_H: 22, HERO_ICON_OFFSET_X: 44, HERO_ICON_RATIO_Y: 0.52,
  HERO_TEMP_INSET_R: 2, HERO_TEMP_RESERVED_W: 90, HERO_TEMP_ASCENT_RATIO: 0.36,
  INFO_TOP_GAP: 4, DIVIDER_TOP_GAP: 12, CHART_TOP_GAP: 14,
  BAR_MIN_H: 10, BAR_SPAN_H: 26, BAR_MAX_W: 24, BAR_WIDTH_RATIO: 0.45, BAR_VALUE_GAP: 6, BAR_TIME_GAP: 6, COL_LABEL_PAD: 4,
});
const DIURNAL_OFFSETS = Object.freeze([-6, -3, 2, 4, 0, -4]);

const ICON_SPEC = Object.freeze({
  STROKE_W: 3, SUN_R: 17, SUN_RAYS: 8, RAY_INNER_R: 23, RAY_OUTER_R: 31,
  CLOUD_L: Object.freeze({ dx: -12, dy: 2, r: 15, a0: 0.5, a1: 1.5 }),
  CLOUD_T: Object.freeze({ dx: 4, dy: -8, r: 17, a0: 1, a1: 2 }),
  CLOUD_R: Object.freeze({ dx: 20, dy: 2, r: 13, a0: 1.5, a1: 0.5 }),
  RAIN_X: Object.freeze([-12, 4, 20]), RAIN_Y0: 22, RAIN_Y1: 34, RAIN_DX: -4,
  SNOW_FONT: "700 20px monospace", SNOW_TEXT: "* * *", SNOW_DX: 4, SNOW_DY: 36,
});

function drawWeatherIcon(ctx, cond, cx, cy) {
  ctx.lineWidth = ICON_SPEC.STROKE_W;
  if (cond === WEATHER_COND.SUN) {
    ctx.beginPath();
    ctx.arc(cx, cy, ICON_SPEC.SUN_R, 0, Math.PI * 2);
    ctx.stroke();
    for (let i = 0; i < ICON_SPEC.SUN_RAYS; i++) {
      const a = (i * Math.PI * 2) / ICON_SPEC.SUN_RAYS;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * ICON_SPEC.RAY_INNER_R, cy + Math.sin(a) * ICON_SPEC.RAY_INNER_R);
      ctx.lineTo(cx + Math.cos(a) * ICON_SPEC.RAY_OUTER_R, cy + Math.sin(a) * ICON_SPEC.RAY_OUTER_R);
      ctx.stroke();
    }
    return;
  }
  const { CLOUD_L: L, CLOUD_T: T, CLOUD_R: R } = ICON_SPEC;
  ctx.beginPath();
  ctx.arc(cx + L.dx, cy + L.dy, L.r, Math.PI * L.a0, Math.PI * L.a1);
  ctx.arc(cx + T.dx, cy + T.dy, T.r, Math.PI * T.a0, Math.PI * T.a1);
  ctx.arc(cx + R.dx, cy + R.dy, R.r, Math.PI * R.a0, Math.PI * R.a1);
  ctx.closePath();
  ctx.stroke();
  if (cond === WEATHER_COND.RAIN) {
    for (const dx of ICON_SPEC.RAIN_X) {
      ctx.beginPath();
      ctx.moveTo(cx + dx, cy + ICON_SPEC.RAIN_Y0);
      ctx.lineTo(cx + dx + ICON_SPEC.RAIN_DX, cy + ICON_SPEC.RAIN_Y1);
      ctx.stroke();
    }
  } else if (cond === WEATHER_COND.SNOW) {
    ctx.font = ICON_SPEC.SNOW_FONT;
    ctx.textAlign = TEXT_ALIGN.CENTER;
    ctx.fillText(ICON_SPEC.SNOW_TEXT, cx + ICON_SPEC.SNOW_DX, cy + ICON_SPEC.SNOW_DY);
  }
}

export function renderWeather(state) {
  return renderReceipt(state, WEATHER_LAYOUT.PAD_X, ({ base, bold, padX, contentW }) => {
    const L = WEATHER_LAYOUT;
    const header = measureReceiptHeader(base, L.TITLE_SCALE);
    const tempSize = Math.min(L.TEMP_MAX_PX, Math.round(base * L.TEMP_SCALE));
    const infoSize = Math.max(L.INFO_MIN_PX, Math.round(base * L.INFO_SCALE));
    const labelSize = Math.max(L.CHART_LABEL_MIN_PX, Math.round(base * L.CHART_LABEL_SCALE));

    const heroTopY = header.ruleY + 3;
    const heroH = Math.max(L.HERO_MIN_H, tempSize + L.HERO_PAD_H);
    const info1Y = heroTopY + heroH + infoSize + L.INFO_TOP_GAP;
    const info2Y = info1Y + Math.round(infoSize * L.INFO_LINE_SCALE);
    const dividerY = info2Y + L.DIVIDER_TOP_GAP;
    const barBaseY = dividerY + labelSize + L.CHART_TOP_GAP + L.BAR_MIN_H + L.BAR_SPAN_H;
    const timeY = barBaseY + labelSize + L.BAR_TIME_GAP;

    const safeTemp = Number.isFinite(Number(state.temp)) ? Math.round(Number(state.temp)) : 0;
    const hourly = state.hourly?.length
      ? state.hourly
      : SAMPLE_HOURS.map((h, i) => ({ label: `${String(h).padStart(2, "0")}h`, temp: safeTemp + (DIURNAL_OFFSETS[i] ?? 0) }));

    return {
      height: timeY + L.BOTTOM_PAD,
      draw(ctx) {
        const cityLabel = (state.city || DEFAULT_WEATHER_CITY).trim().toUpperCase() || DEFAULT_WEATHER_CITY.toUpperCase();
        drawReceiptHeader(ctx, { title: `${cityLabel} 날씨`, meta: formatLocalDateTime(), font: state.font, bold, padX, contentW, metrics: header });
        drawWeatherIcon(ctx, state.cond || WEATHER_COND.CLOUD, padX + L.HERO_ICON_OFFSET_X, heroTopY + Math.round(heroH * L.HERO_ICON_RATIO_Y));
        drawLabel(ctx, `${safeTemp}°C`, PAPER_SPEC.WIDTH_PX - padX - L.HERO_TEMP_INSET_R, heroTopY + Math.round(heroH * 0.5) + Math.round(tempSize * L.HERO_TEMP_ASCENT_RATIO), {
          font: state.font, size: tempSize, bold: true, align: TEXT_ALIGN.RIGHT, maxWidth: contentW - L.HERO_TEMP_RESERVED_W,
        });
        drawLabel(ctx, state.minmax || "", padX, info1Y, { font: state.font, size: infoSize, bold, align: TEXT_ALIGN.LEFT, maxWidth: contentW });
        drawLabel(ctx, state.extra || "", padX, info2Y, { font: state.font, size: infoSize, bold, align: TEXT_ALIGN.LEFT, maxWidth: contentW });
        drawDashedRule(ctx, dividerY, padX);

        const temps = hourly.map((h) => (Number.isFinite(Number(h.temp)) ? Number(h.temp) : 0));
        const minT = Math.min(...temps);
        const span = Math.max(1, Math.max(...temps) - minT);
        const colStep = contentW / hourly.length;
        const barW = Math.min(L.BAR_MAX_W, Math.floor(colStep * L.BAR_WIDTH_RATIO));
        const labelStyle = { font: state.font, size: labelSize, bold, align: TEXT_ALIGN.CENTER, maxWidth: Math.floor(colStep - L.COL_LABEL_PAD) };

        hourly.forEach((h, i) => {
          const cx = padX + colStep * (i + 0.5);
          const barH = Math.round(L.BAR_MIN_H + clamp((temps[i] - minT) / span, 0, 1) * L.BAR_SPAN_H);
          ctx.fillRect(Math.round(cx - barW / 2), barBaseY - barH, barW, barH);
          drawLabel(ctx, `${Math.round(temps[i])}°`, cx, barBaseY - L.BAR_VALUE_GAP - barH, labelStyle);
          drawLabel(ctx, h.label, cx, timeY, labelStyle);
        });
      },
    };
  });
}
