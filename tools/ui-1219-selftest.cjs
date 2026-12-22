// 离屏自检：默认明亮主题 / 知识库卡片收起 / 日志占半屏 / 吸底按钮
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.dirname(__dirname);
app.disableHardwareAcceleration();
const wait = ms => new Promise(r => setTimeout(r, ms));

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false, width: 1180, height: 1400,
    webPreferences: {
      preload: path.join(ROOT, 'tools', 'city-queue-preload.js'),
      contextIsolation: false, sandbox: false, nodeIntegration: false,
    },
  });
  win.webContents.setZoomFactor(1);
  await win.loadFile(path.join(ROOT, 'app', 'renderer', 'index.html'));
  await wait(1200);

  const r = await win.webContents.executeJavaScript(`(async()=>{
    const cards = [...document.querySelectorAll('#aiKb .aicard')];
    const logEl = document.querySelector('.logwrap') || document.querySelector('#logBox') || document.querySelector('#log');
    const act = document.querySelector('#aiKb .aiact');
    return {
      theme: document.documentElement.dataset.theme,
      bg: getComputedStyle(document.body).backgroundColor,
      cardCount: cards.length,
      collapsed: cards.filter(c=>c.classList.contains('collapsed')).length,
      cardTitles: cards.slice(0,6).map(c=>((c.querySelector('h4,h3,.at')||{}).textContent||'').trim()),
      logH: logEl ? Math.round(logEl.getBoundingClientRect().height) : -1,
      winH: innerHeight,
      actPos: act ? getComputedStyle(act).position : '(none)',
      floatTip: !!document.querySelector('.kw-tip-long'),
    };
  })()`);

  console.log('主题          ' + r.theme + '  bg=' + r.bg);
  console.log('知识库卡片    ' + r.cardCount + ' 张，收起 ' + r.collapsed + ' 张');
  console.log('卡片标题      ' + JSON.stringify(r.cardTitles));
  console.log('日志高度      ' + r.logH + ' / 窗口 ' + r.winH + ' = ' + (r.logH / r.winH * 100).toFixed(1) + '%');
  console.log('保存按钮定位  ' + r.actPos);

  const img = await win.webContents.capturePage();
  const out = path.join(ROOT, '_ui-1219.png');
  fs.writeFileSync(out, img.toPNG());
  console.log('截图          ' + out);
  app.quit();
});
