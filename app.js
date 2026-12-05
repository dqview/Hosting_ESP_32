let client = null;
let espTimeout = null;
let webPingInterval = null;
let lastAck = "";
let bootBaudSynced = false;
const sleep = ms => new Promise(r => setTimeout(r, ms));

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

function appendSerial(text) {
  const term = document.getElementById('serialTerminal');
  term.textContent += text;
  if (term.textContent.length > 25000) {
    term.textContent = term.textContent.slice(-20000);
  }
  if (document.getElementById('chkAutoScroll').checked) {
    term.scrollTop = term.scrollHeight;
  }
}

function clearSerialMonitor() {
  document.getElementById('serialTerminal').textContent = '';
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
    document.getElementById('statusLog').innerText = 'Terhubung ke broker! Mengaktifkan aliran data dari ESP32...';
    client.subscribe(prefix + '/status');
    client.subscribe(prefix + '/stats');
    client.subscribe(prefix + '/uno_comm');
    client.subscribe(prefix + '/ack');
    client.subscribe(prefix + '/serial_rx');

    // Beri tahu ESP32 bahwa web aktif dibuka, lalu kirim heartbeat tiap 5 detik
    client.publish(prefix + '/cmd', 'WEB_PING', { qos: 0 });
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
      appendSerial(payload);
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

      if (payload.startsWith('Sukses!')) {
        setUploadState('Upload Berhasil', 'ok');
        document.getElementById('serialStateBadge').innerText = 'Aktif';
        document.getElementById('serialStateBadge').className = 'badge';
      } else if (payload.startsWith('Gagal') || payload.startsWith('Error')) {
        setUploadState('Upload Gagal', 'off');
        document.getElementById('serialStateBadge').innerText = 'Aktif';
        document.getElementById('serialStateBadge').className = 'badge';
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

// Langsung aktifkan kembali aliran data saat pengguna kembali membuka tab browser
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && client && client.connected) {
    const prefix = document.getElementById('topicPrefix').value.trim();
    client.publish(prefix + '/cmd', 'WEB_PING', { qos: 0 });
  }
});

// Beri tahu ESP32 saat halaman web ditutup
window.addEventListener('beforeunload', () => {
  if (client && client.connected) {
    const prefix = document.getElementById('topicPrefix').value.trim();
    client.publish(prefix + '/cmd', 'WEB_OFF', { qos: 0 });
  }
});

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
  if (!startOk) {
    setUploadState('Gagal Terhubung', 'off');
    document.getElementById('serialStateBadge').innerText = 'Aktif';
    document.getElementById('serialStateBadge').className = 'badge';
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
      document.getElementById('serialStateBadge').innerText = 'Aktif';
      document.getElementById('serialStateBadge').className = 'badge';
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

window.onload = connectBroker;
