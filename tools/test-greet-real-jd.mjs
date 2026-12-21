// 用真实 BOSS 岗位 JD 验证：采集到的 JD → 新技能卡（JD分析×简历匹配）→ 开场白
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { connect, sleep } from '../lib/cdp.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DATA = process.env.AAB_DATA_DIR || path.join(process.env.APPDATA, 'jiandi', '简递数据');
const Agt = await import(pathToFileURL(path.join(ROOT, 'lib', 'agent.mjs')).href);
Agt.initAgent({ dataDir: DATA, log: m => console.log('[AI]', m) });

const r = await connect({ tries: 1 });
if (!r.ok) { console.log('连不上浏览器'); process.exit(1); }
const cdp = r.cdp;
await cdp.newPage('about:blank');
await cdp.goto('https://www.zhipin.com/web/geek/jobs?query=' + encodeURIComponent('前端开发') + '&city=101280100&jobType=1902', 2500);
await sleep(2500);
const link = await cdp.eval(`(()=>{const a=[...document.querySelectorAll('a[href*="/job_detail/"]')].find(x=>/job_detail\\/[^/?#]{6,}/.test(x.getAttribute('href')||''));return a?a.href:'';})()`);
console.log('取到岗位链接:', link ? link.slice(0, 80) : '(空)');
if (!link) process.exit(1);

await cdp.goto(link, 2500);
let jd = '';
for (let k = 0; k < 10; k++) {
  await sleep(500);
  jd = String((await cdp.eval(`(()=>{const e=document.querySelector('.job-sec-text');return e?(e.innerText||'').trim():'';})()`)) || '');
  if (jd.length > 80) break;
}
const title = String((await cdp.eval(`(()=>{const e=document.querySelector('.job-banner .name h1,.job-name');return e?(e.innerText||'').split('\\n')[0].trim():'';})()`)) || '');
console.log('岗位:', title, '｜JD', jd.length, '字');
console.log('JD 摘要:', jd.replace(/\s+/g, ' ').slice(0, 90));
cdp.close();

const g = await Agt.greetForJob({ title, co: '', sal: '', city: '广州', jd });
console.log('\n===== 生成结果 =====');
console.log(g.ok ? g.text : '失败：' + g.msg);
