// 干净环境截图：临时 userData（不继承缩放/主题等本地状态），1x 缩放，整页
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const ROOT = path.dirname(__dirname);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'jd-shot-'));
app.setPath('userData', TMP);
app.disableHardwareAcceleration();
const wait = ms => new Promise(r => setTimeout(r, ms));

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false, width: 1180, height: 1400, webPreferences: {
      preload: path.join(ROOT, 'tools', 'city-queue-preload.js'),
      contextIsolation: false, sandbox: false, nodeIntegration: false,
      zoomFactor: 1,
    },
  });
  await win.loadFile(path.join(ROOT, 'app', 'renderer', 'index.html'));
  await wait(1200);

  const info = await win.webContents.executeJavaScript(`(()=>{
    const sw = document.getElementById('greetSw');
    const tr = sw.querySelector('.swtrack');
    const cs = getComputedStyle(tr);
    return { h: innerHeight, zoom: window.devicePixelRatio, on: sw.classList.contains('on'),
             trackBg: cs.backgroundColor, trackBorder: cs.borderColor,
             swRect: sw.getBoundingClientRect().y };
  })()`);
  console.log(JSON.stringify(info));

  const img = await win.webContents.capturePage();
  const out = path.join(ROOT, '_ui-full-1220.png');
  fs.writeFileSync(out, img.toPNG());
  console.log('截图 ' + out);
  app.quit();
});
