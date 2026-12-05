// Update checker: queries GitHub releases, downloads the installer, offers install.
const { app, dialog, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const os = require('os');
const logger = require('./logger');

const REPO = 'Shishir-ip/CamDroid';
const API = `https://api.github.com/repos/${REPO}/releases/latest`;

let cached = null;
let downloading = false;

function cmpSemver(a, b) {
  const pa = String(a).replace(/^v/, '').split('.').map((n) => parseInt(n) || 0);
  const pb = String(b).replace(/^v/, '').split('.').map((n) => parseInt(n) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

/** Returns { available, version, notes, url, size, current } — never throws. */
async function check(force = false) {
  if (cached && !force) return cached;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 12000);
    const resp = await fetch(API, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'CamDroid-Updater', Accept: 'application/vnd.github+json' }
    });
    clearTimeout(t);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const rel = await resp.json();
    const version = String(rel.tag_name || '').replace(/^v/, '');
    const asset = (rel.assets || []).find((a) => a.name === 'CamDroid-Setup.exe')
      || (rel.assets || []).find((a) => /\.exe$/i.test(a.name));
    cached = {
      available: !!version && cmpSemver(version, app.getVersion()) > 0,
      version,
      current: app.getVersion(),
      notes: String(rel.body || '').slice(0, 4000),
      url: asset ? asset.browser_download_url : null,
      size: asset ? asset.size : 0,
      page: rel.html_url || `https://github.com/${REPO}/releases/latest`,
      checkedAt: Date.now()
    };
    logger.log('info', `update check: latest=${version} current=${app.getVersion()} available=${cached.available}`);
    return cached;
  } catch (e) {
    logger.log('warn', `update check failed: ${e.message}`);
    return cached || { available: false, version: null, current: app.getVersion(), error: e.message };
  }
}

/**
 * Download the installer with progress events, then ask to install.
 * onProgress({received,total}) — returns {ok, path} or {ok:false,error}.
 */
async function downloadAndInstall(win, onProgress) {
  if (downloading) return { ok: false, error: 'Already downloading' };
  const info = await check(true);
  if (!info.available || !info.url) return { ok: false, error: 'No update available' };
  downloading = true;
  const dest = path.join(os.tmpdir(), `CamDroid-Setup-${info.version}.exe`);
  try {
    const resp = await fetch(info.url, { headers: { 'User-Agent': 'CamDroid-Updater' } });
    if (!resp.ok || !resp.body) throw new Error(`HTTP ${resp.status}`);
    const total = parseInt(resp.headers.get('content-length') || String(info.size || 0), 10);
    const reader = resp.body.getReader();
    const chunks = [];
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(value));
      received += value.length;
      onProgress?.({ received, total });
    }
    fs.writeFileSync(dest, Buffer.concat(chunks));
    logger.log('info', `update downloaded: ${dest} (${received} bytes)`);
    const res = await dialog.showMessageBox(win, {
      type: 'question',
      buttons: ['Install now', 'Later'],
      defaultId: 0,
      cancelId: 1,
      title: 'CamDroid update ready',
      message: `CamDroid ${info.version} has been downloaded.`,
      detail: 'Install now? CamDroid will close and the installer will run. Your settings are kept.'
    });
    if (res.response === 0) {
      // Launch the installer detached, then quit so files are not locked.
      const { spawn } = require('child_process');
      const child = spawn(dest, [], { detached: true, stdio: 'ignore' });
      child.unref();
      setTimeout(() => app.quit(), 400);
      return { ok: true, installing: true, path: dest };
    }
    return { ok: true, installing: false, path: dest };
  } catch (e) {
    logger.log('error', `update download failed: ${e.message}`);
    return { ok: false, error: e.message };
  } finally {
    downloading = false;
  }
}

function openReleasePage() {
  const url = (cached && cached.page) || `https://github.com/${REPO}/releases/latest`;
  return shell.openExternal(url);
}

module.exports = { check, downloadAndInstall, openReleasePage, cmpSemver };