import { CODE_FONT, buildFontCss } from "../core/fonts.js";
import { TEXT_ALIGN } from "../core/protocol.js";
import {
  RULE_STYLE, computeAlignedX, drawBullet, drawCheckbox, drawRule, drawRuns, drawSolidRule,
  getGlyphCenterOffset, measureRunsWidth, parseChecklistLine, parseInlineRuns, renderReceipt, wrapRuns,
} from "../core/raster.js";

const FT_LAYOUT = Object.freeze({
  PAD_X: 8, PAD_Y: 8, BLANK_SCALE: 0.55, LINE_HEIGHT_SCALE: 1.32,
  HEADING_SCALES: Object.freeze([1.45, 1.25, 1.1]),
  HEADING_PADS: Object.freeze([[6, 8], [4, 4], [2, 2]]),
  QUOTE_SCALE: 0.92, QUOTE_MIN_PX: 13, QUOTE_INDENT: 16, QUOTE_BAR: Object.freeze({ dx: 2, insetY: 3, width: 3, minH: 8 }),
  CODE_SCALE: 0.85, CODE_MIN_PX: 12, CODE_INDENT: 12, CODE_BAR: Object.freeze({ dx: 2, insetY: 2, width: 2, minH: 8 }),
  BULLET_INDENT: 20, BULLET_CX_OFFSET: 7, BULLET_RADIUS: 3, BULLET_PAD_Y: 1,
  CHECKBOX_INDENT: 28, CHECKBOX_SIZE: 16, CHECKBOX_OFFSET_X: 2, CHECKBOX_PAD_Y: 2,
  RULE_THIN: Object.freeze({ thickness: 2, height: 14 }),
  RULE_THICK: Object.freeze({ thickness: 4, height: 16 }),
});

const TABLE_SPEC = Object.freeze({
  SCALE: 0.85, MIN_FONT_PX: 12, LINE_HEIGHT_SCALE: 1.28, CELL_GAP: 8, MIN_COL_W: 36, ABS_MIN_COL_W: 16,
  ROW_PAD_Y: 5, HEADER_RULE_H: 2, ROW_RULE_H: 1, EXTRA_TOP: 4, EXTRA_BOTTOM: 6,
});

const BLOCK_KIND = Object.freeze({
  BLANK: "blank", RULE: "rule", TABLE: "table", HEADING: "heading",
  CHECKBOX: "checkbox", BULLET: "bullet", QUOTE: "quote", CODE: "code", PARAGRAPH: "paragraph",
});

export function collectCodeBlockText(text, useMarkdown = true) {
  if (!useMarkdown || !text) return "";
  const chunks = [];
  let inCode = false;
  for (const raw of String(text).split("\n")) {
    if (raw.trim().startsWith("```")) { inCode = !inCode; continue; }
    if (inCode) chunks.push(raw);
  }
  return chunks.join("\n");
}

function parseTableRow(raw) {
  const s = raw.trim();
  if (!s.includes("|")) return null;
  const cells = s.replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
  return cells.length >= 2 ? cells : null;
}

const isTableSeparator = (cells) => Boolean(cells?.length >= 2 && cells.every((c) => /^:?-{2,}:?$/.test(c)));

const parseColumnAligns = (cells, colCount) =>
  Array.from({ length: colCount }, (_, c) => {
    const t = (cells[c] || "").trim();
    return t.startsWith(":") && t.endsWith(":") ? TEXT_ALIGN.CENTER : t.endsWith(":") ? TEXT_ALIGN.RIGHT : TEXT_ALIGN.LEFT;
  });

function computeTableColWidths(ctx, allRows, fontEntry, size, totalW) {
  const cols = allRows[0].length;
  const availW = Math.max(cols * TABLE_SPEC.ABS_MIN_COL_W, totalW - TABLE_SPEC.CELL_GAP * (cols - 1));
  const minW = Math.min(TABLE_SPEC.MIN_COL_W, Math.floor(availW / cols));
  const natW = Array.from({ length: cols }, (_, c) => Math.max(minW, ...allRows.map((row) => measureRunsWidth(ctx, row[c], fontEntry, size))));
  const sumNat = natW.reduce((a, b) => a + b, 0);
  let widths;
  if (sumNat <= availW) {
    const extra = availW - sumNat;
    widths = natW.map((w) => Math.floor(w + (extra * w) / sumNat));
  } else {
    const flex = Math.max(0, availW - minW * cols);
    const excess = natW.map((w) => Math.max(0, w - minW));
    const sumEx = excess.reduce((a, b) => a + b, 0);
    widths = excess.map((ex) => minW + (sumEx > 0 ? Math.floor((flex * ex) / sumEx) : 0));
  }
  const diff = availW - widths.reduce((a, b) => a + b, 0);
  if (diff !== 0) widths[widths.indexOf(Math.max(...widths))] += diff;
  return widths;
}

function consumeTableBlock(rawLines, startIdx, font, baseSize, baseBold) {
  if (startIdx + 1 >= rawLines.length) return null;
  const hCells = parseTableRow(rawLines[startIdx]);
  const sCells = hCells ? parseTableRow(rawLines[startIdx + 1]) : null;
  if (!hCells || !isTableSeparator(sCells)) return null;
  const bodyRaw = [];
  let nextIdx = startIdx + 2;
  while (nextIdx < rawLines.length) {
    const row = parseTableRow(rawLines[nextIdx]);
    if (!row) break;
    bodyRaw.push(row);
    nextIdx++;
  }
  const cols = Math.max(hCells.length, sCells.length, ...bodyRaw.map((r) => r.length));
  const toRuns = (cells, isHdr) => Array.from({ length: cols }, (_, c) => parseInlineRuns(cells[c] || "", isHdr || baseBold));
  return {
    nextIdx,
    block: {
      kind: BLOCK_KIND.TABLE, font,
      size: Math.max(TABLE_SPEC.MIN_FONT_PX, Math.round(baseSize * TABLE_SPEC.SCALE)),
      aligns: parseColumnAligns(sCells, cols),
      allRows: [toRuns(hCells, true), ...bodyRaw.map((r) => toRuns(r, false))],
    },
  };
}

function parseBlocks(text, { font, baseSize, baseBold, markdown }) {
  const rawLines = String(text || "").split("\n");
  const blocks = [];
  const pushText = (kind, runs, opts = {}) =>
    blocks.push({ kind, runs, font, size: baseSize, indent: 0, extraTop: 0, extraBottom: 0, ...opts });

  let inCode = false;
  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i];
    const trimmed = raw.trim();
    if (markdown && trimmed.startsWith("```")) { inCode = !inCode; continue; }
    if (inCode) {
      pushText(BLOCK_KIND.CODE, [{ text: raw, bold: true }], {
        font: CODE_FONT, size: Math.max(FT_LAYOUT.CODE_MIN_PX, Math.round(baseSize * FT_LAYOUT.CODE_SCALE)), indent: FT_LAYOUT.CODE_INDENT,
      });
      continue;
    }
    if (!trimmed) { blocks.push({ kind: BLOCK_KIND.BLANK, height: Math.round(baseSize * FT_LAYOUT.BLANK_SCALE) }); continue; }
    if (markdown) {
      const tbl = consumeTableBlock(rawLines, i, font, baseSize, baseBold);
      if (tbl) { blocks.push(tbl.block); i = tbl.nextIdx - 1; continue; }
    }
    if (/^-{3,}$/.test(trimmed)) { blocks.push({ kind: BLOCK_KIND.RULE, style: RULE_STYLE.SOLID, ...FT_LAYOUT.RULE_THIN }); continue; }
    if (markdown && /^={3,}$/.test(trimmed)) { blocks.push({ kind: BLOCK_KIND.RULE, style: RULE_STYLE.SOLID, ...FT_LAYOUT.RULE_THICK }); continue; }
    if (markdown && /^\.{3,}$/.test(trimmed)) { blocks.push({ kind: BLOCK_KIND.RULE, style: RULE_STYLE.DASHED, ...FT_LAYOUT.RULE_THIN }); continue; }

    if (markdown) {
      const hd = raw.match(/^(#{1,3})\s+(.+)$/);
      if (hd) {
        const idx = hd[1].length - 1;
        const [extraTop, extraBottom] = FT_LAYOUT.HEADING_PADS[idx];
        pushText(BLOCK_KIND.HEADING, [{ text: hd[2].trim(), bold: true }], { size: Math.round(baseSize * FT_LAYOUT.HEADING_SCALES[idx]), extraTop, extraBottom });
        continue;
      }
      if (/^\s*[-*]\s+\[[ xX]\]/.test(raw)) {
        const chk = parseChecklistLine(raw);
        if (chk) {
          pushText(BLOCK_KIND.CHECKBOX, parseInlineRuns(chk.text, baseBold), {
            checked: chk.checked, indent: FT_LAYOUT.CHECKBOX_INDENT, extraTop: FT_LAYOUT.CHECKBOX_PAD_Y, extraBottom: FT_LAYOUT.CHECKBOX_PAD_Y,
          });
          continue;
        }
      }
      const bul = raw.match(/^\s*[-*]\s+(.+)$/);
      if (bul) {
        pushText(BLOCK_KIND.BULLET, parseInlineRuns(bul[1], baseBold), { indent: FT_LAYOUT.BULLET_INDENT, extraTop: FT_LAYOUT.BULLET_PAD_Y, extraBottom: FT_LAYOUT.BULLET_PAD_Y });
        continue;
      }
      const qt = raw.match(/^\s*>\s?(.*)$/);
      if (qt) {
        pushText(BLOCK_KIND.QUOTE, parseInlineRuns(qt[1], baseBold), {
          size: Math.max(FT_LAYOUT.QUOTE_MIN_PX, Math.round(baseSize * FT_LAYOUT.QUOTE_SCALE)),
          indent: FT_LAYOUT.QUOTE_INDENT, extraTop: FT_LAYOUT.CHECKBOX_PAD_Y, extraBottom: FT_LAYOUT.CHECKBOX_PAD_Y,
        });
        continue;
      }
    }
    pushText(BLOCK_KIND.PARAGRAPH, markdown ? parseInlineRuns(raw, baseBold) : [{ text: raw, bold: baseBold }]);
  }
  while (blocks[0]?.kind === BLOCK_KIND.BLANK) blocks.shift();
  while (blocks.at(-1)?.kind === BLOCK_KIND.BLANK) blocks.pop();
  return blocks;
}

function layoutTable(mctx, block, contentW, padX) {
  const colWidths = computeTableColWidths(mctx, block.allRows, block.font, block.size, contentW);
  const lineH = Math.round(block.size * TABLE_SPEC.LINE_HEIGHT_SCALE);
  const wrappedRows = block.allRows.map((row) => {
    const cells = row.map((runs, c) => wrapRuns(mctx, runs, block.font, block.size, colWidths[c]));
    return { cells, height: Math.max(1, ...cells.map((l) => l.length)) * lineH + TABLE_SPEC.ROW_PAD_Y * 2 };
  });
  const innerRulesH = Math.max(0, wrappedRows.length - 2) * TABLE_SPEC.ROW_RULE_H;
  const height = TABLE_SPEC.EXTRA_TOP + TABLE_SPEC.EXTRA_BOTTOM + TABLE_SPEC.HEADER_RULE_H + TABLE_SPEC.ROW_RULE_H + innerRulesH + wrappedRows.reduce((s, r) => s + r.height, 0);

  return {
    height,
    draw(ctx, startY) {
      let y = startY + TABLE_SPEC.EXTRA_TOP;
      wrappedRows.forEach((wRow, rIdx) => {
        let colX = padX;
        wRow.cells.forEach((cellLines, cIdx) => {
          const colW = colWidths[cIdx];
          const colAlign = block.aligns[cIdx] || TEXT_ALIGN.LEFT;
          cellLines.forEach((lineRuns, lIdx) => {
            const lw = colAlign === TEXT_ALIGN.LEFT ? 0 : measureRunsWidth(ctx, lineRuns, block.font, block.size);
            drawRuns(ctx, lineRuns, block.font, block.size, computeAlignedX(colX, colW, lw, colAlign), y + TABLE_SPEC.ROW_PAD_Y + lIdx * lineH + block.size);
          });
          colX += colW + TABLE_SPEC.CELL_GAP;
        });
        y += wRow.height;
        if (rIdx === 0) { drawSolidRule(ctx, y, padX, TABLE_SPEC.HEADER_RULE_H); y += TABLE_SPEC.HEADER_RULE_H; }
        else if (rIdx < wrappedRows.length - 1) { drawSolidRule(ctx, y, padX, TABLE_SPEC.ROW_RULE_H); y += TABLE_SPEC.ROW_RULE_H; }
      });
      drawSolidRule(ctx, y, padX, TABLE_SPEC.ROW_RULE_H);
    },
  };
}

function layoutTextBlock(mctx, block, contentW, padX, align) {
  const lines = wrapRuns(mctx, block.runs, block.font, block.size, Math.max(block.size, contentW - block.indent));
  const lineH = Math.round(block.size * FT_LAYOUT.LINE_HEIGHT_SCALE);
  const bodyH = lines.length * lineH;
  const centerOffset = getGlyphCenterOffset(mctx, buildFontCss(block.font, block.size, true));
  const canAlign = (block.kind === BLOCK_KIND.PARAGRAPH || block.kind === BLOCK_KIND.HEADING) && align !== TEXT_ALIGN.LEFT;

  return {
    height: block.extraTop + bodyH + block.extraBottom,
    draw(ctx, startY) {
      let y = startY + block.extraTop;
      if (block.kind === BLOCK_KIND.QUOTE || block.kind === BLOCK_KIND.CODE) {
        const bar = block.kind === BLOCK_KIND.QUOTE ? FT_LAYOUT.QUOTE_BAR : FT_LAYOUT.CODE_BAR;
        ctx.fillRect(padX + bar.dx, y + bar.insetY, bar.width, Math.max(bar.minH, bodyH - bar.insetY * 2));
      }
      lines.forEach((lineRuns, idx) => {
        const baselineY = y + block.size;
        const startX = canAlign
          ? computeAlignedX(padX, contentW - block.indent, measureRunsWidth(ctx, lineRuns, block.font, block.size), align)
          : padX + block.indent;
        if (idx === 0 && block.kind === BLOCK_KIND.BULLET) {
          drawBullet(ctx, padX + FT_LAYOUT.BULLET_CX_OFFSET, baselineY - centerOffset, FT_LAYOUT.BULLET_RADIUS);
        } else if (idx === 0 && block.kind === BLOCK_KIND.CHECKBOX) {
          drawCheckbox(ctx, padX + FT_LAYOUT.CHECKBOX_OFFSET_X, baselineY - centerOffset, FT_LAYOUT.CHECKBOX_SIZE, block.checked);
        }
        drawRuns(ctx, lineRuns, block.font, block.size, startX, baselineY);
        y += lineH;
      });
    },
  };
}

function layoutBlock(mctx, block, contentW, padX, align) {
  if (block.kind === BLOCK_KIND.BLANK) return { height: block.height, draw() {} };
  if (block.kind === BLOCK_KIND.RULE) {
    return { height: block.height, draw: (ctx, y) => drawRule(ctx, y + Math.floor((block.height - block.thickness) / 2), padX, block.style, block.thickness) };
  }
  return block.kind === BLOCK_KIND.TABLE ? layoutTable(mctx, block, contentW, padX) : layoutTextBlock(mctx, block, contentW, padX, align);
}

export function renderFreeText(state) {
  const align = state.align || TEXT_ALIGN.LEFT;
  return renderReceipt(state, FT_LAYOUT.PAD_X, ({ base, bold, padX, contentW, mctx }) => {
    const blocks = parseBlocks(state.text || "", { font: state.font, baseSize: base, baseBold: bold, markdown: state.markdown !== false });
    const items = blocks.map((b) => layoutBlock(mctx, b, contentW, padX, align));
    return {
      height: FT_LAYOUT.PAD_Y * 2 + items.reduce((sum, it) => sum + it.height, 0),
      draw(ctx) {
        ctx.textAlign = TEXT_ALIGN.LEFT;
        let y = FT_LAYOUT.PAD_Y;
        for (const it of items) { it.draw(ctx, y); y += it.height; }
      },
    };
  });
}
