// Connection diagnostics: explains WHY a phone can't be reached, with fix hints.
const os = require('os');
const logger = require('./logger');

function lanInterfaces() {
  const out = [];
  const ifaces = os.networkInterfaces();
  for (const [name, addrs] of Object.entries(ifaces)) {
    for (const a of addrs || []) {
      if (a.family === 'IPv4' && !a.internal) {
        out.push({ name, address: a.address, netmask: a.netmask, cidr: a.cidr });
      }
    }
  }
  return out;
}

function subnetOf(ip, mask) {
  const p = ip.split('.').map(Number);
  const m = mask.split('.').map(Number);
  return p.map((v, i) => v & (m[i] || 0)).join('.');
}

function sameSubnet(ipA, ipB, mask) {
  try { return subnetOf(ipA, mask) === subnetOf(ipB, mask); } catch { return false; }
}

async function probe(host, port, timeoutMs = 3000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  const t0 = Date.now();
  try {
    const resp = await fetch(`http://${host}:${port}/info`, { signal: ctrl.signal, cache: 'no-store' });
    const rtt = Date.now() - t0;
    if (!resp.ok) return { reachable: false, status: resp.status, rtt };
    const info = await resp.json();
    return { reachable: true, info, rtt };
  } catch (e) {
    return { reachable: false, error: e.name === 'AbortError' ? 'timeout' : e.message };
  } finally {
    clearTimeout(t);
  }
}

/**
 * Diagnose a connection target. Returns { ok, rtt, checks: [{id,label,status,detail,hint}] }.
 * status: pass | warn | fail | info
 */
async function diagnose(host, port) {
  const checks = [];
  const ifaces = lanInterfaces();
  const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '::1';

  checks.push({
    id: 'interfaces',
    label: 'PC network',
    status: ifaces.length ? 'info' : 'warn',
    detail: ifaces.length
      ? ifaces.map((i) => `${i.name}: ${i.address}`).join(' · ')
      : 'No active network adapter found',
    hint: ifaces.length ? null : 'Connect the PC to Wi-Fi or Ethernet.'
  });

  const p = await probe(host, port);
  if (p.reachable && p.info && p.info.app === 'CamDroid') {
    checks.push({ id: 'reach', label: 'Phone reachable', status: 'pass', detail: `Responded in ${p.rtt} ms`, hint: null });
    checks.push({
      id: 'version', label: 'Phone app version', status: 'info',
      detail: `${p.info.version || '?'} (protocol ${p.info.protocol || 1})`,
      hint: (p.info.protocol || 1) < 2 ? 'Update the phone app for pairing and H.264.' : null
    });
    if (p.info.pairingRequired) {
      checks.push({
        id: 'pairing', label: 'Pairing', status: 'warn',
        detail: 'This phone requires pairing for Wi-Fi access',
        hint: 'Link → Pair via QR, then scan it with the phone app — or enter the phone’s 6-digit code.'
      });
    }
    if (!isLoopback && ifaces.length) {
      const match = ifaces.some((i) => sameSubnet(host, i.address, i.netmask));
      checks.push({
        id: 'subnet', label: 'Same network', status: match ? 'pass' : 'warn',
        detail: match ? 'Phone and PC are on the same subnet' : `Phone ${host} is outside the PC subnets`,
        hint: match ? null : 'Put both devices on the same Wi-Fi network (guest networks often isolate devices).'
      });
    }
    if (p.rtt > 400) {
      checks.push({ id: 'latency', label: 'Link quality', status: 'warn', detail: `High round-trip (${p.rtt} ms)`, hint: 'Move closer to the router or use USB. Auto latency mode will step down quality.' });
    }
    return { ok: true, rtt: p.rtt, info: p.info, checks };
  }

  if (p.reachable && p.status === 401) {
    checks.push({ id: 'reach', label: 'Phone reachable', status: 'pass', detail: 'Server responded (auth required)', hint: null });
    checks.push({ id: 'pairing', label: 'Pairing', status: 'fail', detail: 'Access denied — not paired', hint: 'Link → Pair via QR and scan it with the phone app, or enter its pairing code.' });
    return { ok: false, checks };
  }

  checks.push({
    id: 'reach', label: 'Phone reachable', status: 'fail',
    detail: p.error === 'timeout' ? `No response from ${host}:${port} (timeout)` : `Could not connect: ${p.error || 'unknown'}`,
    hint: null
  });

  // Explain the likely cause.
  if (isLoopback) {
    checks.push({
      id: 'usb', label: 'USB link', status: 'fail',
      detail: 'The adb forward is up but the phone app is not answering',
      hint: 'Open CamDroid on the phone and make sure streaming is started. Re-plug the USB cable if needed.'
    });
  } else {
    const inSubnet = ifaces.some((i) => sameSubnet(host, i.address, i.netmask));
    if (!inSubnet && ifaces.length) {
      checks.push({
        id: 'subnet', label: 'Different network', status: 'fail',
        detail: `Phone ${host} is not on any PC subnet (${ifaces.map((i) => i.address).join(', ')})`,
        hint: 'Both devices must be on the same Wi-Fi network. Check the phone Wi-Fi is on and connected to the same router.'
      });
    } else {
      checks.push({
        id: 'phone', label: 'Phone app / Wi-Fi', status: 'fail',
        detail: 'Same subnet, but nothing answered',
        hint: 'On the phone: is Wi-Fi on, is CamDroid open and streaming? Some routers block device-to-device traffic (AP isolation) — try USB or a phone hotspot.'
      });
      checks.push({
        id: 'firewall', label: 'Firewall', status: 'warn',
        detail: 'Windows Firewall can block local discovery/streaming',
        hint: 'Allow CamDroid (and Electron during development) through Windows Firewall on private networks.'
      });
    }
  }
  logger.log('warn', `diagnose ${host}:${port} failed: ${JSON.stringify(checks.map((c) => c.id + ':' + c.status))}`);
  return { ok: false, checks };
}

module.exports = { diagnose, lanInterfaces };