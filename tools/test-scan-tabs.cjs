// 离线回归：在模拟 BOSS 列表结构的页面上跑 SCAN_JS，验证四种页签/角标情况。
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const root = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'lib', 'agent.mjs'), 'utf8');
const grab = name => {
  const m = src.match(new RegExp('const ' + name + ' = `([\\s\\S]*?)`;'));
  if (!m) throw new Error('not found: ' + name);
  return m[1];
};
const helpers = new Function('return `' + grab('PAGE_HELPERS') + '`;')();
const scanJs = new Function('PAGE_HELPERS', 'return `' + grab('SCAN_JS') + '`;')(helpers);

const pagePath = path.join(__dirname, 'test-scan-page.html');

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 420, height: 620, show: false,
    webPreferences: { offscreen: true, contextIsolation: true },
  });
  await win.loadFile(pagePath);
  await new Promise(r => setTimeout(r, 400));

  const run = async (setup) => {
    const applied = await win.webContents.executeJavaScript(setup).catch(e => 'SETUP_ERR ' + e.message);
    console.log('     setup ->', JSON.stringify(applied), await win.webContents.executeJavaScript("[...document.querySelectorAll('.tab-item')].map(x=>x.dataset.t+':'+x.className).join(',')"));
    await new Promise(r => setTimeout(r, 250));
    const raw = await win.webContents.executeJavaScript(scanJs);
    return JSON.parse(raw);
  };

  const cases = [
    {
      name: 'A 停在「未读」页签（active class）',
      setup: `
        (()=>{ const t=[...document.querySelectorAll('.tab-item')];
          t.forEach(x=>x.classList.remove('active'));
          document.querySelector('[data-t="unread"]').classList.add('active');
          document.getElementById('b1').classList.add('hidden');
          document.getElementById('b2').classList.remove('hidden');
          return 1; })()`,
      want: { tabName: '未读', unreadTab: true, unread: { 伦女士: 1, 吕女士: 1 } },
    },
    {
      name: 'B 停在「新招呼」页签（active class）',
      setup: `
        (()=>{ const t=[...document.querySelectorAll('.tab-item')];
          t.forEach(x=>x.classList.remove('active'));
          document.querySelector('[data-t="new"]').classList.add('active');
          return 1; })()`,
      want: { tabName: '新招呼', unreadTab: true, unread: { 伦女士: 1, 吕女士: 1 } },
    },
    {
      name: 'C 停在「全部」（无 active）→ 只看角标',
      setup: `
        (()=>{ const t=[...document.querySelectorAll('.tab-item')];
          t.forEach(x=>x.classList.remove('active'));
          document.querySelector('[data-t="all"]').classList.add('active');
          document.getElementById('b1').classList.add('hidden');
          document.getElementById('b2').classList.remove('hidden');
          document.getElementById('b3').classList.add('hidden');
          return 1; })()`,
      want: { tabName: '未读', unreadTab: false, unread: { 伦女士: 0, 吕女士: 1, 夏先生: 0 } },
    },
    {
      name: 'D 「新招呼」页签 + 列表项里的角标全部隐藏（红点也没有）',
      setup: `
        (()=>{ const t=[...document.querySelectorAll('.tab-item')];
          t.forEach(x=>x.classList.remove('active'));
          document.querySelector('[data-t="new"]').classList.add('active');
          ['b1','b2','b3'].forEach(id=>document.getElementById(id).classList.add('hidden'));
          return 1; })()`,
      want: { tabName: '新招呼', unreadTab: true, unread: { 伦女士: 1, 吕女士: 1, 夏先生: 1 } },
    },
  ];

  let bad = 0;
  for (const c of cases) {
    const d = await run(c.setup);
    const got = { tabName: d.diag.tabName, unreadTab: d.diag.unreadTab };
    const unreadMap = {};
    for (const x of d.convs) unreadMap[x.name] = x.unread;
    let ok = got.tabName === c.want.tabName && got.unreadTab === c.want.unreadTab;
    for (const [n, v] of Object.entries(c.want.unread)) {
      if (unreadMap[n] !== v) ok = false;
    }
    if (!ok) bad++;
    console.log((ok ? 'PASS ' : 'FAIL ') + c.name);
    console.log('     got:', JSON.stringify(got), JSON.stringify(unreadMap));
    if (!ok) console.log('     want:', JSON.stringify(c.want));
  }
  console.log(bad ? `\n${bad} 个用例失败` : '\n全部通过');
  app.quit();
});
