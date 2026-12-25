// 自测：值守页按钮（开启值守 / 立即扫描 / 抓取页面结构）能正常绑定并触发 IPC
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const ROOT = path.dirname(__dirname);
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'jd-aibind-')));
app.disableHardwareAcceleration();
const wait = ms => new Promise(r => setTimeout(r, ms));

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false, width: 1080, height: 800,
    webPreferences: { preload: path.join(ROOT, 'tools', 'ai-bind-preload.js'), contextIsolation: false, sandbox: false, nodeIntegration: false, zoomFactor: 1 },
  });
  const errors = [];
  win.webContents.on('console-message', (e, level, msg) => { if (level >= 2) errors.push(msg); });
  await win.loadFile(path.join(ROOT, 'app', 'renderer', 'index.html'));
  await wait(1200);

  const js = expr => win.webContents.executeJavaScript(expr).catch(e => { console.log('JS-ERR:', e.message); return null; });
  let pass = 0, fail = 0;
  const ck = (name, ok, extra) => { if (ok) { pass++; console.log('  ✔ ' + name); } else { fail++; console.log('  ✘ ' + name + (extra ? ' → ' + JSON.stringify(extra).slice(0, 200) : '')); } };

  // 切到智能体 → 值守与设置
  await js(`(async () => {
    document.querySelector('.tabs button[data-tab="ai"]').click();
    document.querySelector('.aisub button[data-ai="run"]').click();
    await new Promise(r => setTimeout(r, 300));
  })()`);

  const h = await js(`typeof $('aiStart').onclick === 'function'`);
  ck('开启值守按钮已绑定 onclick', h === true, h);

  const r = await js(`(async () => {
    $('aiStart').click();
    await new Promise(r => setTimeout(r, 250));
    return { calls: window.__aiCalls.start, toast: $('toast').textContent, label: $('aiStart').textContent };
  })()`);
  ck('点击开启值守触发 agentStart 并有提示', r && r.calls === 1 && /值守已开启/.test(r.toast), r);

  const r2 = await js(`(async () => {
    $('aiScan').click();
    await new Promise(r => setTimeout(r, 250));
    return { calls: window.__aiCalls.scan, toast: $('toast').textContent };
  })()`);
  ck('点击立即扫描触发 agentScan', r2 && r2.calls === 1, r2);

  const r3 = await js(`(async () => {
    $('aiDiag').click();
    await new Promise(r => setTimeout(r, 250));
    return { calls: window.__aiCalls.diag };
  })()`);
  ck('点击抓取页面结构触发 agentDiag', r3 && r3.calls === 1, r3);

  ck('加载与点击过程无控制台报错', errors.length === 0, errors.slice(0, 3));

  console.log(`\n结果：通过 ${pass}，失败 ${fail}`);
  app.exit(fail ? 1 : 0);
});
