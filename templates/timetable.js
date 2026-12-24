import { PAPER_SPEC, TEXT_ALIGN } from "../core/protocol.js";
import {
  drawDashedRule, drawReceiptHeader, drawRuns, drawSolidRule,
  measureReceiptHeader, parseInlineRuns, renderReceipt, wrapRuns,
} from "../core/raster.js";

export const DEFAULT_TIMETABLE_TITLE = "오늘 시간표";

const TT_LAYOUT = Object.freeze({
  PAD_X: 12, BOTTOM_PAD: 10, TITLE_SCALE: 1.22, TIME_SCALE: 0.9, TIME_MIN_PX: 12,
  LINE_STEP_SCALE: 1.35, ROW_PAD_Y: 6, TIME_COL_RATIO: 0.28, TIME_COL_MIN_W: 64,
  COL_GAP: 10, DIVIDER_W: 2, ROW_RULE_H: 1,
});

function parseScheduleLine(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return null;
  if (trimmed.includes("|")) {
    const [time, ...rest] = trimmed.split("|");
    return { time: time.trim(), task: rest.join("|").trim() };
  }
  const match = trimmed.match(/^(\d{1,2}:\d{2}(?:\s*[-~]\s*\d{1,2}:\d{2})?)\s+(.+)$/);
  if (match) return { time: match[1].trim(), task: match[2].trim() };
  return { time: "", task: trimmed };
}

export function renderTimetable(state) {
  return renderReceipt(state, TT_LAYOUT.PAD_X, ({ base, bold, padX, contentW, mctx }) => {
    const L = TT_LAYOUT;
    const header = measureReceiptHeader(base, L.TITLE_SCALE);
    const timeSize = Math.max(L.TIME_MIN_PX, Math.round(base * L.TIME_SCALE));
    const lineStep = Math.round(base * L.LINE_STEP_SCALE);
    const timeColW = Math.max(L.TIME_COL_MIN_W, Math.round(contentW * L.TIME_COL_RATIO));
    const dividerX = padX + timeColW + Math.floor(L.COL_GAP / 2);
    const taskX = dividerX + L.DIVIDER_W + Math.ceil(L.COL_GAP / 2);
    const taskW = Math.max(base * 2, PAPER_SPEC.WIDTH_PX - padX - taskX);

    const rows = String(state.ttItems || "").split("\n").map(parseScheduleLine).filter(Boolean).map((entry) => {
      const timeLines = entry.time ? wrapRuns(mctx, [{ text: entry.time, bold: true }], state.font, timeSize, timeColW) : [];
      const taskLines = wrapRuns(mctx, parseInlineRuns(entry.task, bold), state.font, base, taskW);
      const textH = Math.max(timeLines.length * Math.round(timeSize * L.LINE_STEP_SCALE), taskLines.length * lineStep);
      return { timeLines, taskLines, height: textH + L.ROW_PAD_Y * 2 };
    });

    const startY = header.nextY;
    const totalRowsH = rows.reduce((sum, r) => sum + r.height + L.ROW_RULE_H, 0);

    return {
      height: startY + totalRowsH + L.BOTTOM_PAD,
      draw(ctx) {
        drawReceiptHeader(ctx, {
          title: (state.ttTitle || DEFAULT_TIMETABLE_TITLE).trim() || DEFAULT_TIMETABLE_TITLE,
          meta: (state.ttDate || "").trim(),
          font: state.font, bold, padX, contentW, metrics: header,
        });
        ctx.textAlign = TEXT_ALIGN.LEFT;
        const timeStep = Math.round(timeSize * L.LINE_STEP_SCALE);
        let y = startY;
        rows.forEach((row, idx) => {
          const topY = y + L.ROW_PAD_Y;
          row.timeLines.forEach((runs, li) => drawRuns(ctx, runs, state.font, timeSize, padX, topY + timeSize + li * timeStep));
          row.taskLines.forEach((runs, li) => drawRuns(ctx, runs, state.font, base, taskX, topY + base + li * lineStep));
          ctx.fillRect(dividerX, y + 2, L.DIVIDER_W, Math.max(4, row.height - 4));
          y += row.height;
          if (idx < rows.length - 1) drawDashedRule(ctx, y, padX, L.ROW_RULE_H);
          else drawSolidRule(ctx, y, padX, L.ROW_RULE_H);
          y += L.ROW_RULE_H;
        });
      },
    };
  });
}
