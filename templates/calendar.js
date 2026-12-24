import { buildFontCss } from "../core/fonts.js";
import { TEXT_ALIGN } from "../core/protocol.js";
import {
  drawDashedRule, drawLabel, drawReceiptHeader, drawRuns, drawSolidRule,
  measureReceiptHeader, parseInlineRuns, renderReceipt, wrapRuns,
} from "../core/raster.js";

const CAL_SPEC = Object.freeze({
  PAD_X: 8, BOTTOM_PAD: 10, TITLE_SCALE: 1.2,
  DOW_SCALE: 0.78, DOW_MIN_PX: 12, DAY_SCALE: 0.88, DAY_MIN_PX: 12,
  NOTE_SCALE: 0.82, NOTE_MIN_PX: 12, NOTE_LINE_SCALE: 1.35,
  DOW_ROW_PAD_Y: 6, DOW_RULE_H: 2, CELL_PAD_Y: 8, CELL_ROW_H_SCALE: 1.65,
  BADGE_PAD_X: 5, BADGE_PAD_Y: 3, MARK_DOT_R: 2, MARK_DOT_OFFSET_Y: 6,
  NOTES_TOP_GAP: 10, NOTES_AFTER_RULE: 12, NOTE_DAY_COL_W: 34, NOTE_GAP_Y: 4,
  BG_INVERT: "#ffffff", FG_INVERT: "#000000", DAYS_PER_WEEK: 7,
});

const WEEKDAYS_KO = Object.freeze(["일", "월", "화", "수", "목", "금", "토"]);
const MONTHS_EN = Object.freeze([
  "JANUARY", "FEBRUARY", "MARCH", "APRIL", "MAY", "JUNE",
  "JULY", "AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER",
]);

function parseYearMonth(ym) {
  const m = String(ym || "").match(/^(\d{4})-(\d{1,2})$/);
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]);
    if (year >= 1900 && year <= 2100 && month >= 1 && month <= 12) return { year, month };
  }
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1 };
}

function parseCalendarNotes(raw, maxDay) {
  const notes = [];
  const markedDays = new Set();
  for (const line of String(raw || "").split("\n")) {
    const m = line.trim().match(/^(\d{1,2})\s*[:.\-\s]\s*(.+)$/);
    if (!m) continue;
    const day = Number(m[1]);
    if (day < 1 || day > maxDay) continue;
    markedDays.add(day);
    notes.push({ day, text: m[2].trim() });
  }
  notes.sort((a, b) => a.day - b.day);
  return { notes, markedDays };
}

export function renderCalendar(state) {
  return renderReceipt(state, CAL_SPEC.PAD_X, ({ base, bold, padX, contentW, mctx }) => {
    const C = CAL_SPEC;
    const { year, month } = parseYearMonth(state.calMonth);
    const weekStart = Number(state.calWeekStart) === 1 ? 1 : 0;
    const daysInMonth = new Date(year, month, 0).getDate();
    const firstDow = (new Date(year, month - 1, 1).getDay() - weekStart + C.DAYS_PER_WEEK) % C.DAYS_PER_WEEK;
    const weekRows = Math.ceil((firstDow + daysInMonth) / C.DAYS_PER_WEEK);

    const now = new Date();
    const todayDay = state.calHighlightToday !== false && now.getFullYear() === year && now.getMonth() + 1 === month
      ? now.getDate()
      : null;

    const header = measureReceiptHeader(base, C.TITLE_SCALE);
    const dowSize = Math.max(C.DOW_MIN_PX, Math.round(base * C.DOW_SCALE));
    const daySize = Math.max(C.DAY_MIN_PX, Math.round(base * C.DAY_SCALE));
    const noteSize = Math.max(C.NOTE_MIN_PX, Math.round(base * C.NOTE_SCALE));
    const noteStep = Math.round(noteSize * C.NOTE_LINE_SCALE);

    const colW = contentW / C.DAYS_PER_WEEK;
    const cellH = Math.max(daySize + C.CELL_PAD_Y * 2, Math.round(daySize * C.CELL_ROW_H_SCALE));
    const dowBaselineY = header.nextY + dowSize;
    const dowRuleY = dowBaselineY + C.DOW_ROW_PAD_Y;
    const gridStartY = dowRuleY + C.DOW_RULE_H + 4;
    const gridEndY = gridStartY + weekRows * cellH;

    const { notes, markedDays } = parseCalendarNotes(state.calNotes, daysInMonth);
    const noteTextW = Math.max(noteSize * 2, contentW - C.NOTE_DAY_COL_W);
    const laidNotes = notes.map((n) => ({
      day: n.day,
      lines: wrapRuns(mctx, parseInlineRuns(n.text, bold), state.font, noteSize, noteTextW),
    }));

    const notesBlockH = laidNotes.length
      ? C.NOTES_TOP_GAP + C.NOTES_AFTER_RULE + laidNotes.reduce((s, n) => s + n.lines.length * noteStep + C.NOTE_GAP_Y, 0)
      : 0;

    return {
      height: gridEndY + notesBlockH + C.BOTTOM_PAD,
      draw(ctx) {
        drawReceiptHeader(ctx, {
          title: `${year}년 ${month}월`,
          meta: MONTHS_EN[month - 1],
          font: state.font, bold, padX, contentW, metrics: header,
        });

        for (let c = 0; c < C.DAYS_PER_WEEK; c++) {
          const dowLabel = WEEKDAYS_KO[(c + weekStart) % C.DAYS_PER_WEEK];
          drawLabel(ctx, dowLabel, padX + colW * (c + 0.5), dowBaselineY, {
            font: state.font, size: dowSize, bold: true, align: TEXT_ALIGN.CENTER,
          });
        }
        drawSolidRule(ctx, dowRuleY, padX, C.DOW_RULE_H);

        for (let day = 1; day <= daysInMonth; day++) {
          const slot = firstDow + day - 1;
          const col = slot % C.DAYS_PER_WEEK;
          const row = Math.floor(slot / C.DAYS_PER_WEEK);
          const cx = padX + colW * (col + 0.5);
          const cellTop = gridStartY + row * cellH;
          const baselineY = cellTop + Math.round((cellH + daySize * 0.72) / 2);
          const isToday = day === todayDay;
          const isMarked = markedDays.has(day);
          const label = String(day);

          if (isToday) {
            ctx.font = buildFontCss(state.font, daySize, true);
            const tw = Math.max(daySize, Math.ceil(ctx.measureText(label).width));
            const bw = Math.min(Math.floor(colW - 4), tw + C.BADGE_PAD_X * 2);
            const bh = daySize + C.BADGE_PAD_Y * 2;
            ctx.fillRect(Math.round(cx - bw / 2), Math.round(baselineY - daySize + 1 - C.BADGE_PAD_Y), bw, bh);
            ctx.fillStyle = C.BG_INVERT;
            ctx.textAlign = TEXT_ALIGN.CENTER;
            ctx.fillText(label, cx, baselineY);
            ctx.fillStyle = C.FG_INVERT;
          } else {
            drawLabel(ctx, label, cx, baselineY, { font: state.font, size: daySize, bold: bold || isMarked, align: TEXT_ALIGN.CENTER });
          }

          if (isMarked && !isToday) {
            ctx.beginPath();
            ctx.arc(cx, baselineY + C.MARK_DOT_OFFSET_Y, C.MARK_DOT_R, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        if (laidNotes.length) {
          const dividerY = gridEndY + C.NOTES_TOP_GAP;
          drawDashedRule(ctx, dividerY, padX);
          ctx.textAlign = TEXT_ALIGN.LEFT;
          let y = dividerY + C.NOTES_AFTER_RULE + noteSize;
          for (const item of laidNotes) {
            drawLabel(ctx, `${String(item.day).padStart(2, "0")}`, padX, y, {
              font: state.font, size: noteSize, bold: true, align: TEXT_ALIGN.LEFT,
            });
            ctx.textAlign = TEXT_ALIGN.LEFT;
            for (const lineRuns of item.lines) {
              drawRuns(ctx, lineRuns, state.font, noteSize, padX + C.NOTE_DAY_COL_W, y);
              y += noteStep;
            }
            y += C.NOTE_GAP_Y;
          }
        }
      },
    };
  });
}
