// Persistent ring-buffer log + crash reports, exportable from the UI.
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const MAX_LINES = 1000;
const lines = [];
let logPath = null;
let crashPath = null;

function init() {
  const dir = app.getPath('userData');
  logPath = path.join(dir, 'camdroid.log');
  crashPath = path.join(dir, 'crash.log');
  try {
    if (fs.existsSync(logPath)) {
      const old = fs.readFileSync(logPath, 'utf8').split('\n').filter(Boolean);
      lines.push(...old.slice(-MAX_LINES));
    }
  } catch {}
  log('info', `CamDroid ${app.getVersion()} starting (electron ${process.versions.electron}, chrome ${process.versions.chrome})`);
}

function stamp() {
  return new Date().toISOString();
}

function log(level, msg) {
  const line = `${stamp()} [${level}] ${msg}`;
  lines.push(line);
  if (lines.length > MAX_LINES) lines.splice(0, lines.length - MAX_LINES);
  try { fs.appendFileSync(logPath, line + '\n'); } catch {}
  if (level === 'error') console.error(msg);
}

function crash(kind, message, stack) {
  const entry = `${stamp()} [${kind}] ${message}\n${stack || ''}\n---\n`;
  try { fs.appendFileSync(crashPath, entry); } catch {}
  log('error', `${kind}: ${message}`);
}

function dump() {
  return lines.join('\n');
}

function crashDump() {
  try { return fs.readFileSync(crashPath, 'utf8'); } catch { return ''; }
}

function systemInfo() {
  return {
    app: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    platform: process.platform,
    arch: process.arch,
    osRelease: require('os').release(),
    cpus: require('os').cpus().length,
    totalMemGB: +(require('os').totalmem() / 1e9).toFixed(1),
    uptimeMin: Math.round(process.uptime() / 60)
  };
}

/** Bundle everything into one exportable text file. */
function exportBundle(extra) {
  const parts = [
    '=== CamDroid diagnostics ===',
    JSON.stringify(systemInfo(), null, 2),
    '',
    '=== Settings ===',
    JSON.stringify(extra?.settings || {}, null, 2),
    '',
    '=== Crash log ===',
    crashDump() || '(none)',
    '',
    '=== Application log ===',
    dump()
  ];
  return parts.join('\n');
}

module.exports = { init, log, crash, dump, crashDump, exportBundle, systemInfo };