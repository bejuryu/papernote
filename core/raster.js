import { buildFontCss } from "./fonts.js";
import { CONTROL_RANGE, PAPER_SPEC, TEXT_ALIGN, clamp, findContentRowBounds } from "./protocol.js";

export const PREVIEW_PALETTE = Object.freeze({ PAPER_RGB: [250, 249, 245], INK_RGB: [20, 20, 20] });
export const RULE_STYLE = Object.freeze({ SOLID: "solid", DASHED: "dashed" });

const CANVAS_SPEC = Object.freeze({
  CONTEXT_2D: "2d", BG_COLOR: "#ffffff", FG_COLOR: "#000000", MEASURE_HEIGHT: 64, SUPERSAMPLE_SCALE: 2,
});
const LUMA_WEIGHT = Object.freeze({ R: 0.299, G: 0.587, B: 0.114 });

const DRAW_SPEC = Object.freeze({
  RULE_THICKNESS: 2, HEADER_RULE_THICKNESS: 3, DASH_LEN: 6, DASH_STEP: 10,
  SPROCKET_RADIUS: 6, SPROCKET_STEP: 26, SPROCKET_CENTER_X: 14, SPROCKET_RAIL_X: 26,
  SPROCKET_PAD_X: 34, SPROCKET_INSET_Y: 8, SPROCKET_LINE_W: 2,
  CHECK_STROKE_RATIO: 0.13, CHECK_MIN_STROKE: 2,
  CHECK_POINTS: Object.freeze([[0.2, 0.52], [0.44, 0.78], [0.82, 0.24]]),
  ELLIPSIS: "…", METRIC_SAMPLE: "가Ag0",
});

const RECEIPT_HEADER = Object.freeze({
  TOP_PAD: 10, RULE_GAP: 10, BOTTOM_GAP: 12, DATE_SCALE: 0.76, MIN_DATE_PX: 12, TITLE_RATIO: 0.58, META_RATIO: 0.4,
});

const BINARIZE_SPEC = Object.freeze({
  BINS: 256, GAMMA: 2.2, DOT_GAIN: 0.94, BINARY_MID: 128,
  LOCAL_RADIUS: 2, LOCAL_GAIN: 0.22, LOCAL_MAX_DELTA: 18, PURE_BLACK_MAX: 16, PURE_WHITE_MIN: 248,
});

const LINEAR_INK_LUT = Float64Array.from({ length: BINARIZE_SPEC.BINS }, (_, i) =>
  1 - Math.pow(i / (BINARIZE_SPEC.BINS - 1), BINARIZE_SPEC.GAMMA)
);

const packRgba32 = ([r, g, b]) => new Uint32Array(new Uint8ClampedArray([r, g, b, 255]).buffer)[0];
const PAPER_RGBA32 = packRgba32(PREVIEW_PALETTE.PAPER_RGB);
const INK_RGBA32 = packRgba32(PREVIEW_PALETTE.INK_RGB);

const SEGMENTER = typeof Intl !== "undefined" && Intl.Segmenter ? new Intl.Segmenter("ko", { granularity: "grapheme" }) : null;
const splitGraphemes = (text) => (SEGMENTER ? Array.from(SEGMENTER.segment(text), (s) => s.segment) : Array.from(text));

const createCanvasSurface = (width, height) =>
  typeof OffscreenCanvas !== "undefined"
    ? new OffscreenCanvas(width, height)
    : Object.assign(document.createElement("canvas"), { width, height });

let sharedMeasureCtx = null;
export function getMeasureContext() {
  if (!sharedMeasureCtx) {
    sharedMeasureCtx = createCanvasSurface(PAPER_SPEC.WIDTH_PX, CANVAS_SPEC.MEASURE_HEIGHT).getContext(CANVAS_SPEC.CONTEXT_2D);
  }
  return sharedMeasureCtx;
}

export function getGlyphCenterOffset(ctx, fontCss) {
  ctx.font = fontCss;
  const m = ctx.measureText(DRAW_SPEC.METRIC_SAMPLE);
  return Number.isFinite(m.actualBoundingBoxAscent) && Number.isFinite(m.actualBoundingBoxDescent)
    ? (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2
    : 0;
}

export function parseInlineRuns(text, defaultBold) {
  const runs = String(text || "").split(/(\*\*[^*]+\*\*)/g).filter(Boolean).map((p) =>
    p.startsWith("**") && p.endsWith("**") && p.length > 4
      ? { text: p.slice(2, -2), bold: true }
      : { text: p, bold: defaultBold }
  );
  return runs.length ? runs : [{ text: "", bold: defaultBold }];
}

export function measureRunsWidth(ctx, lineRuns, fontEntry, size) {
  let width = 0;
  for (const run of lineRuns) {
    ctx.font = buildFontCss(fontEntry, size, run.bold);
    width += ctx.measureText(run.text).width;
  }
  return width;
}

export function wrapRuns(ctx, runs, fontEntry, size, maxWidth) {
  const lines = [];
  let line = [];
  let lineWidth = 0;
  for (const run of runs) {
    ctx.font = buildFontCss(fontEntry, size, run.bold);
    let buf = "";
    let bufWidth = 0;
    for (const ch of splitGraphemes(run.text)) {
      const nextWidth = ctx.measureText(buf + ch).width;
      if (lineWidth - bufWidth + nextWidth > maxWidth && (line.length > 0 || buf.length > 0)) {
        if (buf) line.push({ text: buf, bold: run.bold });
        lines.push(line);
        line = [];
        buf = ch;
        bufWidth = ctx.measureText(ch).width;
        lineWidth = bufWidth;
      } else {
        buf += ch;
        lineWidth = lineWidth - bufWidth + nextWidth;
        bufWidth = nextWidth;
      }
    }
    if (buf) line.push({ text: buf, bold: run.bold });
  }
  if (line.length || !lines.length) lines.push(line);
  return lines;
}

export function drawRuns(ctx, lineRuns, fontEntry, size, x, baselineY) {
  let curX = x;
  for (const run of lineRuns) {
    ctx.font = buildFontCss(fontEntry, size, run.bold);
    ctx.fillText(run.text, curX, baselineY);
    curX += ctx.measureText(run.text).width;
  }
}

export function truncateText(ctx, text, maxWidth) {
  const str = String(text || "");
  if (!str || maxWidth <= 0 || ctx.measureText(str).width <= maxWidth) return str;
  const glyphs = splitGraphemes(str);
  while (glyphs.length && ctx.measureText(glyphs.join("") + DRAW_SPEC.ELLIPSIS).width > maxWidth) glyphs.pop();
  return glyphs.length ? glyphs.join("") + DRAW_SPEC.ELLIPSIS : "";
}

export const getContentPadX = (basePadX, sprocket) => (sprocket ? DRAW_SPEC.SPROCKET_PAD_X : basePadX);
export const resolveTextDefaults = (state) => ({
  base: Number(state.fontSize) || CONTROL_RANGE.FONT_SIZE.default,
  bold: state.bold !== false,
});

export function computeAlignedX(originX, maxWidth, contentWidth, align) {
  if (align === TEXT_ALIGN.CENTER) return originX + Math.max(0, Math.floor((maxWidth - contentWidth) / 2));
  if (align === TEXT_ALIGN.RIGHT) return originX + Math.max(0, Math.floor(maxWidth - contentWidth));
  return originX;
}

export function drawLabel(ctx, text, x, y, { font, size, bold = true, align = TEXT_ALIGN.LEFT, maxWidth }) {
  ctx.textAlign = align;
  ctx.font = buildFontCss(font, size, bold);
  ctx.fillText(maxWidth !== undefined ? truncateText(ctx, text, maxWidth) : String(text || ""), x, y);
}

export function measureReceiptHeader(baseSize, titleScale) {
  const titleSize = Math.round(baseSize * titleScale);
  const metaSize = Math.max(RECEIPT_HEADER.MIN_DATE_PX, Math.round(baseSize * RECEIPT_HEADER.DATE_SCALE));
  const baselineY = RECEIPT_HEADER.TOP_PAD + titleSize;
  const ruleY = baselineY + RECEIPT_HEADER.RULE_GAP;
  return { titleSize, metaSize, baselineY, ruleY, nextY: ruleY + DRAW_SPEC.HEADER_RULE_THICKNESS + RECEIPT_HEADER.BOTTOM_GAP };
}

export function drawReceiptHeader(ctx, { title, meta, font, bold, padX, contentW, metrics }) {
  drawLabel(ctx, title, padX, metrics.baselineY, {
    font, size: metrics.titleSize, bold: true, align: TEXT_ALIGN.LEFT, maxWidth: Math.round(contentW * RECEIPT_HEADER.TITLE_RATIO),
  });
  if (meta) {
    drawLabel(ctx, meta, PAPER_SPEC.WIDTH_PX - padX, metrics.baselineY, {
      font, size: metrics.metaSize, bold, align: TEXT_ALIGN.RIGHT, maxWidth: Math.round(contentW * RECEIPT_HEADER.META_RATIO),
    });
  }
  drawSolidRule(ctx, metrics.ruleY, padX, DRAW_SPEC.HEADER_RULE_THICKNESS);
}

export const formatLocalIsoDate = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const formatLocalDateTime = (d = new Date()) =>
  `${formatLocalIsoDate(d)} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

export const drawSolidRule = (ctx, y, padX, thickness = DRAW_SPEC.RULE_THICKNESS) =>
  ctx.fillRect(padX, y, PAPER_SPEC.WIDTH_PX - padX * 2, thickness);

export function drawDashedRule(ctx, y, padX, thickness = DRAW_SPEC.RULE_THICKNESS) {
  for (let x = padX; x < PAPER_SPEC.WIDTH_PX - padX; x += DRAW_SPEC.DASH_STEP) {
    ctx.fillRect(x, y, Math.min(DRAW_SPEC.DASH_LEN, PAPER_SPEC.WIDTH_PX - padX - x), thickness);
  }
}

export const drawRule = (ctx, y, padX, style = RULE_STYLE.SOLID, thickness = DRAW_SPEC.RULE_THICKNESS) =>
  (style === RULE_STYLE.DASHED ? drawDashedRule : drawSolidRule)(ctx, y, padX, thickness);

export function drawBullet(ctx, cx, centerY, radius) {
  ctx.beginPath();
  ctx.arc(cx, Math.round(centerY), radius, 0, Math.PI * 2);
  ctx.fill();
}

export function drawCheckbox(ctx, x, centerY, size, checked, thickness = DRAW_SPEC.RULE_THICKNESS) {
  const topY = Math.round(centerY - size / 2);
  ctx.fillRect(x, topY, size, thickness);
  ctx.fillRect(x, topY + size - thickness, size, thickness);
  ctx.fillRect(x, topY, thickness, size);
  ctx.fillRect(x + size - thickness, topY, thickness, size);
  if (!checked) return;
  ctx.lineWidth = Math.max(DRAW_SPEC.CHECK_MIN_STROKE, Math.round(size * DRAW_SPEC.CHECK_STROKE_RATIO));
  ctx.beginPath();
  DRAW_SPEC.CHECK_POINTS.forEach(([px, py], i) => {
    const gx = x + Math.round(size * px);
    const gy = topY + Math.round(size * py);
    if (i === 0) ctx.moveTo(gx, gy);
    else ctx.lineTo(gx, gy);
  });
  ctx.stroke();
}

export function parseChecklistLine(raw) {
  const m = String(raw || "").trim().match(/^(?:[-*]\s+)?\[([ xX])\]\s*(.*)$/);
  return m ? { checked: m[1].toLowerCase() === "x", text: m[2] } : null;
}

function drawSprocketBorders(ctx, height) {
  const { SPROCKET_LINE_W, SPROCKET_CENTER_X, SPROCKET_RADIUS, SPROCKET_STEP, SPROCKET_RAIL_X, SPROCKET_INSET_Y } = DRAW_SPEC;
  const minY = SPROCKET_INSET_Y + SPROCKET_RADIUS;
  ctx.lineWidth = SPROCKET_LINE_W;
  for (let y = minY; y <= height - minY; y += SPROCKET_STEP) {
    for (const cx of [SPROCKET_CENTER_X, PAPER_SPEC.WIDTH_PX - SPROCKET_CENTER_X]) {
      ctx.beginPath();
      ctx.arc(cx, y, SPROCKET_RADIUS, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  const railH = Math.max(0, height - SPROCKET_INSET_Y * 2);
  ctx.fillRect(SPROCKET_RAIL_X, SPROCKET_INSET_Y, 1, railH);
  ctx.fillRect(PAPER_SPEC.WIDTH_PX - SPROCKET_RAIL_X - 1, SPROCKET_INSET_Y, 1, railH);
}

function rgbaToLuma(rgba, width, height) {
  const buf = new Float32Array(width * height);
  for (let i = 0; i < buf.length; i++) {
    const o = i * 4;
    const a = rgba[o + 3] / 255;
    const bg = 255 * (1 - a);
    buf[i] = LUMA_WEIGHT.R * (rgba[o] * a + bg) + LUMA_WEIGHT.G * (rgba[o + 1] * a + bg) + LUMA_WEIGHT.B * (rgba[o + 2] * a + bg);
  }
  return buf;
}

function computeInkMassThreshold(luma) {
  const total = luma.length;
  const { min: minT, max: maxT, default: fallbackT } = CONTROL_RANGE.THRESHOLD;
  if (!total) return fallbackT;
  const hist = new Uint32Array(BINARIZE_SPEC.BINS);
  let inkMass = 0;
  let hasAA = false;
  for (let i = 0; i < total; i++) {
    const bin = clamp(Math.round(luma[i]), 0, BINARIZE_SPEC.BINS - 1);
    hist[bin]++;
    if (bin > 0 && bin < BINARIZE_SPEC.BINS - 1) hasAA = true;
    inkMass += LINEAR_INK_LUT[bin];
  }
  if (hist[0] === total || hist[BINARIZE_SPEC.BINS - 1] === total || inkMass <= 0) return fallbackT;
  if (!hasAA) return BINARIZE_SPEC.BINARY_MID;

  const target = inkMass * BINARIZE_SPEC.DOT_GAIN;
  let acc = 0;
  for (let t = 0; t < BINARIZE_SPEC.BINS - 1; t++) {
    const prev = acc;
    acc += hist[t];
    if (acc >= target) return clamp(Math.abs(target - prev) < Math.abs(acc - target) ? t : t + 1, minT, maxT);
  }
  return fallbackT;
}

function thresholdLumaAdaptive(luma, width, height, baseThreshold) {
  const { LOCAL_RADIUS, LOCAL_GAIN, LOCAL_MAX_DELTA, PURE_BLACK_MAX, PURE_WHITE_MIN } = BINARIZE_SPEC;
  const { min: minT, max: maxT } = CONTROL_RANGE.THRESHOLD;
  const stride = width + 1;
  const integral = new Float64Array(stride * (height + 1));
  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    for (let x = 0; x < width; x++) {
      rowSum += luma[y * width + x];
      integral[(y + 1) * stride + x + 1] = integral[y * stride + x + 1] + rowSum;
    }
  }
  const bits = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - LOCAL_RADIUS);
    const y1 = Math.min(height - 1, y + LOCAL_RADIUS);
    const r0 = y0 * stride;
    const r1 = (y1 + 1) * stride;
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const v = luma[idx];
      if (v <= PURE_BLACK_MAX) { bits[idx] = 1; continue; }
      if (v >= PURE_WHITE_MIN) { bits[idx] = 0; continue; }
      const x0 = Math.max(0, x - LOCAL_RADIUS);
      const x1 = Math.min(width - 1, x + LOCAL_RADIUS);
      const sum = integral[r1 + x1 + 1] - integral[r0 + x1 + 1] - integral[r1 + x0] + integral[r0 + x0];
      const delta = clamp((sum / ((x1 - x0 + 1) * (y1 - y0 + 1)) - baseThreshold) * LOCAL_GAIN, -LOCAL_MAX_DELTA, LOCAL_MAX_DELTA);
      bits[idx] = v < clamp(baseThreshold + delta, minT, maxT) ? 1 : 0;
    }
  }
  return bits;
}

function packBitsToRows(bits, width, height) {
  return Array.from({ length: height }, (_, y) => {
    const row = new Uint8Array(PAPER_SPEC.WIDTH_BYTES);
    const rowOff = y * width;
    for (let bx = 0; bx < PAPER_SPEC.WIDTH_BYTES; bx++) {
      let byte = 0;
      for (let bit = 0; bit < 8; bit++) if (bits[rowOff + bx * 8 + bit]) byte |= 0x80 >> bit;
      row[bx] = byte;
    }
    return row;
  });
}

function bitsToPreviewRgba(bits, width, height) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  const view32 = new Uint32Array(rgba.buffer);
  for (let i = 0; i < bits.length; i++) view32[i] = bits[i] ? INK_RGBA32 : PAPER_RGBA32;
  return rgba;
}

export function createRenderSurface(height, fontEntry) {
  const safeHeight = Math.max(PAPER_SPEC.MIN_TRIMMED_ROWS, Math.ceil(height));
  const scale = fontEntry?.pixel ? 1 : CANVAS_SPEC.SUPERSAMPLE_SCALE;
  const canvas = createCanvasSurface(PAPER_SPEC.WIDTH_PX * scale, safeHeight * scale);
  const ctx = canvas.getContext(CANVAS_SPEC.CONTEXT_2D, { willReadFrequently: true });
  ctx.scale(scale, scale);
  ctx.fillStyle = CANVAS_SPEC.BG_COLOR;
  ctx.fillRect(0, 0, PAPER_SPEC.WIDTH_PX, safeHeight);
  ctx.fillStyle = CANVAS_SPEC.FG_COLOR;
  ctx.strokeStyle = CANVAS_SPEC.FG_COLOR;
  return { canvas, ctx, scale, width: PAPER_SPEC.WIDTH_PX, height: safeHeight };
}

export function surfaceToBinaryResult(surface, { threshold = null, sprocket = false } = {}) {
  const { canvas, ctx, scale, width, height } = surface;
  if (sprocket) drawSprocketBorders(ctx, height);
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const hiLuma = rgbaToLuma(img.data, canvas.width, canvas.height);
  let luma = hiLuma;
  if (scale > 1) {
    luma = new Float32Array(width * height);
    const area = scale * scale;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let sum = 0;
        for (let dy = 0; dy < scale; dy++) {
          for (let dx = 0; dx < scale; dx++) sum += hiLuma[(y * scale + dy) * canvas.width + x * scale + dx];
        }
        luma[y * width + x] = sum / area;
      }
    }
  }
  const usedThreshold = threshold == null ? computeInkMassThreshold(luma) : threshold;
  const rawBits = scale === 1
    ? Uint8Array.from(luma, (v) => (v < usedThreshold ? 1 : 0))
    : thresholdLumaAdaptive(luma, width, height, usedThreshold);
  const rawRows = packBitsToRows(rawBits, width, height);
  const { start, end } = findContentRowBounds(rawRows);
  const trimmedHeight = end - start;
  const rows = rawRows.slice(start, end);
  const bits = rawBits.subarray(start * width, end * width);
  return { width, height: trimmedHeight, bits, rows, previewRgba: bitsToPreviewRgba(bits, width, trimmedHeight), threshold: usedThreshold };
}

export function renderReceipt(state, basePadX, buildLayout) {
  const { base, bold } = resolveTextDefaults(state);
  const sprocket = Boolean(state.sprocket);
  const padX = getContentPadX(basePadX, sprocket);
  const contentW = PAPER_SPEC.WIDTH_PX - padX * 2;
  const { height, draw } = buildLayout({ base, bold, padX, contentW, mctx: getMeasureContext() });
  const surface = createRenderSurface(height, state.font);
  draw(surface.ctx);
  return surfaceToBinaryResult(surface, { threshold: state.threshold, sprocket });
}
