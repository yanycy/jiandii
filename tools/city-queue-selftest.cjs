// 多城市队列离屏自测：点城市=加入/移出，点开始投递时 cities 要完整传下去
const { app, BrowserWindow } = require('electron');
const path = require('node:path');

const ROOT = path.dirname(__dirname);
app.disableHardwareAcceleration();

const wait = ms => new Promise(r => setTimeout(r, ms));

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false, width: 1180, height: 900,
    webPreferences: {
      preload: path.join(ROOT, 'tools', 'city-queue-preload.js'),
      contextIsolation: false, sandbox: false, nodeIntegration: false,
    },
  });
  await win.loadFile(path.join(ROOT, 'app', 'renderer', 'index.html'));
  await wait(800);

  const shot = async expr => {
    const r = await win.webContents.executeJavaScript(`(async()=>{${expr}})()`);
    return r;
  };

  const results = [];
  const ck = (name, got, want) => {
    const pass = JSON.stringify(got) === JSON.stringify(want);
    results.push({ name, pass, got, want });
  };

  // 1) 初始状态
  let r = await shot(`
    return { q: S.cityQueue.slice(), label: $('cityCur').textContent };
  `);
  ck('初始只有配置里的广州', r.q, ['广州']);

  // 2) 点南宁 → 加入队列
  r = await shot(`
    const b = [...document.querySelectorAll('.cchips button[data-c]')].find(x=>x.dataset.c==='南宁');
    if (!b) return { err: '找不到南宁按钮' };
    b.click();
    await new Promise(r=>setTimeout(r,80));
    return { q: S.cityQueue.slice(), label: $('cityCur').textContent, note: $('cityNote').textContent,
             on: [...document.querySelectorAll('.cchips button[data-c]')].filter(x=>x.classList.contains('on')).map(x=>x.dataset.c) };
  `);
  ck('点南宁后队列变成两城', r.q, ['广州', '南宁']);
  ck('标题显示「广州 等 2 城」', r.label, '广州 等 2 城');
  ck('两个城市都高亮', r.on.sort(), ['南宁', '广州'].sort());

  // 3) 再点南宁 → 移出
  r = await shot(`
    const b = [...document.querySelectorAll('.cchips button[data-c]')].find(x=>x.dataset.c==='南宁');
    b.click();
    await new Promise(r=>setTimeout(r,80));
    return { q: S.cityQueue.slice(), label: $('cityCur').textContent };
  `);
  ck('再点一次移出队列', r.q, ['广州']);

  // 4) 只剩一个时点击自己不会清空
  r = await shot(`
    const b = [...document.querySelectorAll('.cchips button[data-c]')].find(x=>x.dataset.c==='广州');
    b.click();
    await new Promise(r=>setTimeout(r,80));
    return { q: S.cityQueue.slice(), note: $('cityNote').textContent };
  `);
  ck('至少保留一个城市', r.q, ['广州']);

  // 5) 搜索里加深圳（第 3 个城市）
  r = await shot(`
    $('cityInput').value = '深圳';
    renderCityList('深圳');
    const b = [...document.querySelectorAll('.cchips button[data-c]')].find(x=>x.dataset.c==='深圳');
    const found = !!b;
    if (b) b.click();
    await new Promise(r=>setTimeout(r,80));
    return { found, q: S.cityQueue.slice(), label: $('cityCur').textContent };
  `);
  ck('搜索框能加第三个城市', r.q, ['广州', '深圳']);

  // 6) 点开始投递 → payload.cities 完整
  await shot(`
    S.cityQueue = ['广州','南宁','深圳'];
    S.city = '广州';
    $('cityCur').textContent = cityLabel();
    $('kwInput').value = 'FDE 部署工程师';
    if (!$('maxInput')) return {};
    $('maxInput').value = '6';
    start();
    return {};
  `);
  await wait(200);
  const st = await win.webContents.executeJavaScript('window.__calls.start');
  ck('投递 payload 带 3 个城市', st && st.cities, ['广州', '南宁', '深圳']);
  ck('payload.city 仍为主城市（BOSS 单城市参数）', st && st.city, '广州');

  // 7) 配置落盘里也有 cities
  const cfgs = await win.webContents.executeJavaScript('window.__calls.cfg');
  const lastCfg = cfgs && cfgs.length ? cfgs[cfgs.length - 1] : null;
  ck('保存的配置带 cities', lastCfg && lastCfg.cities, ['广州', '南宁', '深圳']);

  const bad = results.filter(x => !x.pass);
  console.log('\n===== 多城市队列自测 =====');
  results.forEach(x => console.log(`${x.pass ? '✔' : '✘'} ${x.name}${x.pass ? '' : ' | got=' + JSON.stringify(x.got) + ' want=' + JSON.stringify(x.want)}`));
  console.log(`\n${results.length - bad.length}/${results.length} 通过`);
  app.exit(bad.length ? 1 : 0);
});
