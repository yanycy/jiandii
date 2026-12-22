// 猎聘精准投递自测：搜索页点开卡片 → 右侧面板聊一聊 → 聊天弹窗发自定义开场白 → 状态写回池
// 消耗 1 次真实投递（第二次用来验证「已投递 → 跳过」）
process.env.AAB_GUI = '1';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'jd-apply-lp-'));
process.env.AAB_DATA_DIR = TMP;

const Core = await import(pathToFileURL(path.join(ROOT, 'auto-apply.mjs')).href);
const Pool = await import(pathToFileURL(path.join(ROOT, 'lib', 'pool.mjs')).href);
Pool.initPool(TMP);

let pass = 0, fail = 0;
const ck = (name, ok, extra = '') => { if (ok) { pass++; console.log('  ✔ ' + name); } else { fail++; console.log('  ✘ ' + name + (extra ? ' → ' + JSON.stringify(extra).slice(0, 240) : '')); } };

const srcFile = path.join(os.tmpdir(), 'jd-lp-test4', 'pool.json');
if (!fs.existsSync(srcFile)) { console.log('找不到潜聘测试池：' + srcFile); process.exit(1); }
const src = JSON.parse(fs.readFileSync(srcFile, 'utf8')).jobs;
const pick = process.argv[2] || Object.values(src).filter(j => j.platform === 'lp' && j.jd && j.jd.length >= 60 && j.city === '广州')[0]?.id;
const raw = src[pick];
if (!raw) { console.log('源池里没有猎聘岗位 ' + pick); process.exit(1); }
const greeting = '您好，我是2027届计算机专业，独立做过Nuxt3官网加UniApp小程序双端，前后端联调自己打通，也做过自动化数据采集和Word报告输出，可即时到岗，方便的话想和您聊两句。';
const job = {
  id: raw.id, title: raw.title, co: raw.co, sal: raw.sal, city: raw.city,
  exp: raw.exp, edu: raw.edu, isIntern: raw.isIntern, kw: raw.kw,
  href: raw.href, platform: 'lp', jd: raw.jd,
};
Pool.ingestBatch([job], { city: job.city, keywords: [job.kw || '前端开发'], type: 'intern', label: '实习', mode: 'collect', platform: 'lp' });
Pool.saveGreeting(job.id, greeting, true);
ck('入池初始状态 new + 平台 lp', Pool.getJob(job.id).status === 'new' && Pool.getJob(job.id).platform === 'lp');

const pre = await Core.ensureChrome('lp');
if (!pre.ok) { console.log('浏览器不可用：' + (pre.msg || '')); process.exit(1); }
const cdp = await Core.getCdp();
if (await Core.__test.loginPending(cdp)) { console.log('未登录猎聘，跳过真实投递测试'); process.exit(0); }

const cfg = Core.loadCfg();
cfg.autoYes = true; cfg.delayMs = 400;
Core.resetStop();
console.log(`\n第一次投递：${job.title} | ${job.co}`);
const r = await Core.applyPoolJobs(cdp, [Pool.getJob(job.id)], cfg);
const j = Pool.getJob(job.id);
console.log(`结果：sent=${r.sent.length} failed=${r.failed.length} skipped=${r.skipped} total=${r.total} aborted=${r.aborted}`);
ck('第一次：投递成功 1 个', r.sent.length === 1 && r.failed.length === 0 && r.skipped === 0, r.sent.map(x => x.title));
ck('第一次：状态写回「已投递」', j.status === 'applied' && !!j.appliedAt, j.status);
const hist1 = JSON.parse(fs.readFileSync(path.join(TMP, 'applied_history.json'), 'utf8'));
ck('第一次：写入猎聘已投历史', (hist1.liepin || []).includes(job.id), hist1.liepin);

Core.resetStop();
console.log('\n第二次投递（验证已投递跳过，不重复投）：');
const r2 = await Core.applyPoolJobs(cdp, [Pool.getJob(job.id)], cfg);
const j2 = Pool.getJob(job.id);
console.log(`结果：sent=${r2.sent.length} failed=${r2.failed.length} skipped=${r2.skipped} total=${r2.total}`);
ck('第二次：已投递 → 跳过不重复投', r2.sent.length === 0 && r2.skipped === 1 && j2.status === 'applied', { sent: r2.sent.length, skipped: r2.skipped, status: j2.status });

try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
console.log(`\n结果：通过 ${pass}，失败 ${fail}`);
process.exit(fail ? 1 : 0);
