const $ = (id) => document.getElementById(id);

const state = {
  port: null,
  reader: null,
  writer: null,
  keepReading: false,
  mode: "query",
  receiveBuffer: [],
  logBuffer: [],
  logTimer: null,
  registrationResponsePending: false,
  controlValues: {},
  localControlUntil: {}
};

const ports = [];
const fanOptionsByMode = {
  0x00: [[0x00, "自動"], [0x01, "靜"], [0x02, "微"], [0x03, "弱"], [0x04, "強"]],
  0x01: [[0x02, "微"], [0x01, "靜"]],
  0x02: [[0x04, "強"], [0x03, "弱"], [0x02, "微"], [0x01, "靜"]],
  0x03: [[0x00, "自動"], [0x02, "微"], [0x01, "靜"]],
  0x04: [[0x00, "自動"], [0x01, "靜"], [0x02, "微"], [0x03, "弱"], [0x04, "強"]]
};

function updateFanOptions(modeValue) {
  const options = fanOptionsByMode[modeValue] ?? fanOptionsByMode[0];
  const current = state.controlValues[0x02];
  const select = $("fanControl");
  select.innerHTML = "";

  options.forEach(([value, label]) => {
    const option = document.createElement("option");
    option.value = value.toString(16).padStart(2, "0").toUpperCase();
    option.textContent = label;
    select.append(option);
  });

  const selected = options.some(([value]) => value === current) ? current : options[0][0];
  select.value = selected.toString(16).padStart(2, "0").toUpperCase();
  state.controlValues[0x02] = selected;
}

function now() {
  return new Date().toLocaleString("zh-TW", {
    hour12: false,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
    fractionalSecondDigits: 3
  });
}

function bytesToHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0").toUpperCase()).join(" ");
}

function hexToBytes(hex) {
  const cleaned = hex.replace(/[^0-9A-Fa-f]/g, "");
  if (cleaned.length % 2 !== 0) throw new Error("HEX 字串長度必須為偶數");
  return new Uint8Array(cleaned.match(/.{2}/g)?.map((part) => parseInt(part, 16)) ?? []);
}

function setNotice(message, error = false) {
  $("notice").textContent = message;
  $("notice").classList.toggle("error", error);
}

function appendLog(target, bytes) {
  const text = bytes instanceof Uint8Array ? bytesToHex(bytes) : String(bytes);
  const area = $(target);
  area.value += `${now()}  ${text}\n`;
  area.scrollTop = area.scrollHeight;
}

function checksumIsValid(bytes) {
  return bytes.length > 1 && bytes.reduce((checksum, byte) => checksum ^ byte, 0) === 0;
}

function readNullTerminatedAscii(bytes, start) {
  const end = bytes.indexOf(0, start);
  if (end < start) return null;
  return {
    text: new TextDecoder("ascii").decode(bytes.slice(start, end)),
    next: end + 1
  };
}

function parseRegistrationResponse(bytes, lengthPrefixed = false) {
  if (bytes.length < 26 ||
      (lengthPrefixed && bytes[0] !== bytes.length) ||
      !checksumIsValid(bytes)) return false;

  const classId = (bytes[1] << 8) | bytes[2];
  const version = `${bytes[3]}.${bytes[4]}`;
  const baudRates = {
    0x00: "2400",
    0x01: "4800",
    0x02: "19200",
    0x03: "9600"
  };
  const deviceId = (bytes[6] << 8) | bytes[7];
  const brand = readNullTerminatedAscii(bytes, 8);
  if (!brand || !brand.text) return false;
  const model = readNullTerminatedAscii(bytes, brand.next);
  if (!model || !model.text) return false;

  const classNames = {
    0x0000: "0 : 家庭電器"
  };
  const deviceNames = {
    0x0001: "1 : 冷氣機",
    0x0002: "2 : 洗衣機",
    0x0003: "3 : 除濕機",
    0x0004: "4 : 空氣清淨機",
    0x0005: "5 : 全熱交換器",
    0x0006: "6 : 電風扇"
  };

  $("classId").value = classNames[classId] ?? `0x${classId.toString(16).padStart(4, "0")}`;
  $("saaNet").value = version;
  $("baudValue").value = baudRates[bytes[5]] ?? `0x${bytes[5].toString(16).padStart(2, "0")}`;
  $("device").value = deviceNames[deviceId] ?? deviceId.toString();
  $("brand").value = brand.text;
  $("model").value = model.text;
  setNotice("設備註冊資料解析完成");
  return true;
}

function consumeRegistrationResponses() {
  if (!state.registrationResponsePending) return;

  let offset = 0;
  while (offset < state.receiveBuffer.length) {
    const frameLength = state.receiveBuffer[offset];
    if (frameLength >= 26 && state.receiveBuffer.length - offset >= frameLength) {
      const candidate = new Uint8Array(state.receiveBuffer.slice(offset, offset + frameLength));
      if (parseRegistrationResponse(candidate, true)) {
        state.registrationResponsePending = false;
        state.receiveBuffer.splice(0, offset + frameLength);
        return;
      }
    }
    offset++;
  }

  let start = state.receiveBuffer.indexOf(0x84);
  while (start >= 0) {
    if (start > 0) state.receiveBuffer.splice(0, start);

    let consumed = 0;
    for (let length = 26; length <= state.receiveBuffer.length; length++) {
      const candidate = new Uint8Array(state.receiveBuffer.slice(0, length));
      if (parseRegistrationResponse(candidate)) {
        state.registrationResponsePending = false;
        consumed = length;
        break;
      }
    }

    if (consumed === 0) break;
    state.receiveBuffer.splice(0, consumed);
    return;
  }
}

function processReceivedBytes(value) {
  state.receiveBuffer.push(...value);
  state.logBuffer.push(...value);

  parseErrorCodeResponse(new Uint8Array(state.receiveBuffer));
  parseRoomTemperatureResponse(new Uint8Array(state.receiveBuffer));
  parseControlServiceResponses(new Uint8Array(state.receiveBuffer));
  parseFullStatusResponse();
  consumeRegistrationResponses();

  if (state.receiveBuffer.length > 2048) {
    state.receiveBuffer.splice(0, state.receiveBuffer.length - 2048);
  }

  clearTimeout(state.logTimer);
  state.logTimer = setTimeout(() => {
    if (state.logBuffer.length) {
      appendLog("responseLog", new Uint8Array(state.logBuffer));
      state.logBuffer.length = 0;
    }
  }, 80);
}

function sendServiceRead(serviceId) {
  const values = [0x06, 0x01, serviceId, 0xff, 0xff];
  const checksum = values.reduce((result, value) => result ^ value, 0);
  const hex = bytesToHex(new Uint8Array([...values, checksum]));
  syncCustomData(hex);
  sendHex(hex);
}

function parseErrorCodeResponse(bytes) {
  const buffer = new Uint8Array(bytes);
  if (buffer.length < 6) return;

  for (let index = 0; index <= buffer.length - 6; index++) {
    const frame = buffer.slice(index, index + 6);
    if (frame[0] === 0x06 && frame[1] === 0x01 && frame[2] === 0x29 &&
        checksumIsValid(frame)) {
      updateControlValue(0x29, (frame[3] << 8) | frame[4]);
      setNotice("異常代碼讀取完成");
      return;
    }
  }
}

function parseRoomTemperatureResponse(bytes) {
  if (bytes.length < 6) return;

  for (let index = 0; index <= bytes.length - 6; index++) {
    const frame = bytes.slice(index, index + 6);
    if (frame[0] === 0x06 && frame[1] === 0x01 && frame[2] === 0x04 &&
        checksumIsValid(frame)) {
      const raw = (frame[3] << 8) | frame[4];
      if (raw === 0xffff) {
        $("roomTemperature").value = "無資料";
        state.controlValues[0x04] = raw;
      } else {
        updateControlValue(0x04, raw);
      }
      setNotice("室內溫度讀取完成");
      return;
    }
  }
}

function parseControlServiceResponses(bytes) {
  for (let index = 0; index <= bytes.length - 6; index++) {
    const frame = bytes.slice(index, index + 6);
    if (frame[0] !== 0x06 || frame[1] !== 0x01 || !checksumIsValid(frame)) continue;

    const value = (frame[3] << 8) | frame[4];
    updateControlValue(frame[2], value);
  }
}

function updateControlValue(serviceId, value) {
  if (Date.now() < (state.localControlUntil[serviceId] ?? 0)) {
    return;
  }

  state.controlValues[serviceId] = value;

  const controls = {
    0x00: "powerControl",
    0x01: "modeControl",
    0x02: "fanControl",
    0x03: "temperatureControl",
    0x11: "directionControl"
  };
  const control = controls[serviceId];
  if (serviceId === 0x04 && value === 0xffff) {
    $("roomTemperature").value = "無資料";
    return;
  }
  if (serviceId === 0x29 && value === 0xffff) {
    $("errorCode").value = "無資料";
    return;
  }
  if (value === 0xffff || (!control && serviceId !== 0x04 && serviceId !== 0x29)) return;

  if (control === "temperatureControl") {
    $("temperatureControl").value = Math.max(16, Math.min(32, value));
  } else if (control) {
    const optionValue = value.toString(16).padStart(2, "0").toUpperCase();
    if ([...$(control).options].some((option) => option.value.toUpperCase() === optionValue)) {
      $(control).value = optionValue;
    }
  } else if (serviceId === 0x04) {
    $("roomTemperature").value = `${value >= 0x8000 ? value - 0x10000 : value} °C`;
  } else if (serviceId === 0x29) {
    $("errorCode").value = `${(value >> 8).toString(16).padStart(2, "0").toUpperCase()} ${(value & 0xff).toString(16).padStart(2, "0").toUpperCase()}`;
  }

  if (serviceId === 0x01) updateFanOptions(value);
}

function parseFullStatusResponse() {
  let start = state.receiveBuffer.indexOf(0x70);
  while (start >= 0) {
    let consumed = 0;
    const available = state.receiveBuffer.length - start;

    for (let length = 7; length <= available; length++) {
      if ((length - 4) % 3 !== 0) continue;
      const frame = new Uint8Array(state.receiveBuffer.slice(start, start + length));
      if (frame[1] !== 0x00 || frame[2] !== 0x08 || !checksumIsValid(frame)) continue;

      for (let index = 3; index < frame.length - 1; index += 3) {
        updateControlValue(frame[index], (frame[index + 1] << 8) | frame[index + 2]);
      }
      consumed = length;
      break;
    }

    if (!consumed) return;
    state.receiveBuffer.splice(start, consumed);
    start = state.receiveBuffer.indexOf(0x70);
    setNotice("完整狀態已更新，切換控制模式可查看最新值");
  }
}

function applyStoredControlValues() {
  Object.entries(state.controlValues).forEach(([serviceId, value]) => {
    updateControlValue(Number(serviceId), value);
  });
}

function refreshPortList(selected = null) {
  const select = $("portSelect");
  const previous = selected === null ? select.value : String(ports.indexOf(selected));
  select.innerHTML = '<option value="">選擇已授權串口</option>';
  ports.forEach((port, index) => {
    const info = port.getInfo?.() ?? {};
    const option = document.createElement("option");
    option.value = String(index);
    const vid = info.usbVendorId ? `VID ${info.usbVendorId.toString(16).toUpperCase().padStart(4, "0")}` : "USB/Serial";
    const pid = info.usbProductId ? ` · PID ${info.usbProductId.toString(16).toUpperCase().padStart(4, "0")}` : "";
    option.textContent = `Serial ${index + 1} · ${vid}${pid}`;
    select.append(option);
  });
  select.value = previous;
  setNotice(ports.length ? `找到 ${ports.length} 個已授權串口` : "尚無已授權串口，請按 Get 選擇裝置");
}

async function refreshGrantedPorts() {
  if (!("serial" in navigator)) {
    return;
  }
  ports.splice(0, ports.length, ...(await navigator.serial.getPorts()));
  refreshPortList();
}

async function loadPorts() {
  if (!("serial" in navigator)) {
    setNotice("此瀏覽器不支援 Web Serial，請使用 Chrome 或 Edge。", true);
    return;
  }
  try {
    const selected = await navigator.serial.requestPort();
    await refreshGrantedPorts();
    if (!ports.includes(selected)) ports.push(selected);
    refreshPortList(selected);
    state.port = selected;
    setNotice("COM Port 已帶入，正在連線");
    await openPort();
  } catch (error) {
    if (error.name !== "NotFoundError") setNotice(`選擇串口失敗：${error.message}`, true);
  }
}

async function openPort() {
  try {
    if (!("serial" in navigator)) throw new Error("請使用桌面版 Chrome 或 Edge 開啟此頁");
    let port = ports[Number($("portSelect").value)] ?? state.port;
    if (!port) port = await navigator.serial.requestPort();
    await port.open({ baudRate: Number($("baudRate").value), dataBits: 8, parity: "none", stopBits: 1 });
    state.port = port;
    state.keepReading = true;
    state.reader = port.readable.getReader();
    state.writer = port.writable.getWriter();
    state.receiveBuffer.length = 0;
    state.logBuffer.length = 0;
    clearTimeout(state.logTimer);
    $("connectionBadge").textContent = "已連線";
    $("connectionBadge").classList.add("connected");
    $("openPort").disabled = true;
    $("closePort").disabled = false;
    setNotice(`串口已開啟：${$("baudRate").value} 8N1`);
    readLoop();
  } catch (error) {
    setNotice(`連線失敗：${error.message}`, true);
  }
}

async function readLoop() {
  try {
    while (state.keepReading && state.reader) {
      const { value, done } = await state.reader.read();
      if (done) break;
      if (value?.length) processReceivedBytes(value);
    }
  } catch (error) {
    if (state.keepReading) setNotice(`接收錯誤：${error.message}`, true);
  }
}

async function closePort() {
  try {
    state.keepReading = false;
    clearTimeout(state.logTimer);
    if (state.logBuffer.length) {
      appendLog("responseLog", new Uint8Array(state.logBuffer));
      state.logBuffer.length = 0;
    }
    await state.reader?.cancel();
    state.reader?.releaseLock();
    await state.writer?.close();
    state.writer?.releaseLock();
    await state.port?.close();
  } finally {
    state.port = state.reader = state.writer = null;
    state.registrationResponsePending = false;
    $("connectionBadge").textContent = "未連線";
    $("connectionBadge").classList.remove("connected");
    $("openPort").disabled = false;
    $("closePort").disabled = true;
    setNotice("串口已關閉");
  }
}

async function sendHex(hex) {
  try {
    const bytes = hexToBytes(hex);
    if (!bytes.length) throw new Error("請輸入要送出的 HEX");
    appendLog("requestLog", bytes);
    if (!state.writer) throw new Error("請先連接串口；封包已先記錄在 Request");
    state.registrationResponsePending = bytes.length === 6 &&
      bytes[0] === 0x06 && bytes[1] === 0x00 && bytes[2] === 0x00 &&
      bytes[3] === 0xff && bytes[4] === 0xff;
    if (state.registrationResponsePending) state.receiveBuffer.length = 0;
    await state.writer.write(bytes);
    setNotice("封包已送出");
  } catch (error) {
    state.registrationResponsePending = false;
    setNotice(error.message, true);
  }
}

function setMode(mode) {
  state.mode = mode;
  for (const [tab, tabMode] of [["queryTab", "query"], ["controlTab", "control"], ["serviceTab", "reference"]]) {
    const active = mode === tabMode;
    $(tab).classList.toggle("active", active);
    $(tab).setAttribute("aria-pressed", String(active));
  }
  $("serviceReference").hidden = mode !== "reference";
  $("getData").hidden = mode !== "query";
  $("commandPanel").hidden = mode === "reference";
  $("logs").hidden = mode === "reference";
  $("controlPanel").hidden = mode !== "control";
  $("deviceInfo").hidden = mode !== "query";
  $("queryCommandRow").hidden = mode === "control";
  if (mode === "control") {
    applyStoredControlValues();
    setNotice(Object.keys(state.controlValues).length
      ? "已套用最新讀取狀態"
      : "尚未讀取控制狀態");
  }
}

function sendServiceWrite(serviceId, value) {
  const normalized = value & 0xffff;
  const values = [0x06, 0x01, serviceId | 0x80, (normalized >> 8) & 0xff, normalized & 0xff];
  const checksum = values.reduce((result, value) => result ^ value, 0);
  syncCustomData(bytesToHex(new Uint8Array([...values, checksum])));
  sendHex(bytesToHex(new Uint8Array([...values, checksum])));
}

function bindControl(id, serviceId, transform = (value) => parseInt(value, 10) & 0xff) {
  $(id).addEventListener("input", (event) => {
    const value = transform(event.target.value);
    state.controlValues[serviceId] = value;
    state.localControlUntil[serviceId] = Date.now() + 1500;
    if (serviceId === 0x01) updateFanOptions(value);
    setNotice(`${event.target.options?.[event.target.selectedIndex]?.text ?? event.target.value} 已切換`);
    sendServiceWrite(serviceId, value);
  });
}

function syncCustomData(hex) {
  const parts = hex.trim().split(/\s+/);
  parts.slice(0, 6).forEach((part, index) => {
    $(`data${index + 1}`).value = part.toUpperCase();
  });
  updateXor();
}

function updateXor() {
  const values = [1, 2, 3, 4, 5].map((index) => $(`data${index}`).value);
  if (values.some((value) => !/^[0-9A-F]{2}$/.test(value))) {
    $("data6").value = "--";
    return;
  }

  const xor = values
    .map((value) => parseInt(value, 16))
    .reduce((checksum, value) => checksum ^ value, 0);
  $("data6").value = xor.toString(16).padStart(2, "0").toUpperCase();
}

document.querySelectorAll(".hex-inputs input").forEach((input) => {
  if (input.readOnly) return;
  input.addEventListener("input", () => {
    input.value = input.value.toUpperCase().replace(/[^0-9A-F]/g, "").slice(0, 2);
    updateXor();
  });
});

function expandServiceRows() {
  [...$("serviceRows").rows].forEach((row) => {
    const baseId = row.cells[0].textContent.toLowerCase();
    const access = row.cells[2].textContent;
    row.dataset.baseId = baseId;
    if (access === "R/W") {
      const writeRow = row.cloneNode(true);
      writeRow.classList.add("service-write");
      writeRow.cells[0].textContent = `0x${(parseInt(baseId, 16) + 0x80).toString(16).padStart(2, "0").toUpperCase()}`;
      writeRow.cells[2].textContent = "寫入 (W)";
      row.cells[2].textContent = "讀取 (R)";
      row.after(writeRow);
    } else if (access === "R") {
      row.cells[2].textContent = "讀取 (R)";
    }
  });
}

$("getPorts").addEventListener("click", loadPorts);
$("openPort").addEventListener("click", openPort);
$("closePort").addEventListener("click", closePort);
$("queryTab").addEventListener("click", () => setMode("query"));
$("controlTab").addEventListener("click", () => setMode("control"));
$("serviceTab").addEventListener("click", () => setMode("reference"));
$("serviceSearch").addEventListener("input", () => {
  const query = $("serviceSearch").value.trim().toLowerCase().replace(/^h['’]/, "0x");
  const exactId = /^(?:0x)?[0-9a-f]{2}$/.test(query) ? `0x${query.replace(/^0x/, "")}` : null;
  const rows = [...$("serviceRows").rows];
  let matches = 0;
  rows.forEach((row) => {
    const match = exactId
      ? row.cells[0].textContent.toLowerCase() === exactId || row.dataset.baseId === exactId
      : row.textContent.toLowerCase().includes(query);
    row.hidden = !match;
    if (match) matches++;
  });
  $("serviceCount").textContent = `顯示 ${matches} / ${rows.length} 行`;
  $("serviceEmpty").hidden = matches !== 0;
});
$("getData").addEventListener("click", () => sendHex($("getCommand").value));
$("sendQuery").addEventListener("click", () => sendHex($("getCommand").value));
$("sendCustom").addEventListener("click", () => {
  const hex = [1, 2, 3, 4, 5, 6].map((index) => $(`data${index}`).value).join(" ");
  sendHex(hex);
});
$("getCommand").addEventListener("change", (event) => syncCustomData(event.target.value));
$("clearLog").addEventListener("click", () => {
  $("requestLog").value = "";
  $("responseLog").value = "";
  state.logBuffer.length = 0;
  clearTimeout(state.logTimer);
});

bindControl("powerControl", 0x00);
bindControl("modeControl", 0x01);
bindControl("fanControl", 0x02);
bindControl("directionControl", 0x11);
bindControl("temperatureControl", 0x03);
document.querySelectorAll("[data-step]").forEach((button) => {
  button.addEventListener("click", () => {
    const input = $("temperatureControl");
    input.value = Math.max(Number(input.min), Math.min(Number(input.max), Number(input.value) + Number(button.dataset.step)));
    state.controlValues[0x03] = Number(input.value);
    state.localControlUntil[0x03] = Date.now() + 1500;
    updateControlValue(0x03, Number(input.value));
    setNotice(`設定溫度已切換為 ${input.value} °C`);
    sendServiceWrite(0x03, Number(input.value));
  });
});

$("readErrorCode").addEventListener("click", () => sendServiceRead(0x29));
$("readRoomTemperature").addEventListener("click", () => sendServiceRead(0x04));
$("readPower").addEventListener("click", () => sendServiceRead(0x00));
$("readMode").addEventListener("click", () => sendServiceRead(0x01));
$("readFan").addEventListener("click", () => sendServiceRead(0x02));
$("readDirection").addEventListener("click", () => sendServiceRead(0x11));
$("readTemperature").addEventListener("click", () => sendServiceRead(0x03));

refreshGrantedPorts();
syncCustomData($("getCommand").value);
expandServiceRows();
$("serviceSearch").dispatchEvent(new Event("input"));
