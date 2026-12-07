#!/usr/bin/env node
/**
 * 가상 사무실 바로 열기: 개발 서버를 켜고, 준비되면 브라우저에 /office 를 연다.
 * 사용법: npm run office   (Windows 에서는 "가상사무실 열기.bat" 더블클릭)
 * 서버가 이미 켜져 있으면 새로 켜지 않고 브라우저만 연다.
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');

const PORT = Number(process.env.PORT || 3000);
const URL = `http://localhost:${PORT}/office`;
const root = path.resolve(__dirname, '..');

function isUp() {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port: PORT, path: '/api/health', timeout: 1500 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

function openBrowser(url, ownsServer) {
  const [cmd, args] =
    process.platform === 'win32'
      ? ['cmd', ['/c', 'start', '', url]]
      : process.platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]];
  try {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
    child.on('error', () => {}); // 브라우저 실행기가 없어도 서버는 계속 켜 둔다
    child.unref();
  } catch {
    // 브라우저를 못 열어도 주소는 아래에 출력된다.
  }
  console.log(
    ownsServer
      ? `\n  가상 사무실: ${url}\n  (이 창을 닫으면 사무실도 닫힙니다)\n`
      : `\n  가상 사무실: ${url}\n  (이미 켜져 있는 서버로 열었습니다)\n`
  );
}

(async () => {
  if (await isUp()) {
    openBrowser(URL, false);
    return;
  }

  console.log('가상 사무실 서버를 켜는 중입니다…');
  const server = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'dev'], {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: process.env,
  });
  server.on('exit', (code) => process.exit(code ?? 0));
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.kill(sig));

  const started = Date.now();
  while (Date.now() - started < 120_000) {
    await new Promise((r) => setTimeout(r, 1000));
    if (await isUp()) {
      openBrowser(URL, true);
      return;
    }
  }
  console.error(`\n서버가 2분 안에 켜지지 않았습니다. 위의 오류 메시지를 확인하세요. 주소: ${URL}`);
})();
