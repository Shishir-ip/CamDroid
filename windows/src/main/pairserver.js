// Reverse pairing server: while the PC shows a pairing QR, this tiny HTTP
// listener waits for the phone to scan it and POST its connection details.
// One-time secret in the QR prevents strangers on the LAN from pairing.
const http = require('http');
const os = require('os');
const crypto = require('crypto');
const logger = require('./logger');

let server = null;
let secret = null;
let onPaired = () => {};
let expiry = null;

/**
 * All private LAN IPv4 addresses of this PC, best first (Wi-Fi, Ethernet,
 * hotspot). The QR carries every one of them so the phone can pair whichever
 * network it is on — including the laptop's own hotspot (192.168.137.x).
 */
function lanIps() {
  const candidates = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    if (/veth|wsl|vmware|hyper-v|loopback|bluetooth|tailscale|zerotier/i.test(name)) continue;
    for (const a of addrs || []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      const p = a.address.split('.').map(Number);
      const priv = p[0] === 10 || (p[0] === 192 && p[1] === 168) || (p[0] === 172 && p[1] >= 16 && p[1] <= 31);
      if (!priv) continue;
      const score = /wi-?fi|wlan|wireless/i.test(name) ? 0
        : /ethernet|eth|en\d/i.test(name) ? 1
        : /local area connection|wi-?fi direct|hotspot/i.test(name) ? 2 : 3;
      candidates.push({ score, address: a.address });
    }
  }
  candidates.sort((a, b) => a.score - b.score);
  return [...new Set(candidates.map((c) => c.address))];
}

function stop() {
  if (expiry) { clearTimeout(expiry); expiry = null; }
  if (server) { try { server.close(); } catch {} server = null; }
  secret = null;
}

/**
 * Start listening. Returns { ok, ip, port, qrText } — qrText is what the PC
 * renders as a QR and the phone scans. Auto-stops after 5 min or one pairing.
 */
function start(notify) {
  stop();
  onPaired = notify || (() => {});
  const ips = lanIps();
  if (!ips.length) return { ok: false, error: 'No local network found — connect the PC to Wi-Fi or Ethernet, or turn on its hotspot.' };
  const ip = ips[0];
  secret = crypto.randomBytes(12).toString('hex');
  return new Promise((resolve) => {
    const tryPort = (port) => {
      const s = http.createServer((req, res) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
        if (req.method !== 'POST' || req.url !== '/camdroid-pair') {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end('{"ok":false}');
          return;
        }
        let body = '';
        req.on('data', (c) => { body += c; if (body.length > 65536) req.destroy(); });
        req.on('end', () => {
          try {
            const j = JSON.parse(body);
            if (!secret || j.secret !== secret || !j.ip || !j.port || !j.token) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              res.end('{"ok":false,"error":"bad secret"}');
              return;
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end('{"ok":true}');
            logger.log('info', `pair: phone ${j.name || ''} at ${j.ip}:${j.port} paired via QR`);
            const payload = { host: j.ip, port: parseInt(j.port, 10) || 8765, token: String(j.token), name: j.name || 'CamDroid phone' };
            stop();
            onPaired(payload);
          } catch {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end('{"ok":false}');
          }
        });
      });
      s.once('error', (e) => {
        if (e.code === 'EADDRINUSE' && port < 8775) { tryPort(port + 1); return; }
        resolve({ ok: false, error: 'Could not open a pairing port: ' + e.message });
      });
      s.listen(port, '0.0.0.0', () => {
        server = s;
        expiry = setTimeout(stop, 5 * 60 * 1000);
        resolve({
          ok: true, ip, port,
          // ips= lists every PC address (phone tries each); ip= kept for
          // older phone apps that only understand a single address.
          qrText: `camdroid://pc?ip=${ip}&ips=${ips.join(',')}&port=${port}&secret=${secret}`
        });
      });
    };
    tryPort(8766);
  });
}

module.exports = { start, stop, lanIps };
