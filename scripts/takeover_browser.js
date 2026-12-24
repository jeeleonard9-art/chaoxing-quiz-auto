// 接管已登录的浏览器：关闭 → 建链接 → 以 CDP 端口重启 → 校验就绪
// 用法: node scripts/takeover_browser.js [--browser edge|chrome|auto] [--port 9222] [--keep-open] [--exe <路径>] [--dry-run]
//
// 原理：Chromium 136+ 禁止在"默认用户数据目录"上启用 --remote-debugging-port。
// 这里在系统临时目录建一个指向真实 profile 的符号链接（Windows 用 junction），
// 把它作为 --user-data-dir —— 路径字符串与默认值不同即可通过校验，
// 而文件读写仍落在真实 profile 上，Cookie / 登录态完整保留。
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execSync } = require('child_process');
const { parseArgs, flagString, parsePort, wantsHelp } = require('./answers_util');

const HELP = `用法: node scripts/takeover_browser.js [--browser edge|chrome|auto] [--port 9222] [--keep-open] [--exe <路径>] [--dry-run]

关闭浏览器，用指向真实 profile 的符号链接重启，并打开 CDP 端口。登录态保留。

选项:
  --browser edge|chrome|auto  指定浏览器，默认 auto（先 Edge 后 Chrome）
  --port <端口>               CDP 端口，默认 9222
  --exe <路径>                直接指定浏览器可执行文件
  --keep-open                 不关闭当前浏览器（仅当它已经开着调试端口时有用）
  --dry-run                   只探测浏览器与配置目录，不关闭也不接管
  --help                      显示本说明

示例:
  node scripts/takeover_browser.js --dry-run
  node scripts/takeover_browser.js --browser chrome --port 9222
  node scripts/takeover_browser.js --exe "/usr/bin/google-chrome" --browser chrome
`;

let args;
let PORT;
let WANT;
try {
  args = parseArgs();
  if (wantsHelp(args)) {
    console.log(HELP);
    process.exit(0);
  }
  PORT = parsePort(args.port === undefined ? undefined : flagString(args, 'port'), 9222);
  WANT = String(args.browser === undefined ? 'auto' : flagString(args, 'browser', 'auto')).toLowerCase();
} catch (e) {
  console.error('ERR', e.message || e);
  process.exit(1);
}

function home(p) { return path.join(os.homedir(), p); }

// process.platform 的值（win32/darwin/linux）与配置表键（win/darwin/linux）不一致，
// 必须显式映射，否则在 Windows 上永远取不到浏览器路径。
function platformKey() {
  if (process.platform === 'win32') return 'win';
  if (process.platform === 'darwin') return 'darwin';
  return 'linux';
}
const PK = platformKey();

const BROWSERS = {
  edge: {
    win: [
      path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'Edge', 'Application', 'msedge.exe')
    ],
    darwin: ['/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'],
    linux: ['/usr/bin/microsoft-edge', '/usr/bin/microsoft-edge-stable', '/opt/microsoft/msedge/msedge'],
    profile: {
      win: path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'Edge', 'User Data'),
      darwin: home('Library/Application Support/Microsoft Edge'),
      linux: home('.config/microsoft-edge')
    },
    proc: { win: 'msedge.exe', darwin: 'Microsoft Edge', linux: 'microsoft-edge' }
  },
  chrome: {
    win: [
      path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe')
    ],
    darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'],
    linux: [
      '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/opt/google/chrome/chrome',
      '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium'
    ],
    profile: {
      win: path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'User Data'),
      darwin: home('Library/Application Support/Google/Chrome'),
      linux: home('.config/google-chrome')
    },
    proc: { win: 'chrome.exe', darwin: 'Google Chrome', linux: 'google-chrome' }
  }
};

function inferBrowserKey(exePath) {
  const s = String(exePath).toLowerCase();
  if (s.includes('edge') || s.includes('msedge')) return 'edge';
  return 'chrome';
}

function pickBrowser() {
  if (args.exe !== undefined) {
    const exe = path.resolve(flagString(args, 'exe'));
    if (!fs.existsSync(exe)) throw new Error(`--exe 路径不存在: ${exe}`);
    const key = WANT === 'auto' ? inferBrowserKey(exe) : WANT;
    const def = BROWSERS[key];
    if (!def) throw new Error(`未知 --browser: ${key}（应为 edge / chrome / auto）`);
    return { key, exe, def };
  }
  if (WANT !== 'auto' && !BROWSERS[WANT]) {
    throw new Error(`未知 --browser: ${WANT}（应为 edge / chrome / auto）`);
  }
  const order = WANT === 'auto' ? ['edge', 'chrome'] : [WANT];
  for (const key of order) {
    const b = BROWSERS[key];
    if (!b) continue;
    for (const exe of b[PK] || []) {
      if (exe && fs.existsSync(exe)) return { key, exe, def: b };
    }
  }
  throw new Error(
    `未找到可用的 Edge/Chrome（platform=${process.platform} → ${PK}）。\n` +
    '可用 --browser 指定，或用 --exe 直接给可执行文件路径。'
  );
}

function linuxProcNames(key, exe) {
  const names = new Set([BROWSERS[key].proc.linux, path.basename(exe)]);
  const base = path.basename(exe).toLowerCase();
  if (base.includes('chromium')) {
    names.add('chromium');
    names.add('chromium-browser');
  }
  if (base.includes('chrome')) names.add('google-chrome');
  if (base.includes('edge')) names.add('microsoft-edge');
  return [...names];
}

function closeBrowser(def, key, exe) {
  try {
    if (PK === 'win') {
      // 不依赖 PATH：用 System32 下的完整路径调用 taskkill
      const taskkill = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
      const bin = fs.existsSync(taskkill) ? taskkill : 'taskkill';
      execSync(`"${bin}" /IM ${def.proc[PK]} /F`, { stdio: 'ignore' });
    } else if (PK === 'linux') {
      for (const proc of linuxProcNames(key, exe)) {
        try { execSync(`pkill -f "${proc}"`, { stdio: 'ignore' }); } catch (e) { /* 该进程名未在运行 */ }
      }
    } else {
      execSync(`pkill -f "${def.proc[PK]}"`, { stdio: 'ignore' });
    }
    console.log(`[1/4] 已关闭 ${def.proc[PK]}`);
  } catch (e) {
    console.log(`[1/4] ${def.proc[PK]} 未在运行（或无法结束，继续）`);
  }
}

function removeExistingLink(linkPath) {
  let st;
  try { st = fs.lstatSync(linkPath); } catch (e) { return; }
  if (st.isSymbolicLink()) {
    try { fs.unlinkSync(linkPath); }
    catch (e) { fs.rmdirSync(linkPath); }
    return;
  }
  throw new Error(
    `临时路径已存在且不是符号链接: ${linkPath}\n` +
    '为避免误删真实目录，请手动移走该路径后再试。'
  );
}

function ensureLink(target, linkPath) {
  if (!fs.existsSync(target)) throw new Error(`用户数据目录不存在: ${target}`);
  removeExistingLink(linkPath);
  const type = PK === 'win' ? 'junction' : 'dir';
  fs.symlinkSync(target, linkPath, type);
  console.log(`[2/4] 已建链接: ${linkPath} -> ${target}`);
}

async function probeCdp(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/version`);
    if (res.ok) return await res.json();
  } catch (e) { /* 未就绪 */ }
  return null;
}

async function waitCdp(port, tries = 25) {
  for (let i = 0; i < tries; i++) {
    await new Promise(r => setTimeout(r, 800));
    const ver = await probeCdp(port);
    if (ver) return ver;
  }
  return null;
}

(async () => {
  const { key, exe, def } = pickBrowser();
  let profileDir = def.profile[PK];
  if (PK === 'linux' && key === 'chrome' && !fs.existsSync(profileDir)) {
    const chromiumProfile = home('.config/chromium');
    if (/chromium/i.test(exe) && fs.existsSync(chromiumProfile)) profileDir = chromiumProfile;
  }
  const linkPath = path.join(os.tmpdir(), `wb-${key}-ud`);

  console.log(`浏览器: ${key} (${exe})`);
  console.log(`平台键: ${process.platform} → ${PK}`);
  console.log(`配置目录: ${profileDir}`);
  console.log(`CDP 端口: ${PORT}`);

  if (args['dry-run']) {
    console.log('\n[dry-run] 只探测不接管。确认无误后去掉 --dry-run 重新执行。');
    return;
  }

  if (args['keep-open']) {
    const already = await probeCdp(PORT);
    if (already) {
      console.log(`[keep-open] CDP 已就绪: ${already.Browser}`);
      console.log(`接入: await chromium.connectOverCDP('http://127.0.0.1:${PORT}')`);
      return;
    }
  }

  if (!args['keep-open']) closeBrowser(def, key, exe);
  ensureLink(profileDir, linkPath);

  const argv = [
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${linkPath}`,
    '--profile-directory=Default',
    '--restore-last-session',
    '--no-first-run',
    '--no-default-browser-check'
  ];
  const child = spawn(exe, argv, { detached: true, stdio: 'ignore' });
  child.unref();
  console.log(`[3/4] 已以 --remote-debugging-port=${PORT} 启动`);

  const ver = await waitCdp(PORT);
  if (!ver) throw new Error(`CDP 端口 ${PORT} 未就绪`);
  console.log(`[4/4] CDP 就绪: ${ver.Browser}`);
  console.log('');
  console.log(`接入: await chromium.connectOverCDP('http://127.0.0.1:${PORT}')`);
  console.log(`标签页: curl http://127.0.0.1:${PORT}/json/list`);
  console.log('');
  console.log('提示: 完成后可关闭这个标签页；浏览器恢复普通启动方式即可，无需删除链接。');
  console.log(`后续脚本若不用默认端口，请加上 --port ${PORT}`);
})().catch(e => { console.error('ERR', e.message || e); process.exit(1); });
