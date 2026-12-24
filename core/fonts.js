import { CONTROL_RANGE } from "./protocol.js";

export const FONT_SOURCE = Object.freeze({ GOOGLE: "google", GALMURI: "galmuri", SYSTEM: "system", LOCAL: "local" });
export const FONT_WEIGHT = Object.freeze({ REGULAR: "400", BOLD: "700" });

const FONT_ENDPOINT = Object.freeze({
  GOOGLE_CSS2: "https://fonts.googleapis.com/css2",
  GALMURI_CSS: "https://cdn.jsdelivr.net/npm/galmuri/dist/galmuri.css",
});

const FB = Object.freeze({
  DEFAULT: "sans-serif",
  KO_SANS: '"Malgun Gothic", sans-serif',
  KO_SANS_APPLE: '"Malgun Gothic", "Apple SD Gothic Neo", sans-serif',
  KO_MONO: '"D2Coding", "Consolas", monospace',
  CONSOLAS: '"Consolas", monospace',
  GALMURI: '"Malgun Gothic", monospace',
  SERIF: "serif",
  CURSIVE: "cursive",
  MONO: "monospace",
});

export const DEFAULT_FALLBACK_FONT = FB.DEFAULT;
const LOCAL_DEFAULT_NAME = "LocalFont";

export const FONT_CATALOG = Object.freeze(
  [
    ["Noto Sans KR", "Noto Sans KR (고딕 · 한글)", FONT_SOURCE.GOOGLE, FB.KO_SANS_APPLE, false],
    ["Galmuri14", "Galmuri14 (픽셀 도트 · 한글 권장)", FONT_SOURCE.GALMURI, FB.GALMURI, true],
    ["Galmuri11", "Galmuri11 (소형 픽셀 · 한글)", FONT_SOURCE.GALMURI, FB.GALMURI, true],
    ["IBM Plex Mono", "IBM Plex Mono (고정폭 · TTY)", FONT_SOURCE.GOOGLE, FB.KO_MONO, false],
    ["IBM Plex Sans KR", "IBM Plex Sans KR (고딕 · 한글)", FONT_SOURCE.GOOGLE, FB.KO_SANS, false],
    ["Do Hyeon", "Do Hyeon (도현체 · 굵은 제목)", FONT_SOURCE.GOOGLE, FB.KO_SANS, false],
    ["Black Han Sans", "Black Han Sans (초굵은 제목)", FONT_SOURCE.GOOGLE, FB.KO_SANS, false],
    ["Jua", "Jua (주아체 · 둥근 한글)", FONT_SOURCE.GOOGLE, FB.KO_SANS, false],
    ["Gowun Dodum", "Gowun Dodum (고운돋움)", FONT_SOURCE.GOOGLE, FB.KO_SANS, false],
    ["Gowun Batang", "Gowun Batang (고운바탕)", FONT_SOURCE.GOOGLE, FB.SERIF, false],
    ["Noto Serif KR", "Noto Serif KR (명조 · 한글)", FONT_SOURCE.GOOGLE, FB.SERIF, false],
    ["Nanum Gothic", "Nanum Gothic (나눔고딕)", FONT_SOURCE.GOOGLE, FB.KO_SANS, false],
    ["Nanum Gothic Coding", "Nanum Gothic Coding (나눔코딩 고정폭)", FONT_SOURCE.GOOGLE, FB.CONSOLAS, false],
    ["Nanum Myeongjo", "Nanum Myeongjo (나눔명조)", FONT_SOURCE.GOOGLE, FB.SERIF, false],
    ["Nanum Pen Script", "Nanum Pen Script (손글씨)", FONT_SOURCE.GOOGLE, FB.CURSIVE, false],
    ["Dongle", "Dongle (동글체)", FONT_SOURCE.GOOGLE, FB.DEFAULT, false],
    ["Orbit", "Orbit (오르빗 · 레트로 한글)", FONT_SOURCE.GOOGLE, FB.DEFAULT, false],
    ["Hahmlet", "Hahmlet (함렛 · 세리프)", FONT_SOURCE.GOOGLE, FB.SERIF, false],
    ["Song Myung", "Song Myung (송명체)", FONT_SOURCE.GOOGLE, FB.SERIF, false],
    ["Bagel Fat One", "Bagel Fat One (장식 제목)", FONT_SOURCE.GOOGLE, FB.DEFAULT, false],
    ["JetBrains Mono", "JetBrains Mono (코드 고정폭)", FONT_SOURCE.GOOGLE, FB.MONO, false],
    ["Courier Prime", "Courier Prime (타자기 고정폭)", FONT_SOURCE.GOOGLE, FB.MONO, false],
    ["Special Elite", "Special Elite (빈티지 타자기)", FONT_SOURCE.GOOGLE, FB.MONO, false],
    ["VT323", "VT323 (DEC 터미널 도트)", FONT_SOURCE.GOOGLE, FB.MONO, true],
    ["Press Start 2P", "Press Start 2P (레트로 8-bit)", FONT_SOURCE.GOOGLE, FB.MONO, true],
    ["Silkscreen", "Silkscreen (픽셀 영문)", FONT_SOURCE.GOOGLE, FB.MONO, true],
    ["Malgun Gothic", "Malgun Gothic (Windows 시스템)", FONT_SOURCE.SYSTEM, FB.DEFAULT, false],
  ].map(([name, label, source, fallback, pixel]) => Object.freeze({ name, label, source, fallback, pixel }))
);

export const CODE_FONT = FONT_CATALOG.find((f) => f.name === "IBM Plex Mono");

const loadedLinks = new Set();
const pendingLinks = new Map();
const resolvedSheets = new Map();
const loadedGlyphs = new Map();

function injectStylesheet(href) {
  if (loadedLinks.has(href)) return Promise.resolve(false);
  if (pendingLinks.has(href)) return pendingLinks.get(href);
  const promise = new Promise((resolve, reject) => {
    const link = Object.assign(document.createElement("link"), { rel: "stylesheet", href });
    link.onload = () => (pendingLinks.delete(href), loadedLinks.add(href), resolve(true));
    link.onerror = () => (pendingLinks.delete(href), link.remove(), reject(new Error(`폰트 CSS 로드 실패: ${href}`)));
    document.head.appendChild(link);
  });
  pendingLinks.set(href, promise);
  return promise;
}

async function ensureFontStylesheet(entry) {
  const family = entry?.name?.trim();
  if (!family) return false;
  if (entry.source === FONT_SOURCE.GALMURI) return injectStylesheet(FONT_ENDPOINT.GALMURI_CSS);
  if (entry.source !== FONT_SOURCE.GOOGLE || resolvedSheets.has(family)) return false;

  const enc = encodeURIComponent(family).replace(/%20/g, "+");
  const dual = `${FONT_ENDPOINT.GOOGLE_CSS2}?family=${enc}:wght@${FONT_WEIGHT.REGULAR};${FONT_WEIGHT.BOLD}&display=swap`;
  const single = `${FONT_ENDPOINT.GOOGLE_CSS2}?family=${enc}&display=swap`;
  try {
    await injectStylesheet(dual);
    resolvedSheets.set(family, dual);
  } catch {
    await injectStylesheet(single);
    resolvedSheets.set(family, single);
  }
  return true;
}

export function needsWebFontLoad(requests) {
  for (const { font, text = "" } of requests) {
    if (!font || (font.source !== FONT_SOURCE.GOOGLE && font.source !== FONT_SOURCE.GALMURI)) continue;
    if (font.source === FONT_SOURCE.GALMURI && !loadedLinks.has(FONT_ENDPOINT.GALMURI_CSS)) return true;
    if (font.source === FONT_SOURCE.GOOGLE && !resolvedSheets.has(font.name)) return true;
    for (const w of [FONT_WEIGHT.REGULAR, FONT_WEIGHT.BOLD]) {
      const seen = loadedGlyphs.get(`${font.name}:${w}`);
      for (const ch of String(text)) if (ch.trim() && !seen?.has(ch)) return true;
    }
  }
  return false;
}

export async function ensureWebFont(entry, { sizePx = CONTROL_RANGE.FONT_SIZE.default, text = "Aa가0" } = {}) {
  const family = entry?.name?.trim();
  if (!family) return false;
  let changed = await ensureFontStylesheet(entry);
  if (document.fonts?.load && (entry.source === FONT_SOURCE.GOOGLE || entry.source === FONT_SOURCE.GALMURI)) {
    const tasks = [];
    for (const weight of [FONT_WEIGHT.REGULAR, FONT_WEIGHT.BOLD]) {
      const key = `${family}:${weight}`;
      const seen = loadedGlyphs.get(key) || loadedGlyphs.set(key, new Set()).get(key);
      let missing = "";
      for (const ch of String(text || "")) if (ch.trim() && !seen.has(ch)) missing += ch;
      if (!missing) continue;
      changed = true;
      tasks.push(document.fonts.load(`${weight} ${sizePx}px "${family}"`, missing).then(() => {
        for (const ch of missing) seen.add(ch);
      }));
    }
    if (tasks.length) await Promise.allSettled(tasks);
  }
  return changed;
}

export const ensureFontsForRender = (requests, sizePx) =>
  Promise.all(requests.map(({ font, text }) => ensureWebFont(font, { sizePx, text }))).then((r) => r.some(Boolean));

export async function registerLocalFontFile(file) {
  const name = file.name.replace(/\.[^.]+$/, "").replace(/[^a-zA-Z0-9가-힣 _-]/g, "").trim() || LOCAL_DEFAULT_NAME;
  const face = new FontFace(name, await file.arrayBuffer());
  await face.load();
  document.fonts.add(face);
  return Object.freeze({ name, label: `${name} (로컬 파일)`, source: FONT_SOURCE.LOCAL, fallback: DEFAULT_FALLBACK_FONT, pixel: false });
}

export const buildFontCss = (entry, sizePx, bold = true) =>
  `${bold ? FONT_WEIGHT.BOLD : FONT_WEIGHT.REGULAR} ${sizePx}px "${entry.name}", ${entry.fallback || DEFAULT_FALLBACK_FONT}`;
