// 岗位池数据层自测（临时目录，不碰真实数据）
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as Pool from '../lib/pool.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jd-pool-test-'));
Pool.initPool(dir);

let pass = 0, fail = 0;
const ck = (name, ok, extra = '') => { if (ok) { pass++; console.log('  ✔ ' + name); } else { fail++; console.log('  ✘ ' + name + (extra ? ' → ' + extra : '')); } };

const jd = '岗位职责：负责前端页面开发与联调。任职要求：熟悉 Vue3 与 TypeScript，有完整项目经验，每周到岗 4 天以上，可实习 3 个月。';
const mk = (id, title, extra = {}) => ({ id, title, co: '某某科技', sal: '150-200元/天', city: '广州', isIntern: true, kw: '前端开发', href: '/job_detail/' + id + '.html?securityId=a', jd, ...extra });

// 1) 首次入库
let r = Pool.ingestBatch([mk('a1', '前端开发实习生'), mk('a2', 'Vue 实习生'), mk('a3', '小程序实习生')], { city: '广州', keywords: ['前端开发'], type: 'intern' });
ck('首次入库 3 条', r.added === 3 && r.updated === 0 && r.total === 3, JSON.stringify(r));
ck('批次已记录', Pool.loadBatches().length === 1 && Pool.loadBatches()[0].city === '广州');

// 2) 重复采集：不重复、不覆盖已有 eval/greeting
Pool.saveEval('a1', { verdict: '可投', points: ['x'], risks: [], advice: 'y', at: 1 });
Pool.saveGreeting('a2', '改过的话术', true);
Pool.setStatus('a3', 'failed', { reason: '按钮=NOBTN' });
r = Pool.ingestBatch([mk('a1', '前端开发实习生(改名?)', { sal: '' }), mk('a2', 'Vue 实习生'), mk('a4', '新岗位')], { city: '广州', keywords: ['前端开发'], type: 'intern' });
ck('重复采集：新增 1，更新 2', r.added === 1 && r.updated === 2 && r.total === 4, JSON.stringify(r));
const a1 = Pool.getJob('a1'), a2 = Pool.getJob('a2'), a3 = Pool.getJob('a3');
ck('已存在保留评估结果', a1.eval && a1.eval.verdict === '可投');
ck('空字段不覆盖已有薪资', a1.sal === '150-200元/天', a1.sal);
ck('保留已编辑的开场白', a2.greeting && a2.greeting.edited === true && a2.greeting.text === '改过的话术');
ck('失败状态保留', a3.status === 'failed' && a3.reason === '按钮=NOBTN');

// 3) appliedIds 对齐
r = Pool.ingestBatch([mk('a5', '会被投递的岗位')], { city: '广州' }, { appliedIds: ['a5', 'a1'] });
ck('appliedIds → status=applied', Pool.getJob('a5').status === 'applied' && Pool.getJob('a1').status === 'applied');

// 4) 列表默认隐藏已投递 + 开关
let L = Pool.listPool({});
ck('默认隐藏已投递', !L.jobs.some(j => j.status === 'applied') && L.jobs.length === 3, 'jobs=' + L.jobs.length);
ck('统计仍含全部', L.stats.total === 5 && L.stats.applied === 2 && L.stats.new === 2 && L.stats.failed === 1, JSON.stringify(L.stats));
L = Pool.listPool({ showApplied: true });
ck('showApplied 显示已投递', L.jobs.length === 5);
ck('搜索标题', Pool.listPool({ query: 'vue' }).jobs.length === 1);
ck('按城市筛选', Pool.listPool({ city: '深圳' }).jobs.length === 0 && Pool.listPool({ city: '广州' }).jobs.length === 3);

// 4.1) 平台字段与筛选（智联岗位）
Pool.ingestBatch([mk('z1', '前端实习生（智联）', { platform: 'zh', href: 'https://www.zhaopin.com/jobdetail/CC1Jz1.htm' })], { city: '广州', keywords: ['前端开发'], type: 'intern', platform: 'zh' });
ck('智联岗位带 platform=zh', Pool.getJob('z1').platform === 'zh');
ck('按平台筛选：智联 1 条 / BOSS 不含智联', Pool.listPool({ platform: 'zh' }).jobs.length === 1 && Pool.listPool({ platform: 'boss' }).jobs.every(j => j.platform !== 'zh'));
const stP = Pool.stats();
ck('统计含 byPlatform', stP.byPlatform.zh === 1 && stP.byPlatform.boss >= 1, JSON.stringify(stP.byPlatform));
ck('批次记录含平台', Pool.loadBatches()[0].platform === 'zh');
Pool.removeJobs(['z1']);

// 5) 损坏恢复
fs.writeFileSync(path.join(dir, 'pool.json'), '{ 这不是 JSON', 'utf8');
const rec = Pool.loadPool();
ck('损坏文件重建空池', rec.jobs && Object.keys(rec.jobs).length === 0);
ck('损坏备份已留', fs.readdirSync(dir).some(f => f.startsWith('pool.json.corrupt-')));

// 6) 上限清理
const big = [];
for (let i = 0; i < 2050; i++) big.push(mk('bulk' + i, '岗位' + i));
Pool.ingestBatch(big, { city: '广州' });
const bigPool = Pool.loadPool();
const ids = Object.keys(bigPool.jobs);
ck('超 2000 自动清理到上限', ids.length === 2000, 'len=' + ids.length);
ck('清理后仍有未投新岗', Object.values(bigPool.jobs).some(j => j.status === 'new'));

// 7) 舆情缓存
Pool.repCacheSet('某某科技|广州', { name: '某某科技', checkedAt: Date.now(), verdict: 'none', items: [] });
ck('舆情缓存可读', Pool.repCacheGet('某某科技|广州') && Pool.repCacheGet('某某科技|广州').verdict === 'none');
Pool.repCacheSet('旧公司|广州', { name: '旧公司', checkedAt: Date.now() - 25 * 3600 * 1000, verdict: 'none', items: [] });
ck('超过 24h 缓存失效', Pool.repCacheGet('旧公司|广州') === null);

// 清理
try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
console.log(`\n结果：通过 ${pass}，失败 ${fail}`);
process.exit(fail ? 1 : 0);
