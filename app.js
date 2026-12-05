let client = null;
let espTimeout = null;
let webPingInterval = null;
let lastAck = "";
let bootBaudSynced = false;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// =========================================================================
// STATE & KONFIGURASI SERIAL PLOTTER
// =========================================================================
const PLOT_COLORS = ['#10b981', '#3b82f6', '#f59e0b', '#ec4899', '#a855f7', '#06b6d4'];
const MAX_PLOT_POINTS = 120;
let plotSeries = []; // [{ name: 'Ch 1', data: [val1, val2, ...] }]
let plotLineBuffer = "";
let isPlotPaused = false;

function toggleWifiPanel() {
  const p = document.getElementById('wifiPanel');
  p.style.display = (p.style.display === 'block') ? 'none' : 'block';
}

function togglePinoutPanel() {
  const body = document.getElementById('pinoutBody');
  const btn = document.getElementById('btnTogglePinout');
  if (body.style.display === 'none') {
    body.style.display = 'block';
    btn.innerText = 'Sembunyikan';
  } else {
    body.style.display = 'none';
    btn.innerText = 'Tampilkan';
  }
}

function kirimPengaturanWifi() {
  if (!client || !client.connected) return alert('Hubungkan ke broker MQTT terlebih dahulu!');
  const ssid = document.getElementById('newWifiSsid').value.trim();
  const pass = document.getElementById('newWifiPass').value;
  if (!ssid) return alert('Masukkan nama WiFi (SSID) baru!');
  if (!confirm(`Ganti WiFi ESP32 ke "${ssid}" dan restart ESP32 sekarang?`)) return;

  const prefix = document.getElementById('topicPrefix').value.trim();
  client.publish(prefix + '/cmd', `WIFI|${ssid}|${pass}`, { qos: 0 });
  document.getElementById('statusLog').innerText = `Perintah ganti WiFi ke "${ssid}" terkirim. Menunggu ESP32 restart...`;
  document.getElementById('wifiPanel').style.display = 'none';
}

function ubahBootloaderBaud() {
  if (!client || !client.connected) return alert('Hubungkan ke broker MQTT terlebih dahulu!');
  const fBaud = document.getElementById('flashBaudSelect').value;
  const prefix = document.getElementById('topicPrefix').value.trim();
  client.publish(prefix + '/cmd', 'FLASH_BAUD|' + fBaud, { qos: 0 });
}

function setEspOnline() {
  const espB = document.getElementById('espBadge');
  espB.innerText = 'ESP32 Online';
  espB.className = 'badge';
  clearTimeout(espTimeout);
  espTimeout = setTimeout(() => {
    espB.innerText = 'ESP32 Offline';
    espB.className = 'badge off';
    bootBaudSynced = false;
  }, 15000);
}

function setUploadState(text, type) {
  const el = document.getElementById('uploadStateBadge');
  el.innerText = text;
  el.className = 'badge' + (type === 'warn' ? ' warn' : type === 'off' ? ' off' : '');
}

function setUnoCommState(text, type) {
  const el = document.getElementById('unoCommBadge');
  el.innerText = text;
  el.className = 'badge' + (type === 'warn' ? ' warn' : type === 'off' ? ' off' : '');
}

// =========================================================================
// KONTROL SAKELAR & TAMPILAN SERIAL MONITOR + PLOTTER
// =========================================================================
function toggleSerialStream() {
  const isEnabled = document.getElementById('chkEnableSerial').checked;
  const badge = document.getElementById('serialStateBadge');

  if (isEnabled) {
    badge.innerText = 'Aktif';
    badge.className = 'badge';
  } else {
    badge.innerText = 'Nonaktif';
    badge.className = 'badge off';
  }

  if (client && client.connected) {
    const prefix = document.getElementById('topicPrefix').value.trim();
    client.publish(prefix + '/cmd', 'SERIAL_EN|' + (isEnabled ? '1' : '0'), { qos: 0 });
  }
}

function setSerialView(mode) {
  const plotSec = document.getElementById('plotterSection');
  const monSec = document.getElementById('monitorSection');
  document.getElementById('tabBoth').classList.toggle('active', mode === 'both');
  document.getElementById('tabMon').classList.toggle('active', mode === 'monitor');
  document.getElementById('tabPlot').classList.toggle('active', mode === 'plotter');

  if (mode === 'both') {
    plotSec.style.display = 'block';
    monSec.style.display = 'block';
  } else if (mode === 'monitor') {
    plotSec.style.display = 'none';
    monSec.style.display = 'block';
  } else {
    plotSec.style.display = 'block';
    monSec.style.display = 'none';
  }
  drawPlotter();
}

function appendSerial(text) {
  const term = document.getElementById('serialTerminal');
  term.textContent += text;
  if (term.textContent.length > 25000) {
    term.textContent = term.textContent.slice(-20000);
  }
  if (document.getElementById('chkAutoScroll').checked) {
    term.scrollTop = term.scrollHeight;
  }

  // Teruskan potongan baris ke parser grafik plotter
  prosesDataPlotter(text);
}

function clearAllSerial() {
  document.getElementById('serialTerminal').textContent = '';
  clearPlotter();
}

function togglePausePlot() {
  isPlotPaused = !isPlotPaused;
  document.getElementById('btnPausePlot').innerText = isPlotPaused ? 'Resume' : 'Pause';
}

function clearPlotter() {
  plotSeries = [];
  plotLineBuffer = "";
  document.getElementById('plotterLegend').innerHTML = 'Menunggu data angka (contoh: <code>512, 3.3</code> atau <code>Suhu:28.5</code>)...';
  drawPlotter();
}

function prosesDataPlotter(chunk) {
  if (isPlotPaused) return;
  plotLineBuffer += chunk;
  const lines = plotLineBuffer.split(/\r?\n/);
  plotLineBuffer = lines.pop(); // Simpan sisa baris yang belum selesai (\n)

  let updated = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Pisahkan berdasarkan koma, tab, atau spasi
    const tokens = line.split(/[\s,;\t]+/).filter(Boolean);
    const parsedItems = [];

    for (let idx = 0; idx < tokens.length; idx++) {
      const tok = tokens[idx];
      let label = null;
      let numStr = tok;

      if (tok.includes(':')) {
        const parts = tok.split(':');
        if (parts.length === 2 && parts[1] !== '') {
          label = parts[0].trim();
          numStr = parts[1].trim();
        }
      }

      const val = parseFloat(numStr);
      if (!isNaN(val) && isFinite(val)) {
        parsedItems.push({ label, val });
      }
    }

    if (parsedItems.length > 0) {
      updated = true;
      const channelCount = Math.min(parsedItems.length, 6);

      for (let ch = 0; ch < channelCount; ch++) {
        if (!plotSeries[ch]) {
          plotSeries[ch] = {
            name: parsedItems[ch].label || `Ch ${ch + 1}`,
            data: []
          };
        } else if (parsedItems[ch].label) {
          plotSeries[ch].name = parsedItems[ch].label;
        }

        plotSeries[ch].data.push(parsedItems[ch].val);
        if (plotSeries[ch].data.length > MAX_PLOT_POINTS) {
          plotSeries[ch].data.shift();
        }
      }
    }
  }

  if (updated) {
    updatePlotterLegend();
    drawPlotter();
  }
}

function updatePlotterLegend() {
  const legendEl = document.getElementById('plotterLegend');
  if (plotSeries.length === 0) return;

  legendEl.innerHTML = plotSeries.map((s, idx) => {
    const color = PLOT_COLORS[idx % PLOT_COLORS.length];
    const lastVal = s.data.length > 0 ? s.data[s.data.length - 1] : '-';
    return `<span class="legend-item"><span class="legend-dot" style="background:${color}"></span>${s.name}: <b>${lastVal}</b></span>`;
  }).join('');
}

function drawPlotter() {
  const canvas = document.getElementById('plotterCanvas');
  if (!canvas || canvas.offsetParent === null) return;

  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  if (canvas.width !== Math.floor(rect.width * dpr) || canvas.height !== Math.floor(rect.height * dpr)) {
    canvas.width = Math.floor(rect.width * dpr);
    canvas.height = Math.floor(rect.height * dpr);
  }

  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.scale(dpr, dpr);

  const w = rect.width;
  const h = rect.height;
  const padLeft = 48;
  const padRight = 12;
  const padTop = 14;
  const padBottom = 18;
  const plotW = w - padLeft - padRight;
  const plotH = h - padTop - padBottom;

  ctx.clearRect(0, 0, w, h);

  // Cari nilai minimum & maksimum seluruh kanal untuk auto-scale Y
  let minVal = Infinity;
  let maxVal = -Infinity;
  for (const s of plotSeries) {
    for (const v of s.data) {
      if (v < minVal) minVal = v;
      if (v > maxVal) maxVal = v;
    }
  }

  if (!isFinite(minVal) || !isFinite(maxVal)) {
    minVal = 0;
    maxVal = 1023;
  } else if (minVal === maxVal) {
    minVal -= 1;
    maxVal += 1;
  } else {
    const margin = (maxVal - minVal) * 0.08;
    minVal -= margin;
    maxVal += margin;
  }

  // Gambar grid horizontal & label skala sumbu Y
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 1;
  ctx.fillStyle = '#94a3b8';
  ctx.font = '10px Consolas, monospace';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';

  const gridLines = 4;
  for (let i = 0; i <= gridLines; i++) {
    const ratio = i / gridLines;
    const y = padTop + ratio * plotH;
    const valLabel = maxVal - ratio * (maxVal - minVal);

    ctx.beginPath();
    ctx.moveTo(padLeft, y);
    ctx.lineTo(w - padRight, y);
    ctx.stroke();

    ctx.fillText(valLabel.toFixed(Math.abs(valLabel) >= 100 ? 0 : 2), padLeft - 6, y);
  }

  // Gambar kurva tiap kanal
  plotSeries.forEach((s, idx) => {
    if (s.data.length < 2) return;
    ctx.strokeStyle = PLOT_COLORS[idx % PLOT_COLORS.length];
    ctx.lineWidth = 2;
    ctx.beginPath();

    s.data.forEach((val, i) => {
      const x = padLeft + (i / (MAX_PLOT_POINTS - 1)) * plotW;
      const normY = (val - minVal) / (maxVal - minVal);
      const y = padTop + plotH - normY * plotH;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  });

  ctx.restore();
}

function ubahBaudrateSerial() {
  if (!client || !client.connected) return alert('Hubungkan ke broker MQTT terlebih dahulu!');
  const baud = document.getElementById('baudSelect').value;
  const prefix = document.getElementById('topicPrefix').value.trim();
  client.publish(prefix + '/cmd', 'BAUD|' + baud, { qos: 0 });
}

function resetArduinoUno() {
  if (!client || !client.connected) return alert('Hubungkan ke broker MQTT terlebih dahulu!');
  const prefix = document.getElementById('topicPrefix').value.trim();
  document.getElementById('statusLog').innerText = 'Mengirim sinyal Hardware Reset (RST) ke target...';
  client.publish(prefix + '/cmd', 'RST_UNO', { qos: 0 });
}

function kirimSerialUno() {
  if (!client || !client.connected) return alert('Hubungkan ke broker MQTT terlebih dahulu!');
  const input = document.getElementById('serialTxInput');
  const ending = document.getElementById('lineEnding').value
    .replace('\\n', '\n')
    .replace('\\r', '\r');
  const msg = input.value + ending;
  if (!msg) return;

  const prefix = document.getElementById('topicPrefix').value.trim();
  client.publish(prefix + '/serial_tx', msg, { qos: 0 });
  input.value = '';
}

function connectBroker() {
  const prefix = document.getElementById('topicPrefix').value.trim();
  if (!prefix) return alert('Isi prefix topik terlebih dahulu!');
  if (client) client.end();
  clearInterval(webPingInterval);

  const badge = document.getElementById('mqttBadge');
  badge.innerText = 'Menghubungkan...';
  badge.className = 'badge warn';
  bootBaudSynced = false;

  client = mqtt.connect('wss://broker.emqx.io:8084/mqtt', {
    clientId: 'WebGH_' + Math.random().toString(16).substr(2, 6),
    clean: true,
    reconnectPeriod: 3000
  });

  client.on('connect', () => {
    badge.innerText = 'Terhubung';
    badge.className = 'badge';
    document.getElementById('statusLog').innerText = 'Terhubung ke broker! Menunggu sinyal ESP32...';
    client.subscribe(prefix + '/status');
    client.subscribe(prefix + '/stats');
    client.subscribe(prefix + '/uno_comm');
    client.subscribe(prefix + '/ack');
    client.subscribe(prefix + '/serial_rx');

    // Sinkronkan status sakelar Serial Monitor (default nonaktif agar hemat kuota)
    const isSerialOn = document.getElementById('chkEnableSerial').checked;
    client.publish(prefix + '/cmd', 'WEB_PING', { qos: 0 });
    client.publish(prefix + '/cmd', 'SERIAL_EN|' + (isSerialOn ? '1' : '0'), { qos: 0 });

    clearInterval(webPingInterval);
    webPingInterval = setInterval(() => {
      if (client && client.connected && !document.hidden) {
        client.publish(prefix + '/cmd', 'WEB_PING', { qos: 0 });
      }
    }, 5000);

    const baud = document.getElementById('baudSelect').value;
    client.publish(prefix + '/cmd', 'BAUD|' + baud, { qos: 0 });
  });

  client.on('message', (topic, message) => {
    const payload = message.toString();

    if (topic.endsWith('/serial_rx')) {
      if (document.getElementById('chkEnableSerial').checked) {
        appendSerial(payload);
      }
      setEspOnline();
    } else if (topic.endsWith('/ack')) {
      lastAck = payload;
      setEspOnline();
    } else if (topic.endsWith('/stats')) {
      try {
        const d = JSON.parse(payload);
        document.getElementById('c0').innerText = d.c0 + '%';
        document.getElementById('c1').innerText = d.c1 + '%';
        if (d.temp !== undefined) {
          document.getElementById('temp').innerText = d.temp + '°C';
        }
        document.getElementById('ram').innerText = Math.round(d.ram / 1024) + ' KB';
        if (d.rom !== undefined) {
          const freeRomKB = Math.round(d.rom / 1024);
          document.getElementById('rom').innerText = freeRomKB + ' KB';
          if (d.rom_used !== undefined) {
            const usedRomKB = Math.round(d.rom_used / 1024);
            document.getElementById('romSub').innerText = `Terpakai ${usedRomKB} KB`;
          }
        }
        if (d.f_baud !== undefined && !bootBaudSynced) {
          document.getElementById('flashBaudSelect').value = String(d.f_baud);
          bootBaudSynced = true;
        }
        setEspOnline();
      } catch (e) {}

    } else if (topic.endsWith('/uno_comm')) {
      try {
        const u = JSON.parse(payload);
        setUnoCommState(u.msg, u.ok ? 'ok' : 'off');
        setEspOnline();
      } catch (e) {}

    } else if (topic.endsWith('/status')) {
      document.getElementById('statusLog').innerText = payload;
      setEspOnline();

      const isSerialOn = document.getElementById('chkEnableSerial').checked;
      if (payload.startsWith('Sukses!')) {
        setUploadState('Upload Berhasil', 'ok');
        document.getElementById('serialStateBadge').innerText = isSerialOn ? 'Aktif' : 'Nonaktif';
        document.getElementById('serialStateBadge').className = isSerialOn ? 'badge' : 'badge off';
      } else if (payload.startsWith('Gagal') || payload.startsWith('Error')) {
        setUploadState('Upload Gagal', 'off');
        document.getElementById('serialStateBadge').innerText = isSerialOn ? 'Aktif' : 'Nonaktif';
        document.getElementById('serialStateBadge').className = isSerialOn ? 'badge' : 'badge off';
      } else if (payload.includes('Memulai flashing')) {
        setUploadState('Menulis ke Flash...', 'warn');
      }
    }
  });

  client.on('close', () => {
    badge.innerText = 'Terputus';
    badge.className = 'badge off';
    clearInterval(webPingInterval);
  });
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && client && client.connected) {
    const prefix = document.getElementById('topicPrefix').value.trim();
    const isSerialOn = document.getElementById('chkEnableSerial').checked;
    client.publish(prefix + '/cmd', 'WEB_PING', { qos: 0 });
    client.publish(prefix + '/cmd', 'SERIAL_EN|' + (isSerialOn ? '1' : '0'), { qos: 0 });
  }
});

window.addEventListener('beforeunload', () => {
  if (client && client.connected) {
    const prefix = document.getElementById('topicPrefix').value.trim();
    client.publish(prefix + '/cmd', 'WEB_OFF', { qos: 0 });
  }
});

window.addEventListener('resize', drawPlotter);

async function kirimDanTungguAck(topic, payload, expectedAck, maxRetry = 6) {
  for (let attempt = 1; attempt <= maxRetry; attempt++) {
    lastAck = "";
    client.publish(topic, payload, { qos: 0 });
    const start = Date.now();
    while (Date.now() - start < 2000) {
      if (lastAck === expectedAck) return true;
      await sleep(15);
    }
    await sleep(250);
  }
  return false;
}

function cekKomunikasiUno() {
  if (!client || !client.connected) return alert('Hubungkan ke broker MQTT terlebih dahulu!');
  const prefix = document.getElementById('topicPrefix').value.trim();
  setUnoCommState('Memeriksa...', 'warn');
  document.getElementById('statusLog').innerText = 'Meminta ESP32 mengecek sinkronisasi bootloader...';
  client.publish(prefix + '/cmd', 'PING_UNO', { qos: 0 });
}

function setControlsDisabled(state) {
  document.getElementById('btnUploadHex').disabled = state;
  document.getElementById('btnPingUno').disabled = state;
  document.getElementById('btnResetUno').disabled = state;
  document.getElementById('btnResetSerial').disabled = state;
  document.getElementById('flashBaudSelect').disabled = state;
}

async function uploadHexLangsung() {
  if (!client || !client.connected) return alert('Hubungkan ke broker MQTT terlebih dahulu!');
  const fileInput = document.getElementById('hexFileInput');
  if (!fileInput.files.length) return alert('Pilih file .hex terlebih dahulu!');

  const prefix = document.getElementById('topicPrefix').value.trim();
  const topicStream = prefix + '/hex_stream';
  const progWrap = document.getElementById('progWrap');
  const progBar = document.getElementById('progBar');
  const progText = document.getElementById('progText');

  const file = fileInput.files[0];
  const text = await file.text();
  const lines = text.split(/\r?\n/).filter(l => l.trim().startsWith(':'));

  if (lines.length === 0) return alert('File .hex tidak valid atau kosong!');

  setControlsDisabled(true);
  progWrap.style.display = 'block';
  progBar.style.width = '0%';
  setUploadState('Sinkronisasi Transfer...', 'warn');
  document.getElementById('serialStateBadge').innerText = 'Dijeda (Upload)';
  document.getElementById('serialStateBadge').className = 'badge warn';
  document.getElementById('statusLog').innerText = `Memulai transfer cepat ${file.name} (${lines.length} baris)...`;

  const startOk = await kirimDanTungguAck(topicStream, 'START', 'ACK|START');
  const isSerialOn = document.getElementById('chkEnableSerial').checked;
  if (!startOk) {
    setUploadState('Gagal Terhubung', 'off');
    document.getElementById('serialStateBadge').innerText = isSerialOn ? 'Aktif' : 'Nonaktif';
    document.getElementById('serialStateBadge').className = isSerialOn ? 'badge' : 'badge off';
    document.getElementById('statusLog').innerText = 'Gagal: ESP32 tidak merespons sinyal START.';
    setControlsDisabled(false);
    return;
  }

  const chunkSize = 15;
  let seq = 0;
  const tStart = Date.now();

  for (let i = 0; i < lines.length; i += chunkSize) {
    const chunk = seq + '|' + lines.slice(i, i + chunkSize).join('\n') + '\n';
    const ackOk = await kirimDanTungguAck(topicStream, chunk, 'ACK|' + seq);

    if (!ackOk) {
      setUploadState('Transfer Terputus', 'off');
      document.getElementById('serialStateBadge').innerText = isSerialOn ? 'Aktif' : 'Nonaktif';
      document.getElementById('serialStateBadge').className = isSerialOn ? 'badge' : 'badge off';
      document.getElementById('statusLog').innerText = `Gagal: Blok #${seq} tidak mendapat konfirmasi.`;
      setControlsDisabled(false);
      return;
    }

    seq++;
    const sentLines = Math.min(lines.length, i + chunkSize);
    const persen = Math.round((sentLines / lines.length) * 100);
    const elapsedSec = ((Date.now() - tStart) / 1000).toFixed(1);
    progBar.style.width = persen + '%';
    progText.innerText = `Terverifikasi: ${sentLines} / ${lines.length} baris (${persen}%) — ${elapsedSec}s`;
    setUploadState(`Transfer (${persen}%)`, 'warn');

    await sleep(50);
  }

  setUploadState('Flashing ke Target...', 'warn');
  await sleep(100);
  client.publish(topicStream, 'END|' + seq, { qos: 0 });

  setControlsDisabled(false);
}

window.onload = () => {
  drawPlotter();
  connectBroker();
};
