import { BleThermalTransport, TRANSPORT_EVENT } from "./adapter/ble_transport.js";
import { DEFAULT_WEATHER_CITY, fetchOpenMeteoWeather } from "./adapter/weather_api.js";
import {
  CODE_FONT, DEFAULT_FALLBACK_FONT, FONT_CATALOG, FONT_SOURCE,
  ensureFontsForRender, ensureWebFont, needsWebFontLoad, registerLocalFontFile,
} from "./core/fonts.js";
import {
  ABORT_ERROR_NAME, BLE_SPEC, CONTROL_RANGE, NOTIFY_TYPE, PAPER_SPEC,
  buildTestPatternRows, clampDensity, clampSpec, formatVoltage,
} from "./core/protocol.js";
import { formatLocalIsoDate } from "./core/raster.js";
import { renderCalendar } from "./templates/calendar.js";
import { collectCodeBlockText, renderFreeText } from "./templates/freetext.js";
import { DEFAULT_TIMETABLE_TITLE, renderTimetable } from "./templates/timetable.js";
import { DEFAULT_TODO_TITLE, renderTodo } from "./templates/todo.js";
import { renderWeather } from "./templates/weather.js";

const UI_CONFIG = Object.freeze({
  MAX_LOG_LINES: 80,
  WEEKDAYS_KO: Object.freeze(["일", "월", "화", "수", "목", "금", "토"]),
  WEATHER_GLYPHS: "날씨 °C0123456789-h:%·/",
  CALENDAR_GLYPHS: "년월일화수목금토0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  CANVAS_CONTEXT: "2d",
  DEFAULT_MODE: "todo",
});

const STATUS_LABEL = Object.freeze({
  LINK_OFF: "LINK OFF", BATT_EMPTY: "BATT --", PAPER_EMPTY: "PAPER --",
  PAPER_OK: "PAPER OK", PAPER_OUT: "PAPER OUT", CONNECT: "CONNECT", DISCONNECT: "DISCONNECT",
  OFFLINE_LOST: "OFFLINE — 연결이 끊어졌습니다.", OFFLINE_CLOSED: "OFFLINE — 연결 해제됨",
  ONLINE_READY: "ONLINE — READY", PREPARE_PRINT: "전송 준비 중...", PRINT_DONE: "인쇄 완료",
  PRINT_ABORTED: "인쇄 중단됨", PAPER_OUT_ABORT: "PAPER OUT (err:02) — 인쇄 자동 중단",
});

const CSS_STATE = Object.freeze({ OK: "status-ok", ERR: "status-err" });

const RANGE_FORMAT = Object.freeze({
  FONT_SIZE: (v) => `${v} px`,
  THRESHOLD: (v) => String(v),
  DENSITY: (v) => { const c = clampDensity(v); return `${c} (0x${c.toString(16).toUpperCase().padStart(2, "0")})`; },
  FEED_LINES: (v) => `${v}줄`,
});

const NON_PREVIEW_INPUTS = new Set(["font-search", "font-custom", "opt-density", "opt-feed", "opt-ack", "opt-scan-all"]);

const $ = (id) => document.getElementById(id);
const catalog = [...FONT_CATALOG];
const transport = new BleThermalTransport();

const state = {
  mode: UI_CONFIG.DEFAULT_MODE,
  font: catalog[0],
  autoThreshold: true,
  manualThreshold: CONTROL_RANGE.THRESHOLD.default,
  weatherHourly: null,
  lastResult: null,
  isPrinting: false,
  printAbort: null,
  rafId: 0,
  fontLoadSeq: 0,
  logLines: [],
};

const MODE_REGISTRY = Object.freeze({
  todo: {
    render: renderTodo,
    fonts: (v) => [{ font: v.font, text: `${v.title || DEFAULT_TODO_TITLE} ${v.date} ${v.items}` }],
  },
  freetext: {
    render: renderFreeText,
    fonts: (v) => {
      const code = collectCodeBlockText(v.text, v.markdown);
      return code ? [{ font: v.font, text: v.text }, { font: CODE_FONT, text: code }] : [{ font: v.font, text: v.text }];
    },
  },
  weather: {
    render: renderWeather,
    fonts: (v) => [{ font: v.font, text: `${v.city} ${v.temp} ${v.minmax} ${v.extra} ${UI_CONFIG.WEATHER_GLYPHS}` }],
  },
  timetable: {
    render: renderTimetable,
    fonts: (v) => [{ font: v.font, text: `${v.ttTitle || DEFAULT_TIMETABLE_TITLE} ${v.ttDate} ${v.ttItems}` }],
  },
  calendar: {
    render: renderCalendar,
    fonts: (v) => [{ font: v.font, text: `${v.calMonth} ${v.calNotes} ${UI_CONFIG.CALENDAR_GLYPHS}` }],
  },
});

const getActiveMode = () => MODE_REGISTRY[state.mode] || MODE_REGISTRY.todo;

function readFormValues() {
  const fd = new FormData($("studio-form"));
  return {
    ...Object.fromEntries(fd),
    font: state.font,
    fontSize: clampSpec(fd.get("fontSize"), CONTROL_RANGE.FONT_SIZE),
    bold: fd.has("bold"),
    sprocket: fd.has("sprocket"),
    markdown: fd.has("markdown"),
    calHighlightToday: fd.has("calHighlightToday"),
    ack: fd.has("ack"),
    scanAll: fd.has("scanAll"),
    temp: Number(fd.get("temp")),
    hourly: state.weatherHourly,
    threshold: state.autoThreshold ? null : state.manualThreshold,
  };
}

function appendLog(msg) {
  state.logLines.push(`[${new Date().toTimeString().slice(0, 8)}] ${msg}`);
  if (state.logLines.length > UI_CONFIG.MAX_LOG_LINES) state.logLines.shift();
  const box = $("ble-log");
  box.textContent = state.logLines.join("\n");
  box.scrollTop = box.scrollHeight;
}

function setFontFeedback(message = "") {
  const el = $("font-feedback");
  el.textContent = message;
  el.hidden = !message;
}

function updatePaperBadge(isOut) {
  const el = $("status-paper");
  el.textContent = isOut ? STATUS_LABEL.PAPER_OUT : STATUS_LABEL.PAPER_OK;
  el.classList.toggle(CSS_STATE.ERR, isOut);
  el.classList.toggle(CSS_STATE.OK, !isOut);
}

function resetStatusDisplay() {
  $("status-device").textContent = STATUS_LABEL.LINK_OFF;
  $("status-volt").textContent = STATUS_LABEL.BATT_EMPTY;
  const paper = $("status-paper");
  paper.textContent = STATUS_LABEL.PAPER_EMPTY;
  paper.classList.remove(CSS_STATE.OK, CSS_STATE.ERR);
}

function syncControls() {
  const connected = transport.isConnected;
  $("btn-print").disabled = !(connected && !state.isPrinting && state.lastResult);
  $("btn-cancel").disabled = !state.isPrinting;
  for (const id of ["btn-feed", "btn-test-pattern", "btn-refresh"]) $(id).disabled = !connected || state.isPrinting;
  $("btn-connect").textContent = connected ? STATUS_LABEL.DISCONNECT : STATUS_LABEL.CONNECT;
  $("btn-auto-threshold").setAttribute("aria-pressed", String(state.autoThreshold));
}

function syncRangeEl(input) {
  const key = input?.dataset?.range;
  if (key && RANGE_FORMAT[key]) $(`${input.id}-val`).textContent = RANGE_FORMAT[key](input.value);
}

function initControlDefaults() {
  const now = new Date();
  const isoDate = formatLocalIsoDate(now);
  const dateLabel = `${isoDate} (${UI_CONFIG.WEEKDAYS_KO[now.getDay()]})`;
  $("todo-title").value = DEFAULT_TODO_TITLE;
  $("todo-date").value = dateLabel;
  $("tt-title").value = DEFAULT_TIMETABLE_TITLE;
  $("tt-date").value = dateLabel;
  $("cal-month").value = isoDate.slice(0, 7);
  $("wt-city").value = DEFAULT_WEATHER_CITY;
  $("ack-hint").textContent = `해제 시 WriteWithoutResponse 모드로 전송 (행간 지연 ${BLE_SPEC.NO_ACK_DELAY_MS} ms)`;

  document.querySelectorAll("input[data-range]").forEach((input) => {
    const spec = CONTROL_RANGE[input.dataset.range];
    Object.assign(input, { min: spec.min, max: spec.max, value: spec.default });
    syncRangeEl(input);
  });
}

function populateFontSelect(filter = "") {
  const q = filter.trim().toLowerCase();
  const opts = catalog
    .filter((f) => !q || f.name.toLowerCase().includes(q) || f.label.toLowerCase().includes(q))
    .map((f) => new Option(f.label, f.name, false, f.name === state.font.name));
  $("font-select").replaceChildren(...opts);
}

function executeRender() {
  const values = readFormValues();
  const spec = getActiveMode();
  const res = spec.render(values);

  if (state.autoThreshold && res.threshold != null) {
    const thrInput = $("opt-threshold");
    thrInput.value = String(res.threshold);
    syncRangeEl(thrInput);
  }

  state.lastResult = res;
  const canvas = $("preview-canvas");
  Object.assign(canvas, { width: res.width, height: res.height });
  canvas.getContext(UI_CONFIG.CANVAS_CONTEXT).putImageData(new ImageData(res.previewRgba, res.width, res.height), 0, 0);

  const mm = (res.height / PAPER_SPEC.DOTS_PER_MM).toFixed(1);
  $("preview-meta").textContent = `${res.width} × ${res.height} px · ${mm} mm`;
  $("dock-meta").textContent = `${mm} mm (${res.height}행)`;
  syncControls();

  const requests = spec.fonts(values);
  if (needsWebFontLoad(requests)) {
    const seq = ++state.fontLoadSeq;
    ensureFontsForRender(requests, values.fontSize)
      .then((changed) => { if (changed && seq === state.fontLoadSeq) executeRender(); })
      .catch((err) => appendLog(`폰트 로드 경고: ${err.message}`));
  }
}

function scheduleRender() {
  if (state.rafId) return;
  state.rafId = requestAnimationFrame(() => { state.rafId = 0; executeRender(); });
}

function switchMode(modeId) {
  if (!MODE_REGISTRY[modeId]) return;
  state.mode = modeId;
  document.querySelectorAll(".mode-form").forEach((el) => { el.hidden = el.dataset.mode !== modeId; });
  scheduleRender();
}

async function selectFont(entry) {
  state.font = entry;
  setFontFeedback("");
  appendLog(`폰트 선택: ${entry.name}`);
  const values = readFormValues();
  await ensureFontsForRender(getActiveMode().fonts(values), values.fontSize).catch((e) => appendLog(`폰트 로드 경고: ${e.message}`));
  executeRender();
}

async function handleLoadGoogleFont() {
  const name = $("font-custom").value.trim();
  if (!name) return;
  setFontFeedback("");
  const existing = catalog.find((f) => f.name.toLowerCase() === name.toLowerCase());
  if (existing) { $("font-select").value = existing.name; await selectFont(existing); return; }

  const btn = $("btn-load-gfont");
  btn.setAttribute("aria-busy", "true");
  const entry = Object.freeze({ name, label: `${name} (Google Fonts)`, source: FONT_SOURCE.GOOGLE, fallback: DEFAULT_FALLBACK_FONT, pixel: false });
  try {
    await ensureWebFont(entry, { sizePx: clampSpec($("opt-font-size").value, CONTROL_RANGE.FONT_SIZE) });
    catalog.unshift(entry);
    populateFontSelect($("font-search").value);
    $("font-select").value = entry.name;
    await selectFont(entry);
  } catch {
    const msg = `"${name}" 폰트를 Google Fonts에서 찾을 수 없습니다.`;
    setFontFeedback(msg);
    appendLog(`폰트 오류: ${msg}`);
  } finally {
    btn.removeAttribute("aria-busy");
  }
}

const pollPrinterStatus = async () => { await transport.queryDeviceInfo(); await transport.queryPaperStatus(); };

async function runPrint(rows) {
  if (!transport.isConnected || state.isPrinting || !rows?.length) return;
  state.isPrinting = true;
  state.printAbort = new AbortController();
  syncControls();

  const progress = $("print-progress");
  Object.assign(progress, { hidden: false, value: 0 });
  $("print-status").textContent = STATUS_LABEL.PREPARE_PRINT;
  const values = readFormValues();
  let warningMsg = "";

  try {
    await transport.printRows(rows, {
      density: clampDensity(values.density),
      feedLines: clampSpec(values.feedLines, CONTROL_RANGE.FEED_LINES),
      withResponse: values.ack,
      signal: state.printAbort.signal,
      onWarning: (msg) => { warningMsg = msg; },
      onProgress: (cur, total) => {
        const pct = Math.round((cur / total) * 100);
        progress.value = pct;
        $("print-status").textContent = `인쇄 중: ${cur} / ${total}행 (${pct}%)`;
      },
    });
    $("print-status").textContent = warningMsg ? `${STATUS_LABEL.PRINT_DONE} (${warningMsg})` : STATUS_LABEL.PRINT_DONE;
  } catch (err) {
    const aborted = err.name === ABORT_ERROR_NAME;
    $("print-status").textContent = aborted ? STATUS_LABEL.PRINT_ABORTED : `오류: ${err.message}`;
    appendLog(aborted ? "인쇄가 중단되었습니다." : `오류: ${err.message}`);
  } finally {
    state.isPrinting = false;
    state.printAbort = null;
    syncControls();
  }
}

async function handleConnectToggle() {
  if (transport.isConnected) {
    await transport.disconnect();
    resetStatusDisplay();
    $("print-status").textContent = STATUS_LABEL.OFFLINE_CLOSED;
    syncControls();
    return;
  }
  const btn = $("btn-connect");
  btn.disabled = true;
  try {
    await transport.connect({ acceptAll: $("opt-scan-all").checked });
    await pollPrinterStatus();
    $("print-status").textContent = STATUS_LABEL.ONLINE_READY;
  } catch (err) {
    appendLog(`연결 오류: ${err.message}`);
    $("print-status").textContent = `연결 실패: ${err.message}`;
  } finally {
    btn.disabled = false;
    syncControls();
  }
}

async function handleWeatherFetch() {
  const btn = $("wt-fetch");
  btn.setAttribute("aria-busy", "true");
  try {
    const data = await fetchOpenMeteoWeather($("wt-city").value);
    const { elements } = $("studio-form");
    for (const k of ["city", "temp", "cond", "minmax", "extra"]) elements[k].value = data[k];
    state.weatherHourly = data.hourly;
    appendLog(`날씨 조회 완료: ${data.city} ${data.temp}°C`);
    scheduleRender();
  } catch (err) {
    appendLog(`날씨 조회 오류: ${err.message}`);
  } finally {
    btn.removeAttribute("aria-busy");
  }
}

function bindTransportEvents() {
  transport.addEventListener(TRANSPORT_EVENT.LOG, ({ detail }) => appendLog(detail));
  transport.addEventListener(TRANSPORT_EVENT.STATUS, ({ detail: parsed }) => {
    if (parsed.type === NOTIFY_TYPE.DEVICE_INFO) {
      $("status-device").textContent = `LINK ${parsed.sv || "OK"}`;
      $("status-volt").textContent = `BATT ${formatVoltage(parsed.voltMv) || "--"}${parsed.batteryPct !== null ? ` (${parsed.batteryPct}%)` : ""}`;
    } else if (parsed.type === NOTIFY_TYPE.DLE_EOT) {
      updatePaperBadge(parsed.paperOut);
    } else if (parsed.type === NOTIFY_TYPE.ERROR_EVENT) {
      updatePaperBadge(parsed.paperOut);
      if (parsed.paperOut && state.isPrinting) { state.printAbort?.abort(); $("print-status").textContent = STATUS_LABEL.PAPER_OUT_ABORT; }
    }
  });
  transport.addEventListener(TRANSPORT_EVENT.DISCONNECT, () => {
    state.printAbort?.abort();
    state.isPrinting = false;
    resetStatusDisplay();
    $("print-status").textContent = STATUS_LABEL.OFFLINE_LOST;
    syncControls();
  });
}

const ACTION_HANDLERS = Object.freeze({
  connect: handleConnectToggle,
  poll: () => pollPrinterStatus().catch((e) => appendLog(`조회 실패: ${e.message}`)),
  "fetch-weather": handleWeatherFetch,
  "load-gfont": handleLoadGoogleFont,
  "auto-threshold": () => {
    state.autoThreshold = !state.autoThreshold;
    if (!state.autoThreshold) state.manualThreshold = Number($("opt-threshold").value);
    syncControls();
    scheduleRender();
  },
  feed: () => {
    const lines = Math.max(CONTROL_RANGE.FEED_LINES.manualMin, clampSpec($("opt-feed").value, CONTROL_RANGE.FEED_LINES));
    transport.feedPaper(lines, $("opt-ack").checked).catch((e) => appendLog(`용지 배출 오류: ${e.message}`));
  },
  "test-pattern": () => runPrint(buildTestPatternRows()),
  print: () => { executeRender(); if (state.lastResult) runPrint(state.lastResult.rows); },
  cancel: () => state.printAbort?.abort(),
});

function handleFormInput({ target }) {
  syncRangeEl(target);
  if (target.id === "mode-select") { switchMode(target.value); return; }
  if (target.id === "font-search") { populateFontSelect(target.value); return; }
  if (target.id === "font-custom") { setFontFeedback(""); return; }
  if (target.id === "font-select") { const f = catalog.find((x) => x.name === target.value); if (f) selectFont(f); return; }
  if (target.id === "font-file") {
    const file = target.files?.[0];
    if (!file) return;
    registerLocalFontFile(file)
      .then(async (entry) => { catalog.unshift(entry); populateFontSelect($("font-search").value); $("font-select").value = entry.name; await selectFont(entry); })
      .catch((err) => appendLog(`로컬 폰트 로드 오류: ${err.message}`));
    return;
  }
  if (target.id === "opt-threshold") {
    state.autoThreshold = false;
    state.manualThreshold = Number(target.value);
    syncControls();
  }
  if (target.id === "wt-city" || target.id === "wt-temp") state.weatherHourly = null;
  if (!NON_PREVIEW_INPUTS.has(target.id)) scheduleRender();
}

async function init() {
  initControlDefaults();
  if (!BleThermalTransport.isSupported()) { $("unsupported-banner").hidden = false; $("btn-connect").disabled = true; }
  bindTransportEvents();
  populateFontSelect();

  const form = $("studio-form");
  form.addEventListener("submit", (e) => e.preventDefault());
  form.addEventListener("input", handleFormInput);
  document.addEventListener("click", (e) => {
    const act = e.target.closest("[data-action]");
    if (act && !act.disabled) ACTION_HANDLERS[act.dataset.action]?.();
  });
  document.fonts?.addEventListener?.("loadingdone", scheduleRender);

  await selectFont(state.font);
  syncControls();
}

init();
