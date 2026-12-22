// 投递子流程自测（安全版）：拿一条「历史已投递」的岗位跑 applyPoolJobs，
// 预期按钮已是「继续沟通/已沟通」→ 记为已投递并跳过，不会新增沟通、不消耗额度。
process.env.AAB_GUI = '1';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'jd-apply-test-'));
process.env.AAB_DATA_DIR = TMP;

const Core = await import(pathToFileURL(path.join(ROOT, 'auto-apply.mjs')).href);
const Pool = await import(pathToFileURL(path.join(ROOT, 'lib', 'pool.mjs')).href);
Pool.initPool(TMP);

let pass = 0, fail = 0;
const ck = (name, ok, extra = '') => { if (ok) { pass++; console.log('  ✔ ' + name); } else { fail++; console.log('  ✘ ' + name + (extra ? ' → ' + extra : '')); } };

// 从真实已投历史里取一个 id
const histCands = [
  path.join(process.env.APPDATA, 'jiandi', '简递数据', 'applied_history.json'),
  path.join(process.env.APPDATA, '简递', '简递数据', 'applied_history.json'),
];
const histFile = histCands.find(p => fs.existsSync(p));
if (!histFile) { console.log('找不到 applied_history.json'); process.exit(1); }
const hist = JSON.parse(fs.readFileSync(histFile, 'utf8'));
const id = (hist.boss || [])[0];
if (!id) { console.log('没有历史已投岗位，跳过'); process.exit(0); }

Pool.ingestBatch([{ id, title: '（历史已投岗位）', co: '测试公司', sal: '', city: '广州', isIntern: true, kw: '自测', jd: '' }], { city: '广州' });
ck('入池初始状态 new', Pool.getJob(id).status === 'new');

const pre = await Core.ensureChrome('boss');
if (!pre.ok) { console.log('浏览器不可用：' + (pre.msg || '')); process.exit(1); }
const cdp = await Core.getCdp();
if (await Core.__test.loginPending(cdp)) { console.log('未登录 BOSS，跳过真实投递测试（不等待登录）'); process.exit(0); }

const cfg = Core.loadCfg();
cfg.autoYes = true; cfg.delayMs = 300;
Core.resetStop();
const r = await Core.applyPoolJobs(cdp, [Pool.getJob(id)], cfg);
const j = Pool.getJob(id);
console.log(`\n结果：sent=${r.sent.length} failed=${r.failed.length} skipped=${r.skipped} total=${r.total} aborted=${r.aborted}`);
console.log(`岗位状态：${j.status}${j.reason ? '（' + j.reason + '）' : ''}`);
ck('结果计数与总数一致', r.sent.length + r.failed.length + r.skipped === 1, JSON.stringify({ s: r.sent.length, f: r.failed.length, k: r.skipped }));
ck('状态写回池（已投递）', j.status === 'applied' && !!j.appliedAt, j.status);
ck('真实历史文件未被清空', (JSON.parse(fs.readFileSync(histFile, 'utf8')).boss || []).length >= (hist.boss || []).length);
if (r.sent.length) console.log('  ! 注意：该岗位当时仍显示「立即沟通」，本次真实点了一次沟通（消耗 1 次额度），并按已投递记录');

try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
console.log(`\n结果：通过 ${pass}，失败 ${fail}`);
process.exit(fail ? 1 : 0);
