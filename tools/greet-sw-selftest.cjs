// 首页「AI 开场白」开关的离屏自测：不连浏览器、不发消息、只验证界面联动
const { app, BrowserWindow } = require('electron');
const path = require('node:path');

app.disableHardwareAcceleration();

const fail = [];
const check = (cond, name, extra) => {
  if (!cond) fail.push(name + (extra ? ' → ' + JSON.stringify(extra) : ''));
};

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false,
    width: 1180,
    height: 820,
    webPreferences: {
      preload: path.join(__dirname, 'greet-sw-preload.js'),
      contextIsolation: false,
      sandbox: false,
      nodeIntegration: false,
    },
  });

  await win.loadFile(path.join(__dirname, '..', 'app', 'renderer', 'index.html'));

  const r = await win.webContents.executeJavaScript(`(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    await wait(400);
    const sw = document.getElementById('greetSw');
    const st = document.getElementById('greetState');
    const note = document.getElementById('greetNote');
    const go = document.getElementById('greetGoCfg');
    const chipOn = () => document.querySelector('#aiGreetMode button[data-greet="1"]').classList.contains('on');
    const out = {};
    out.exists = !!sw;
    out.off = !sw.classList.contains('on');
    out.aria0 = sw.getAttribute('aria-checked');
    out.state0 = st.textContent;
    out.note0 = note.textContent;
    out.chip0 = chipOn();
    out.goHide0 = go.classList.contains('hide');

    sw.click();
    await wait(250);
    out.on = sw.classList.contains('on');
    out.aria1 = sw.getAttribute('aria-checked');
    out.state1 = st.textContent;
    out.note1 = note.textContent;
    out.chip1 = chipOn();
    out.goHide1 = go.classList.contains('hide');

    // 设置页里的按钮也要能反向关掉首页开关
    document.querySelector('#aiGreetMode button[data-greet="0"]').click();
    await wait(250);
    out.offAgain = !sw.classList.contains('on');
    out.state2 = st.textContent;

    // 再打开后点「先去填 API Key」应跳到 设置子页
    sw.click();
    await wait(250);
    go.click();
    await wait(350);
    out.onRun = !document.getElementById('paneAi').classList.contains('hide')
      && !document.getElementById('aiRun').classList.contains('hide');
    out.focusKey = document.activeElement && document.activeElement.id === 'aiKey';
    return out;
  })()`);

  check(r.exists, '首页找不到 #greetSw');
  check(r.off, '默认应为未开启', r);
  check(r.aria0 === 'false', '默认 aria-checked 应为 false', r);
  check(r.state0 === '未开启', '默认状态文案不对', r.state0);
  check(r.note0 === '不开启就走平台默认流程。', '默认说明文案不对', r.note0);
  check(r.chip0 === false, '设置页按钮初始不应是「AI 按 JD 写」', r);
  check(r.goHide0 === true, '未开启时不应显示填 Key 链接', r);

  check(r.on === true, '点击后应开启', r);
  check(r.aria1 === 'true', '开启后 aria-checked 应为 true', r);
  check(r.state1 === '缺 Key', '没填 Key 时状态应提示缺 Key', r.state1);
  check(r.chip1 === true, '设置页按钮应同步为开启', r);
  check(r.goHide1 === false, '缺 Key 时应露出跳转链接', r);

  check(r.offAgain === true, '设置页点「用平台默认招呼」应关掉首页开关', r);
  check(r.state2 === '未开启', '关闭后状态文案不对', r.state2);
  check(r.onRun === true, '点跳转后应停在「值守与设置」子页', r);
  check(r.focusKey === true, '跳转后应聚焦 API Key 输入框', r);

  console.log(JSON.stringify(r, null, 2));
  if (fail.length) {
    console.error('\n✘ 自测未通过：');
    fail.forEach(f => console.error('  - ' + f));
  } else {
    console.log('\n✔ 首页开场白开关自测通过');
  }
  app.exit(fail.length ? 1 : 0);
}).catch(e => {
  console.error('自测异常：', e && e.message);
  app.exit(2);
});
