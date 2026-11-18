#!/usr/bin/env node
// yaver-agent: Chrome extension'ın localhost projelerini env dosyalarıyla başlatıp durdurmasını sağlar.
// Bağımlılık yok. Sadece 127.0.0.1'i dinler ve her istekte token ister.

import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn, execFile, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const VERSION = '0.3.0';
const PORT = Number(process.env.YAVER_PORT || 7777);
const HOME_DIR = path.join(os.homedir(), '.yaver');
const TOKEN_FILE = path.join(HOME_DIR, 'token');
const MAX_LINES = 3000;
const BACKUP_SUFFIX = '.yaver-backup';

// ---------- token ----------

function loadToken() {
  fs.mkdirSync(HOME_DIR, { recursive: true, mode: 0o700 });
  if (fs.existsSync(TOKEN_FILE)) {
    const t = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
    if (t) return t;
  }
  const t = crypto.randomBytes(24).toString('hex');
  fs.writeFileSync(TOKEN_FILE, t + '\n', { mode: 0o600 });
  return t;
}

const TOKEN = loadToken();

if (process.argv.includes('--print-token')) {
  console.log(TOKEN);
  process.exit(0);
}

// ---------- macOS açılışında otomatik başlatma (launchd) ----------
// node agent/yaver-agent.mjs --install | --uninstall | --status | --print-plist

const SERVICE_LABEL = 'com.yaver.agent';
const PLIST_PATH = path.join(os.homedir(), 'Library', 'LaunchAgents', `${SERVICE_LABEL}.plist`);
const SERVICE_LOG = path.join(HOME_DIR, 'agent.log');

function xmlEscape(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function plistXml() {
  // launchd programlara çok kısıtlı bir PATH verir; yarn/npm/node bulunabilsin diye kurulum anındaki PATH kaydedilir.
  const env = { PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin', HOME: os.homedir() };
  if (process.env.YAVER_PORT) env.YAVER_PORT = process.env.YAVER_PORT;
  const envXml = Object.entries(env).map(([k, v]) => `<key>${xmlEscape(k)}</key><string>${xmlEscape(v)}</string>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${SERVICE_LABEL}</string>
  <key>ProgramArguments</key><array><string>${xmlEscape(process.execPath)}</string><string>${xmlEscape(fileURLToPath(import.meta.url))}</string></array>
  <key>EnvironmentVariables</key><dict>${envXml}</dict>
  <key>WorkingDirectory</key><string>${xmlEscape(os.homedir())}</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>${xmlEscape(SERVICE_LOG)}</string>
  <key>StandardErrorPath</key><string>${xmlEscape(SERVICE_LOG)}</string>
</dict>
</plist>
`;
}

function launchctl(args, { quiet = false } = {}) {
  try {
    return execFileSync('launchctl', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    if (!quiet) throw e;
    return null;
  }
}

async function serviceCli(cmd) {
  if (cmd === '--print-plist') return console.log(plistXml());
  if (process.platform !== 'darwin') {
    console.error('Otomatik başlatma şimdilik sadece macOS’ta destekleniyor.');
    process.exit(1);
  }
  const domain = `gui/${process.getuid()}`;
  if (cmd === '--install') {
    fs.mkdirSync(path.dirname(PLIST_PATH), { recursive: true });
    launchctl(['bootout', `${domain}/${SERVICE_LABEL}`], { quiet: true }); // eski kurulum varsa
    fs.writeFileSync(PLIST_PATH, plistXml());
    launchctl(['bootstrap', domain, PLIST_PATH]);
    console.log(`\n  ✓ yaver-agent macOS açılışında kendiliğinden başlayacak.`);
    console.log(`    tanım: ${PLIST_PATH}`);
    console.log(`    log:   ${SERVICE_LOG}`);
    if (await isPortOpen(PORT)) {
      console.log(`\n  ! ${PORT} portunda şu an başka bir agent çalışıyor (muhtemelen terminalde açtığın).`);
      console.log(`    Onu Ctrl+C ile kapattığında servis birkaç saniye içinde devralır.`);
      console.log(`    Not: kapattığın agent'ın başlattığı uygulamalar da durur; yaver'den yeniden başlatırsın.`);
    }
    console.log(`\n  Kaldırmak için: node ${path.relative(process.cwd(), fileURLToPath(import.meta.url)) || 'yaver-agent.mjs'} --uninstall\n`);
    return;
  }
  if (cmd === '--uninstall') {
    const was = launchctl(['bootout', `${domain}/${SERVICE_LABEL}`], { quiet: true }) !== null;
    if (fs.existsSync(PLIST_PATH)) fs.unlinkSync(PLIST_PATH);
    console.log(was || !fs.existsSync(PLIST_PATH) ? '  ✓ Otomatik başlatma kaldırıldı; servis durduruldu.' : '  Kurulu bir servis yoktu.');
    return;
  }
  if (cmd === '--status') {
    const info = launchctl(['print', `${domain}/${SERVICE_LABEL}`], { quiet: true });
    const pid = info?.match(/\bpid = (\d+)/)?.[1];
    console.log(`  kurulu:    ${fs.existsSync(PLIST_PATH) ? 'evet' : 'hayır'}`);
    console.log(`  çalışıyor: ${pid ? `evet (pid ${pid})` : info ? 'yüklü ama şu an çalışmıyor' : 'hayır'}`);
    console.log(`  port ${PORT}: ${(await isPortOpen(PORT)) ? 'dinleniyor' : 'boş'}`);
    console.log(`  log:       ${SERVICE_LOG}`);
  }
}

const SERVICE_CMD = ['--install', '--uninstall', '--status', '--print-plist'].find((c) => process.argv.includes(c));
if (SERVICE_CMD) {
  await serviceCli(SERVICE_CMD);
  process.exit(0);
}

function tokenOk(given) {
  if (typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ---------- yardımcılar ----------

class HttpError extends Error {
  constructor(status, message, code, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const expandHome = (p) => (p && p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p);
const stripAnsi = (s) => s.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\x1b\][^\x07]*\x07/g, '');

export function parseDotenv(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^(?:export\s+)?([\w.-]+)\s*=\s*(.*)$/);
    if (!m) continue;
    let v = m[2];
    if (v.startsWith('"')) {
      const end = v.match(/^"((?:[^"\\]|\\.)*)"/);
      v = end ? end[1].replace(/\\n/g, '\n').replace(/\\(["\\])/g, '$1') : v.slice(1);
    } else if (v.startsWith("'")) {
      const end = v.match(/^'([^']*)'/);
      v = end ? end[1] : v.slice(1);
    } else {
      v = v.replace(/\s+#.*$/, '').trim();
    }
    out[m[1]] = v;
  }
  return out;
}

function portOf(url) {
  try {
    const u = new URL(url);
    return Number(u.port || (u.protocol === 'https:' ? 443 : 80));
  } catch {
    return null;
  }
}

function tryConnect(host, port) {
  return new Promise((resolve) => {
    const sock = net.connect({ host, port });
    const done = (ok) => {
      sock.destroy();
      resolve(ok);
    };
    sock.setTimeout(600, () => done(false));
    sock.once('connect', () => done(true));
    sock.once('error', () => done(false));
  });
}

async function isPortOpen(port) {
  return (await tryConnect('127.0.0.1', port)) || (await tryConnect('::1', port));
}

function portPids(port) {
  return new Promise((resolve) => {
    execFile('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], (err, stdout) => {
      if (err) return resolve([]);
      resolve([...new Set(stdout.split(/\s+/).filter(Boolean).map(Number))]);
    });
  });
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function killPids(pids) {
  for (const pid of pids) {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {}
  }
  const end = Date.now() + 5000;
  while (Date.now() < end && pids.some(isAlive)) await sleep(150);
  for (const pid of pids.filter(isAlive)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {}
  }
}

async function waitPortClosed(port, timeout) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (!(await isPortOpen(port))) return true;
    await sleep(200);
  }
  return false;
}

// ---------- süreç yönetimi ----------

/** @type {Map<string, any>} */
const procs = new Map();

function pushLine(rec, stream, text) {
  rec.seq += 1;
  rec.lines.push({ seq: rec.seq, stream, text });
  if (rec.lines.length > MAX_LINES) rec.lines.splice(0, rec.lines.length - MAX_LINES);
}

function attachStream(rec, stream, name) {
  let buf = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    buf += chunk;
    const parts = buf.split(/\r?\n/);
    buf = parts.pop();
    for (const p of parts) pushLine(rec, name, stripAnsi(p));
  });
  stream.on('end', () => {
    if (buf) pushLine(rec, name, stripAnsi(buf));
  });
}

function copyEnvFile(src, target) {
  const backup = target + BACKUP_SUFFIX;
  if (fs.existsSync(target) && !fs.existsSync(backup)) fs.copyFileSync(target, backup);
  const hadOriginal = fs.existsSync(backup);
  fs.copyFileSync(src, target);
  return () => {
    try {
      if (hadOriginal && fs.existsSync(backup)) fs.renameSync(backup, target);
      else if (!hadOriginal && fs.existsSync(target)) fs.unlinkSync(target);
    } catch (e) {
      console.error(`[yaver] env geri yüklenemedi: ${target}: ${e.message}`);
    }
  };
}

const publicRec = (r) => ({
  id: r.id,
  pid: r.pid,
  status: r.status,
  meta: r.meta,
  command: r.command,
  cwd: r.cwd,
  envFile: r.envFile,
  envMode: r.envMode,
  url: r.url,
  port: r.port,
  startedAt: r.startedAt,
  exitCode: r.exitCode,
});

async function startProcess(spec) {
  const { id, command, envFile, envMode = 'inject', envTarget = '.env.local', url, meta = {}, force } = spec || {};
  if (!id || !command || !spec.cwd) throw new HttpError(400, 'id, cwd ve command zorunlu.', 'BAD_REQUEST');

  const cwd = path.resolve(expandHome(spec.cwd));
  if (!fs.existsSync(cwd)) throw new HttpError(400, `Klasör bulunamadı: ${cwd}`, 'CWD_NOT_FOUND');

  const existing = procs.get(id);
  if (existing && (existing.status === 'running' || existing.status === 'starting')) {
    await stopProcess(existing);
  }

  const port = url ? portOf(url) : null;
  // Aynı portu kullanan başka bir yaver kaydı çalışıyorsa (aynı uygulamanın başka ortamı) önce onu durdur.
  if (port) {
    for (const other of procs.values()) {
      if (other.port === port && (other.status === 'running' || other.status === 'starting')) await stopProcess(other);
    }
  }
  if (port && (await isPortOpen(port))) {
    const pids = await portPids(port);
    if (!force) {
      throw new HttpError(409, `Port ${port} başka bir süreç tarafından kullanılıyor (pid: ${pids.join(', ') || '?'}). Muhtemelen yaver dışında başlatılmış.`, 'PORT_BUSY', { port, pids });
    }
    await killPids(pids);
    if (!(await waitPortClosed(port, 6000))) throw new HttpError(409, `Port ${port} serbest bırakılamadı.`, 'PORT_BUSY', { port, pids });
  }

  const env = { ...process.env, FORCE_COLOR: '0', BROWSER: 'none' };
  let envFilePath = null;
  let restore = null;
  let injected = 0;
  if (envFile && envMode !== 'none') {
    envFilePath = path.resolve(cwd, expandHome(envFile));
    if (!fs.existsSync(envFilePath)) throw new HttpError(400, `Env dosyası bulunamadı: ${envFilePath}`, 'ENV_NOT_FOUND');
    if (envMode === 'inject') {
      const vars = parseDotenv(fs.readFileSync(envFilePath, 'utf8'));
      Object.assign(env, vars);
      injected = Object.keys(vars).length;
    } else if (envMode === 'copy') {
      restore = copyEnvFile(envFilePath, path.resolve(cwd, envTarget));
    }
  }
  // yaver'de tanımlanan env satırları (dosyadakilerin üzerine yazar)
  const inline = spec.env && typeof spec.env === 'object' ? spec.env : {};
  const inlineKeys = Object.keys(inline).filter((k) => /^[A-Za-z_][\w.]*$/.test(k));
  for (const k of inlineKeys) env[k] = String(inline[k] ?? '');

  const child = spawn(command, { cwd, env, shell: true, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const rec = {
    id,
    pid: child.pid,
    command,
    cwd,
    envFile: envFilePath,
    envMode,
    meta,
    url,
    port,
    status: 'starting',
    startedAt: Date.now(),
    exitCode: null,
    lines: [],
    seq: 0,
    child,
    restore,
    stopping: false,
  };
  procs.set(id, rec);

  pushLine(rec, 'yaver', `$ ${command}`);
  pushLine(rec, 'yaver', `cwd: ${cwd}`);
  if (envFilePath) {
    pushLine(rec, 'yaver', envMode === 'inject' ? `env: ${envFilePath} (${injected} değişken enjekte edildi)` : `env: ${envFilePath} → ${envTarget} kopyalandı`);
  }
  if (inlineKeys.length) pushLine(rec, 'yaver', `env (yaver): ${inlineKeys.join(', ')}`);
  const turbo = await turboNotice(cwd, command, inlineKeys);
  if (turbo) pushLine(rec, 'yaver', turbo);
  attachStream(rec, child.stdout, 'stdout');
  attachStream(rec, child.stderr, 'stderr');

  child.on('error', (e) => {
    pushLine(rec, 'yaver', `başlatılamadı: ${e.message}`);
    rec.status = 'failed';
  });
  child.on('exit', (code, signal) => {
    rec.exitCode = code;
    rec.status = rec.stopping || code === 0 ? 'exited' : 'failed';
    pushLine(rec, 'yaver', `süreç bitti (kod ${code ?? '-'}${signal ? `, ${signal}` : ''})`);
    if (rec.restore) {
      rec.restore();
      rec.restore = null;
      pushLine(rec, 'yaver', 'orijinal env dosyası geri yüklendi');
    }
  });

  // hazır olma kontrolü
  (async () => {
    if (!port) {
      rec.status = 'running';
      return;
    }
    const end = Date.now() + 5 * 60 * 1000;
    while (rec.status === 'starting' && Date.now() < end) {
      if (await isPortOpen(port)) {
        if (rec.status === 'starting') {
          rec.status = 'running';
          pushLine(rec, 'yaver', `hazır → ${url}`);
        }
        return;
      }
      await sleep(700);
    }
  })();

  console.log(`[yaver] başlatıldı ${id} (pid ${child.pid}) ${meta.tenant || ''} ${meta.env || ''}`);
  return publicRec(rec);
}

async function stopProcess(rec) {
  if (rec.status !== 'running' && rec.status !== 'starting') return;
  rec.stopping = true;
  pushLine(rec, 'yaver', 'durduruluyor…');
  const exited = new Promise((r) => rec.child.once('exit', r));
  try {
    process.kill(-rec.pid, 'SIGTERM');
  } catch {}
  const timeout = sleep(6000).then(() => 'timeout');
  if ((await Promise.race([exited, timeout])) === 'timeout') {
    try {
      process.kill(-rec.pid, 'SIGKILL');
    } catch {}
    await Promise.race([exited, sleep(2000)]);
  }
  if (rec.port) await waitPortClosed(rec.port, 4000);
  console.log(`[yaver] durduruldu ${rec.id}`);
}

// ---------- klasör inceleme (ayarlar formu için) ----------

const ENV_DIRS = ['', 'env', 'envs', 'environments', 'config', '.env'];
const isEnvName = (n) => /^\.env(\..+)?$/.test(n) || /\.env$/.test(n);

function inspectFolder(rawCwd) {
  if (!rawCwd) throw new HttpError(400, 'Klasör yolu boş.', 'BAD_REQUEST');
  const cwd = path.resolve(expandHome(rawCwd));
  if (!fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) {
    return { cwd, exists: false, envFiles: [], scripts: {}, packageManager: null };
  }
  const envFiles = [];
  for (const dir of ENV_DIRS) {
    const full = path.join(cwd, dir);
    let names = [];
    try {
      if (!fs.statSync(full).isDirectory()) continue;
      names = fs.readdirSync(full);
    } catch {
      continue;
    }
    for (const n of names) {
      if (!isEnvName(n) || n.endsWith(BACKUP_SUFFIX)) continue;
      try {
        if (fs.statSync(path.join(full, n)).isFile()) envFiles.push(dir ? `${dir}/${n}` : n);
      } catch {}
    }
  }
  let scripts = {};
  let name = null;
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8'));
    scripts = pkg.scripts || {};
    name = pkg.name || null;
  } catch {}
  const has = (f) => fs.existsSync(path.join(cwd, f));
  const packageManager = has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : has('bun.lockb') ? 'bun' : 'npm';
  return { cwd, exists: true, name, envFiles: envFiles.sort(), scripts, packageManager };
}

/** macOS'un kendi klasör seçme penceresini açar (extension'lar tam yolu öğrenemez). */
function pickFolder(startDir) {
  if (process.platform !== 'darwin') {
    throw new HttpError(501, 'Klasör seçici şimdilik sadece macOS’ta çalışıyor. Yolu elle yaz.', 'UNSUPPORTED');
  }
  const args = ['-e', 'activate'];
  let choose = 'choose folder with prompt "yaver: proje klasörünü seç"';
  const dir = startDir ? path.resolve(expandHome(startDir)) : null;
  if (dir && fs.existsSync(dir)) choose += ` default location (POSIX file ${JSON.stringify(dir)})`;
  args.push('-e', `POSIX path of (${choose})`);
  return new Promise((resolve) => {
    execFile('osascript', args, { timeout: 5 * 60 * 1000 }, (err, stdout) => {
      if (err) return resolve({ cancelled: true });
      const p = stdout.trim().replace(/\/$/, '');
      const home = os.homedir();
      resolve({ path: p.startsWith(home + '/') ? '~' + p.slice(home.length) : p });
    });
  });
}

/** Bir .env dosyasını sıralı anahtar/değer listesi olarak okur. */
function readEnvFile(rawCwd, file) {
  if (!file) throw new HttpError(400, 'Dosya adı boş.', 'BAD_REQUEST');
  const full = path.resolve(path.resolve(expandHome(rawCwd || '~')), expandHome(file));
  if (!fs.existsSync(full)) throw new HttpError(404, `Dosya bulunamadı: ${full}`, 'ENV_NOT_FOUND');
  const vars = parseDotenv(fs.readFileSync(full, 'utf8'));
  return Object.entries(vars).map(([key, value]) => ({ key, value }));
}

/**
 * Komut Turborepo üzerinden çalışıyorsa ve NEXT_PUBLIC_ dışı env verildiyse uyarı satırı döner:
 * turbo 2.x strict env mode bu değişkenleri uygulamaya geçirmez.
 */
async function turboNotice(cwd, command, keys) {
  try {
    const hidden = keys.filter((k) => !k.startsWith('NEXT_PUBLIC_'));
    if (!hidden.length) return null;
    const { analyzeTurbo } = await import(new URL('../extension/lib/turbo.js', import.meta.url).href);
    let scripts = {};
    try {
      scripts = JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8')).scripts || {};
    } catch {}
    const pm = fs.existsSync(path.join(cwd, 'yarn.lock')) ? 'yarn' : fs.existsSync(path.join(cwd, 'pnpm-lock.yaml')) ? 'pnpm' : 'npm';
    const t = analyzeTurbo(command, scripts, pm);
    if (!t) return null;
    const list = hidden.length > 4 ? `${hidden.slice(0, 4).join(', ')} +${hidden.length - 4}` : hidden.join(', ');
    return `⚠ uyarı: komut Turborepo üzerinden çalışıyor; turbo.json'da tanımlı olmayan env'ler (${list}) uygulamaya geçmez, projedeki .env devreye girer. Çözüm: ${t.bypass ? `komutu "${t.bypass}" yap ya da ` : ''}"${t.loose}" kullan (yaver Ayarlar → kayıt → Çalıştırma'da tek tık).`;
  } catch {
    return null;
  }
}

// ---------- HTTP ----------

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 1e6) {
        reject(new HttpError(413, 'İstek çok büyük'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HttpError(400, 'Geçersiz JSON'));
      }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  // Web sayfalarından gelen istekleri reddet; sadece extension (ve Origin'siz yerel araçlar).
  const origin = req.headers.origin;
  if (origin && !origin.startsWith('chrome-extension://')) return send(res, 403, { error: 'Bu origin’e izin yok' });

  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/health') return send(res, 200, { ok: true, name: 'yaver-agent', version: VERSION });
  if (!tokenOk(req.headers['x-yaver-token'])) {
    return send(res, 401, { error: 'Agent token’ı geçersiz. Ayarlar → agent.token alanını kontrol et.', code: 'BAD_TOKEN' });
  }

  try {
    if (req.method === 'GET' && url.pathname === '/status') {
      return send(res, 200, { ok: true, version: VERSION, processes: [...procs.values()].map(publicRec) });
    }
    if (req.method === 'POST' && url.pathname === '/start') {
      const body = await readBody(req);
      return send(res, 200, { ok: true, process: await startProcess(body) });
    }
    if (req.method === 'POST' && url.pathname === '/stop') {
      const { id } = await readBody(req);
      const rec = procs.get(id);
      if (!rec) throw new HttpError(404, 'Bu proje yaver ile başlatılmamış.', 'NOT_FOUND');
      await stopProcess(rec);
      return send(res, 200, { ok: true, process: publicRec(rec) });
    }
    if (req.method === 'GET' && url.pathname === '/free-port') {
      // Verilen porttan başlayarak boş (dinlenmeyen ve yaver'in başka bir süreci için ayrılmamış) ilk portu bulur.
      const from = Number(url.searchParams.get('from')) || 3001;
      const reserved = new Set([...procs.values()].filter((r) => r.status === 'running' || r.status === 'starting').map((r) => r.port));
      for (let p = from; p < from + 50; p++) {
        if (!reserved.has(p) && !(await isPortOpen(p))) return send(res, 200, { ok: true, port: p });
      }
      throw new HttpError(409, `${from}–${from + 49} arasında boş port bulunamadı.`, 'NO_FREE_PORT');
    }
    if (req.method === 'POST' && url.pathname === '/pick-folder') {
      const { start: startDir } = await readBody(req);
      return send(res, 200, { ok: true, ...(await pickFolder(startDir)) });
    }
    if (req.method === 'POST' && url.pathname === '/read-env') {
      const { cwd, file } = await readBody(req);
      return send(res, 200, { ok: true, entries: readEnvFile(cwd, file) });
    }
    if (req.method === 'POST' && url.pathname === '/inspect') {
      const { cwd } = await readBody(req);
      return send(res, 200, { ok: true, ...inspectFolder(cwd) });
    }
    if (req.method === 'GET' && url.pathname === '/logs') {
      const rec = procs.get(url.searchParams.get('id'));
      if (!rec) return send(res, 200, { ok: true, lines: [], next: 0, status: null });
      let since = Number(url.searchParams.get('since') || 0);
      const reset = since > rec.seq;
      if (reset) since = 0;
      const lines = rec.lines.filter((l) => l.seq > since);
      return send(res, 200, { ok: true, lines, next: rec.seq, status: rec.status, reset });
    }
    send(res, 404, { error: 'Bulunamadı' });
  } catch (e) {
    send(res, e.status || 500, { error: e.message, code: e.code, details: e.details });
  }
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.error(`[yaver] ${PORT} portu kullanımda. Agent zaten çalışıyor olabilir; otomatik başlatma kuruluysa: node agent/yaver-agent.mjs --status (YAVER_PORT ile portu değiştirebilirsin).`);
    process.exit(1);
  }
  throw e;
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`\n  yaver-agent ${VERSION} → http://127.0.0.1:${PORT}`);
  console.log(`  token: ${TOKEN}`);
  console.log(`  (extension Ayarlar → "agent": { "token": "..." } alanına yapıştır)\n`);
});

async function shutdown() {
  console.log('\n[yaver] kapanıyor, süreçler durduruluyor…');
  await Promise.all([...procs.values()].map((r) => stopProcess(r).catch(() => {})));
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
