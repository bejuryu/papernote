export const BLE_UUID = Object.freeze({
  SERVICE: "49535343-fe7d-4ae5-8fa9-9fafd205e455",
  TX: "49535343-8841-43f4-a8d4-ecbe34729bb3",
  RX: "49535343-1e4d-4bd9-ba61-23c647249616",
});

export const PAPER_SPEC = Object.freeze({
  WIDTH_BYTES: 48, WIDTH_PX: 384, DOTS_PER_MM: 8, TRIM_PAD_ROWS: 8, MIN_TRIMMED_ROWS: 16,
});

export const CONTROL_RANGE = Object.freeze({
  FONT_SIZE: Object.freeze({ min: 14, max: 36, default: 20 }),
  THRESHOLD: Object.freeze({ min: 64, max: 220, default: 160 }),
  DENSITY: Object.freeze({ min: 10, max: 40, default: 36 }),
  FEED_LINES: Object.freeze({ min: 0, max: 16, default: 6, manualMin: 1 }),
});

export const BLE_SPEC = Object.freeze({
  SAFE_MTU_BYTES: 20, ROW_PACKET_BYTES: 8 + PAPER_SPEC.WIDTH_BYTES, QUERY_TIMEOUT_MS: 1200, NO_ACK_DELAY_MS: 30,
});

export const BATTERY_SPEC = Object.freeze({ MIN_MV: 6800, MAX_MV: 8400, WARN_MV: 7000, MV_PER_VOLT: 1000 });

export const ESC_POS_QUERY = Object.freeze({
  INFO: new Uint8Array([0x1e, 0x47, 0x03]),
  PAPER: new Uint8Array([0x10, 0x04, 0x04]),
});

const ESC_POS = Object.freeze({
  INIT_DENSITY_PREFIX: [0x1b, 0x40, 0x1d, 0x49, 0xf0],
  RASTER_ROW_HEADER: [0x1d, 0x76, 0x30, 0x00, PAPER_SPEC.WIDTH_BYTES & 0xff, (PAPER_SPEC.WIDTH_BYTES >> 8) & 0xff, 0x01, 0x00],
  LF: 0x0a,
  DLE_PAPER_OUT_MASK: 0x40,
});

const NOTIFY_PACKET = Object.freeze({
  ERR_PREFIX: [0x65, 0x72, 0x72, 0x3a], ERR_SUFFIX: 0x2e, ERR_LENGTH: 6, ERR_CODE_INDEX: 4,
  ERR_CODE_OK: 0x00, ERR_CODE_PAPER_OUT: 0x02, ASCII_ENCODING: "ascii", KEY_HV: "HV=", KEY_VOLT: "VOLT=",
});

export const TEST_PATTERN_SPEC = Object.freeze({
  HEIGHT: 32, BORDER_ROWS: 2, SIDE_PAD_BYTES: 4, CHECKER_ROWS: 4,
  SOLID_BYTE: 0xff, RIGHT_EDGE_MASK: 0x03, NIBBLE_HI: 0xf0, NIBBLE_LO: 0x0f,
});

export const NOTIFY_TYPE = Object.freeze({
  DEVICE_INFO: "device_info", DLE_EOT: "dle_eot", ERROR_EVENT: "error_event", UNKNOWN: "unknown",
});
export const TEXT_ALIGN = Object.freeze({ LEFT: "left", CENTER: "center", RIGHT: "right" });
export const ABORT_ERROR_NAME = "AbortError";

export const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
export const clampSpec = (v, spec) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? clamp(n, spec.min, spec.max) : spec.default;
};
export const clampDensity = (v) => clampSpec(v, CONTROL_RANGE.DENSITY);

export const buildInitAndDensity = (density) =>
  new Uint8Array([...ESC_POS.INIT_DENSITY_PREFIX, clampDensity(density)]);

export function buildRasterRowPacket(rowBytes) {
  if (!(rowBytes instanceof Uint8Array) || rowBytes.length !== PAPER_SPEC.WIDTH_BYTES) {
    throw new Error(`rowBytes must be Uint8Array(${PAPER_SPEC.WIDTH_BYTES})`);
  }
  const pkt = new Uint8Array(BLE_SPEC.ROW_PACKET_BYTES);
  pkt.set(ESC_POS.RASTER_ROW_HEADER, 0);
  pkt.set(rowBytes, ESC_POS.RASTER_ROW_HEADER.length);
  return pkt;
}

export const buildFeedCommand = (lines = CONTROL_RANGE.FEED_LINES.default) =>
  new Uint8Array(clampSpec(lines, CONTROL_RANGE.FEED_LINES)).fill(ESC_POS.LF);

export function findContentRowBounds(rows, keepPad = PAPER_SPEC.TRIM_PAD_ROWS) {
  if (!rows?.length) return { start: 0, end: 0 };
  const isBlank = (row) => row.every((b) => b === 0);
  let first = 0;
  while (first < rows.length && isBlank(rows[first])) first++;
  if (first === rows.length) return { start: 0, end: Math.min(rows.length, PAPER_SPEC.MIN_TRIMMED_ROWS) };
  let last = rows.length - 1;
  while (last > first && isBlank(rows[last])) last--;
  const start = Math.max(0, first - keepPad);
  const end = Math.min(rows.length, Math.max(start + PAPER_SPEC.MIN_TRIMMED_ROWS, last + 1 + keepPad));
  return { start, end };
}

export function buildTestPatternRows(height = TEST_PATTERN_SPEC.HEIGHT) {
  const { BORDER_ROWS, SIDE_PAD_BYTES, CHECKER_ROWS, SOLID_BYTE, RIGHT_EDGE_MASK, NIBBLE_HI, NIBBLE_LO } = TEST_PATTERN_SPEC;
  return Array.from({ length: height }, (_, y) => {
    const row = new Uint8Array(PAPER_SPEC.WIDTH_BYTES);
    if (y < BORDER_ROWS || y >= height - BORDER_ROWS) return row.fill(SOLID_BYTE);
    row[0] = SOLID_BYTE;
    row[1] = SOLID_BYTE;
    row[PAPER_SPEC.WIDTH_BYTES - 1] = RIGHT_EDGE_MASK;
    const phase = Math.floor(y / CHECKER_ROWS) % 2;
    for (let x = SIDE_PAD_BYTES; x < PAPER_SPEC.WIDTH_BYTES - SIDE_PAD_BYTES; x++) {
      row[x] = (x + phase) % 2 === 0 ? NIBBLE_HI : NIBBLE_LO;
    }
    return row;
  });
}

const estimateBatteryPct = (mv) =>
  Number.isFinite(mv) ? clamp(Math.round(((mv - BATTERY_SPEC.MIN_MV) / (BATTERY_SPEC.MAX_MV - BATTERY_SPEC.MIN_MV)) * 100), 0, 100) : null;

export const formatVoltage = (mv) =>
  Number.isFinite(mv) ? `${(mv / BATTERY_SPEC.MV_PER_VOLT).toFixed(2)}V` : null;

export function parseNotifyPacket(bytes) {
  if (!(bytes instanceof Uint8Array) || !bytes.length) return { type: NOTIFY_TYPE.UNKNOWN, raw: bytes };
  if (
    bytes.length === NOTIFY_PACKET.ERR_LENGTH &&
    NOTIFY_PACKET.ERR_PREFIX.every((v, i) => bytes[i] === v) &&
    bytes[NOTIFY_PACKET.ERR_LENGTH - 1] === NOTIFY_PACKET.ERR_SUFFIX
  ) {
    const code = bytes[NOTIFY_PACKET.ERR_CODE_INDEX];
    return {
      type: NOTIFY_TYPE.ERROR_EVENT, code,
      paperOut: code === NOTIFY_PACKET.ERR_CODE_PAPER_OUT, ok: code === NOTIFY_PACKET.ERR_CODE_OK, raw: bytes,
    };
  }
  if (bytes.length === 1) {
    return { type: NOTIFY_TYPE.DLE_EOT, status: bytes[0], paperOut: (bytes[0] & ESC_POS.DLE_PAPER_OUT_MASK) !== 0, raw: bytes };
  }
  const text = new TextDecoder(NOTIFY_PACKET.ASCII_ENCODING, { fatal: false }).decode(bytes).replace(/\0+$/, "");
  if (text.includes(NOTIFY_PACKET.KEY_HV) && text.includes(NOTIFY_PACKET.KEY_VOLT)) {
    const map = Object.fromEntries(
      text.split(",").map((p) => p.split("=")).filter((kv) => kv.length >= 2).map(([k, ...v]) => [k.trim(), v.join("=").trim()])
    );
    const mvMatch = map.VOLT?.match(/(\d+)/);
    const mv = mvMatch ? Number(mvMatch[1]) : null;
    return {
      type: NOTIFY_TYPE.DEVICE_INFO, hv: map.HV || "", sv: map.SV || "",
      voltMv: mv, batteryPct: estimateBatteryPct(mv), dpi: map.DPI ? parseInt(map.DPI, 10) : null, text, raw: bytes,
    };
  }
  return { type: NOTIFY_TYPE.UNKNOWN, text, raw: bytes };
}

export const formatHex = (bytes) => Array.from(bytes, (b) => b.toString(16).toUpperCase().padStart(2, "0")).join(" ");
