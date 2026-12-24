import {
  ABORT_ERROR_NAME, BATTERY_SPEC, BLE_SPEC, BLE_UUID, CONTROL_RANGE, ESC_POS_QUERY, NOTIFY_TYPE,
  buildFeedCommand, buildInitAndDensity, buildRasterRowPacket, formatHex, formatVoltage, parseNotifyPacket,
} from "../core/protocol.js";

export const TRANSPORT_EVENT = Object.freeze({ LOG: "log", STATUS: "status", DISCONNECT: "disconnect" });
const BLE_DOM_EVENT = Object.freeze({
  DISCONNECTED: "gattserverdisconnected",
  VALUE_CHANGED: "characteristicvaluechanged",
});
const DEFAULT_DEVICE_LABEL = "Printer";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class BleThermalTransport extends EventTarget {
  #device = null;
  #server = null;
  #txChar = null;
  #rxChar = null;
  #connAbort = null;
  #chunkLimit = BLE_SPEC.ROW_PACKET_BYTES;
  #waiters = new Set();

  get isConnected() {
    return Boolean(this.#device?.gatt?.connected && this.#txChar);
  }

  static isSupported() {
    return typeof navigator !== "undefined" && Boolean(navigator.bluetooth);
  }

  #emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  #resetHandles() {
    this.#connAbort?.abort();
    this.#connAbort = null;
    for (const finish of [...this.#waiters]) finish(null);
    this.#waiters.clear();
    this.#server = null;
    this.#txChar = null;
    this.#rxChar = null;
    this.#chunkLimit = BLE_SPEC.ROW_PACKET_BYTES;
  }

  #handleDisconnected() {
    this.#resetHandles();
    this.#emit(TRANSPORT_EVENT.LOG, "BLE 연결이 끊어졌습니다.");
    this.#emit(TRANSPORT_EVENT.DISCONNECT);
  }

  #handleNotify(event) {
    const view = event.target.value;
    const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
    const parsed = parseNotifyPacket(bytes);
    this.#emit(TRANSPORT_EVENT.LOG, `RX (${bytes.length} B) ${formatHex(bytes)}${parsed.text ? ` | ${parsed.text}` : ""}`);
    this.#emit(TRANSPORT_EVENT.STATUS, parsed);
    for (const finish of [...this.#waiters]) finish(parsed, true);
  }

  #waitFor(predicate, timeoutMs = BLE_SPEC.QUERY_TIMEOUT_MS) {
    return new Promise((resolve) => {
      const finish = (candidate, checkPredicate = false) => {
        if (checkPredicate && (!candidate || !predicate(candidate))) return;
        clearTimeout(timer);
        this.#waiters.delete(finish);
        resolve(candidate);
      };
      const timer = setTimeout(() => finish(null), timeoutMs);
      this.#waiters.add(finish);
    });
  }

  async #writeRawChunk(bytes, withResponse) {
    const props = this.#txChar.properties;
    const canAck = Boolean(props?.write && this.#txChar.writeValueWithResponse);
    const canNoAck = Boolean(props?.writeWithoutResponse && this.#txChar.writeValueWithoutResponse);
    if ((withResponse && canAck) || (!canNoAck && canAck)) return this.#txChar.writeValueWithResponse(bytes);
    if (canNoAck) return this.#txChar.writeValueWithoutResponse(bytes);
    return this.#txChar.writeValue(bytes);
  }

  async #query(cmd, expectedType) {
    const pending = this.#waitFor((p) => p.type === expectedType);
    this.#emit(TRANSPORT_EVENT.LOG, `TX ${formatHex(cmd)}`);
    await this.writeBytes(cmd, true);
    return pending;
  }

  async #verifyPrePrintState(onWarning) {
    const paper = await this.queryPaperStatus();
    if (paper?.paperOut) throw new Error("용지가 없습니다 (DLE EOT 4 = 0x52). 용지를 장착한 뒤 다시 시도하세요.");
    const info = await this.queryDeviceInfo();
    if (info?.voltMv !== null && info?.voltMv <= BATTERY_SPEC.WARN_MV) {
      const msg = `배터리 저전압 (${formatVoltage(info.voltMv)}) — 출력이 흐릴 수 있습니다.`;
      this.#emit(TRANSPORT_EVENT.LOG, `경고: ${msg}`);
      onWarning?.(msg);
    }
  }

  async connect({ acceptAll = false } = {}) {
    if (!BleThermalTransport.isSupported()) {
      throw new Error("이 브라우저는 Web Bluetooth를 지원하지 않습니다. Chrome 또는 Edge를 사용하세요.");
    }
    const opts = acceptAll
      ? { acceptAllDevices: true, optionalServices: [BLE_UUID.SERVICE] }
      : { filters: [{ services: [BLE_UUID.SERVICE] }] };
    const device = await navigator.bluetooth.requestDevice(opts);

    this.#resetHandles();
    this.#device = device;
    this.#connAbort = new AbortController();
    const { signal } = this.#connAbort;

    device.addEventListener(BLE_DOM_EVENT.DISCONNECTED, () => this.#handleDisconnected(), { signal });
    this.#server = await device.gatt.connect();
    const service = await this.#server.getPrimaryService(BLE_UUID.SERVICE);
    [this.#txChar, this.#rxChar] = await Promise.all([
      service.getCharacteristic(BLE_UUID.TX),
      service.getCharacteristic(BLE_UUID.RX),
    ]);
    await this.#rxChar.startNotifications();
    this.#rxChar.addEventListener(BLE_DOM_EVENT.VALUE_CHANGED, (ev) => this.#handleNotify(ev), { signal });

    this.#emit(TRANSPORT_EVENT.LOG, `연결 완료: ${device.name || device.id}`);
    return { name: device.name || DEFAULT_DEVICE_LABEL, id: device.id };
  }

  async disconnect() {
    this.#connAbort?.abort();
    if (this.#rxChar) await this.#rxChar.stopNotifications().catch(() => {});
    if (this.#device?.gatt?.connected) this.#device.gatt.disconnect();
    this.#resetHandles();
    this.#emit(TRANSPORT_EVENT.LOG, "연결 해제됨");
  }

  async writeBytes(bytes, withResponse = true) {
    if (!this.isConnected) throw new Error("프린터가 연결되어 있지 않습니다.");
    let offset = 0;
    while (offset < bytes.length) {
      const len = Math.min(this.#chunkLimit, bytes.length - offset);
      try {
        await this.#writeRawChunk(bytes.subarray(offset, offset + len), withResponse);
        offset += len;
      } catch (err) {
        if (!this.isConnected || len <= BLE_SPEC.SAFE_MTU_BYTES || this.#chunkLimit <= BLE_SPEC.SAFE_MTU_BYTES) throw err;
        this.#chunkLimit = BLE_SPEC.SAFE_MTU_BYTES;
        this.#emit(TRANSPORT_EVENT.LOG, `MTU 제한 감지 (${err.name || "Error"}) -> ${BLE_SPEC.SAFE_MTU_BYTES} B 청크 폴백 전환`);
      }
    }
  }

  queryDeviceInfo() { return this.#query(ESC_POS_QUERY.INFO, NOTIFY_TYPE.DEVICE_INFO); }
  queryPaperStatus() { return this.#query(ESC_POS_QUERY.PAPER, NOTIFY_TYPE.DLE_EOT); }

  async feedPaper(lines = CONTROL_RANGE.FEED_LINES.default, withResponse = true) {
    const cmd = buildFeedCommand(lines);
    if (!cmd.length) return;
    this.#emit(TRANSPORT_EVENT.LOG, `TX Feed ${formatHex(cmd)}`);
    await this.writeBytes(cmd, withResponse);
  }

  async printRows(rows, { density, feedLines = CONTROL_RANGE.FEED_LINES.default, withResponse = true, delayMs = 0, signal, onProgress, onWarning } = {}) {
    if (!rows?.length) return;
    await this.#verifyPrePrintState(onWarning);
    const initCmd = buildInitAndDensity(density);
    this.#emit(TRANSPORT_EVENT.LOG, `TX Init+Density ${formatHex(initCmd)}`);
    await this.writeBytes(initCmd, withResponse);

    const rowDelay = withResponse ? delayMs : Math.max(delayMs, BLE_SPEC.NO_ACK_DELAY_MS);
    for (let i = 0; i < rows.length; i++) {
      if (signal?.aborted) throw new DOMException("인쇄가 중단되었습니다.", ABORT_ERROR_NAME);
      await this.writeBytes(buildRasterRowPacket(rows[i]), withResponse);
      if (rowDelay > 0) await sleep(rowDelay);
      onProgress?.(i + 1, rows.length);
    }
    await this.feedPaper(feedLines, withResponse);
    this.#emit(TRANSPORT_EVENT.LOG, `인쇄 완료: ${rows.length}행 전송`);
    await this.queryDeviceInfo().catch(() => {});
  }
}
