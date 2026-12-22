// 岗位评估自测：拿两条真实风格 JD 跑 Agt.evalJob，校验输出 JSON 结构、无分数、耗时
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DATA = process.env.AAB_DATA_DIR || path.join(process.env.APPDATA, 'jiandi', '简递数据');
const Agt = await import(pathToFileURL(path.join(ROOT, 'lib', 'agent.mjs')).href);
Agt.initAgent({ dataDir: DATA, log: m => console.log('[AI]', m) });

const JOBS = [
  {
    key: 'FDE 前线部署（实习）',
    job: {
      title: 'FDE 前线部署工程师（实习）', co: '云汐科技', sal: '200-300元/天', city: '广州',
      jd: `岗位职责：
1、负责公司 AI 产品的现场部署、环境搭建与调试，保障系统在客户现场稳定运行；
2、对接客户业务需求，完成数据接入、流程配置与联调测试；
3、编写部署文档与操作手册，对客户进行系统培训与使用指导；
4、收集并反馈现场问题，配合研发定位缺陷，推动问题闭环；
5、可接受出差，能适应驻场工作节奏。
任职要求：
1、本科及以上学历，计算机相关专业，2026/2027 届可实习；
2、熟悉 Linux 常用命令，能独立完成环境部署；
3、熟悉 MySQL，能写基础 SQL 做数据核对；
4、掌握 Python 或 Java 至少一门语言，能写脚本处理数据；
5、沟通表达清晰，能直接对接客户，有较强的责任心与抗压能力；
6、每周到岗 5 天，可实习 3 个月以上。`,
    },
  },
  {
    key: '全栈开发实习生（真实 JD 节选）',
    job: {
      title: '全栈开发实习生', co: '', sal: '100-150元/天', city: '广州',
      jd: `工作职责
1、前后端的功能开发；
2、项目所需的相关文档。
任职要求
1、本科学历，计算机、信息等相关专业；
2、熟悉常用的设计模式、软件工程的理论并具备实践经验；
3、熟悉 Vue、SpringBoot、MySQL 等技术栈，有完整项目经验者优先；
4、每周至少到岗 4 天，实习 3 个月以上。`,
    },
  },
  {
    key: '无 JD 岗位（应拒绝）',
    job: { title: '某岗位', jd: '' },
  },
];

let pass = 0, fail = 0;
const ck = (name, ok, extra = '') => { if (ok) { pass++; console.log('  ✔ ' + name); } else { fail++; console.log('  ✘ ' + name + (extra ? ' → ' + extra : '')); } };

for (const { key, job } of JOBS) {
  const t0 = Date.now();
  const r = await Agt.evalJob(job);
  const ms = Date.now() - t0;
  console.log(`\n===== ${key}（${ms}ms）=====`);
  if (!job.jd) {
    ck('无 JD 时拒绝评估并给出原因', r.ok === false && /JD/.test(r.msg || ''), JSON.stringify(r));
    continue;
  }
  if (!r.ok) { console.log('  失败：' + r.msg); fail++; continue; }
  const d = r.data;
  console.log(`  ${d.verdict} ｜ ${d.points.join(' / ')} ｜ 风险：${(d.risks || []).join(' / ') || '无'} ｜ ${d.advice}`);
  ck('verdict 在四档内', ['推荐', '可投', '慎投', '不建议'].includes(d.verdict), d.verdict);
  ck('points 1-3 条', d.points.length >= 1 && d.points.length <= 3, d.points.length);
  ck('risks 0-2 条', (d.risks || []).length <= 2);
  ck('advice 非空', !!d.advice);
  ck('输出里没有分数/百分制', !/\d+\s*分|满分|\d+%/.test(JSON.stringify(d)), JSON.stringify(d));
  ck('耗时 1-8 秒', ms > 500 && ms < 8000, ms + 'ms');
}

console.log(`\n结果：通过 ${pass}，失败 ${fail}`);
process.exit(fail ? 1 : 0);
