import { buildFontCss } from "../core/fonts.js";
import { TEXT_ALIGN } from "../core/protocol.js";
import {
  drawCheckbox, drawReceiptHeader, drawRuns, getGlyphCenterOffset,
  measureReceiptHeader, parseChecklistLine, parseInlineRuns, renderReceipt, wrapRuns,
} from "../core/raster.js";

export const DEFAULT_TODO_TITLE = "오늘 할 일";
const TODO_LAYOUT = Object.freeze({
  PAD_X: 14, BOTTOM_PAD: 10, MIN_BOX_PX: 12, TITLE_SCALE: 1.25,
  BOX_SCALE: 0.9, LINE_STEP_SCALE: 1.42, ITEM_GAP_SCALE: 0.48, BOX_OFFSET_X: 2, TEXT_GAP_X: 12,
});

export function renderTodo(state) {
  return renderReceipt(state, TODO_LAYOUT.PAD_X, ({ base, bold, padX, contentW, mctx }) => {
    const header = measureReceiptHeader(base, TODO_LAYOUT.TITLE_SCALE);
    const boxSize = Math.max(TODO_LAYOUT.MIN_BOX_PX, Math.round(base * TODO_LAYOUT.BOX_SCALE));
    const lineStep = Math.round(base * TODO_LAYOUT.LINE_STEP_SCALE);
    const itemGap = Math.round(base * TODO_LAYOUT.ITEM_GAP_SCALE);
    const textX = padX + boxSize + TODO_LAYOUT.TEXT_GAP_X;
    const maxTextW = Math.max(boxSize, contentW - boxSize - TODO_LAYOUT.TEXT_GAP_X);
    const centerOffset = getGlyphCenterOffset(mctx, buildFontCss(state.font, base, bold));

    const items = String(state.items || "").split("\n").map((l) => l.trim()).filter(Boolean).map((raw) => {
      const parsed = parseChecklistLine(raw);
      return {
        checked: parsed ? parsed.checked : false,
        lines: wrapRuns(mctx, parseInlineRuns(parsed ? parsed.text : raw, bold), state.font, base, maxTextW),
      };
    });

    const firstBaselineY = header.nextY + base;
    const bodyH = items.reduce((sum, item) => sum + item.lines.length * lineStep + itemGap, 0);

    return {
      height: firstBaselineY + bodyH + TODO_LAYOUT.BOTTOM_PAD,
      draw(ctx) {
        drawReceiptHeader(ctx, {
          title: (state.title || DEFAULT_TODO_TITLE).trim() || DEFAULT_TODO_TITLE,
          meta: (state.date || "").trim(),
          font: state.font, bold, padX, contentW, metrics: header,
        });
        ctx.textAlign = TEXT_ALIGN.LEFT;
        let y = firstBaselineY;
        for (const item of items) {
          drawCheckbox(ctx, padX + TODO_LAYOUT.BOX_OFFSET_X, y - centerOffset, boxSize, item.checked);
          for (const lineRuns of item.lines) { drawRuns(ctx, lineRuns, state.font, base, textX, y); y += lineStep; }
          y += itemGap;
        }
      },
    };
  });
}
