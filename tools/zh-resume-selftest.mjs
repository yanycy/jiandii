// 智联选简历：智能体按岗位/JD 从动态选项（在线简历 + 任意数量/命名的附件）里挑一份
process.env.AAB_GUI = '1';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const Core = await import(pathToFileURL(path.join(ROOT, 'auto-apply.mjs')).href);

let pass = 0, fail = 0;
const ck = (name, ok, extra = '') => { if (ok) { pass++; console.log('  ✔ ' + name + (extra ? ' — ' + extra : '')); } else { fail++; console.log('  ✘ ' + name + (extra ? ' → ' + extra : '')); } };

const O = [
  { name: '在线简历', tip: '2026.12.23更新', online: true, active: true },
  { name: '简历-黄选权-AI应用开发工程师.pdf', tip: '2026.12.23上传', online: false, active: false },
  { name: '简历-黄选权-FDE前线部署工程师.pdf', tip: '2026.12.23上传', online: false, active: false },
];

const cases = [
  {
    title: 'AI应用开发实习生', co: '捷佳润科技集团股份有限公司', sal: '100-150元/天', city: '南宁',
    jd: '岗位职责：参与公司 AI 应用产品的开发与落地，基于大模型 API 做应用集成与提示词编排；配合前端完成 Web 页面开发与接口联调；整理项目文档与测试。任职要求：熟悉 Python 或 JavaScript，了解大模型应用开发，有项目经验优先。',
    expect: 1, label: 'AI 应用开发岗 → 选 AI应用开发工程师.pdf',
  },
  {
    title: 'FDE 前线部署工程师（实习）', co: '云汐科技', sal: '200-300元/天', city: '广州',
    jd: '岗位职责：负责公司产品在客户现场的部署、环境搭建与调试；对接客户业务需求，完成数据接入与联调；编写交付文档并对客户进行培训，能接受短期出差。任职要求：计算机相关专业，熟悉 Linux 常用命令与数据库，沟通表达清晰。',
    expect: 2, label: 'FDE 部署/实施岗 → 选 FDE前线部署工程师.pdf',
  },
  {
    title: '功能测试实习生', co: '某某软件', sal: '4-6k', city: '南宁',
    jd: '岗位职责：负责 Web 端产品的功能测试，编写测试用例、提交缺陷并跟踪回归；配合开发定位问题。任职要求：计算机相关专业，细心、有耐心，了解软件测试流程。',
    expect: 0, label: '无明显方向匹配（测试岗）→ 默认在线简历',
  },
];

for (const c of cases) {
  const r = await Core.agentApi.pickResume({ title: c.title, co: c.co, sal: c.sal, city: c.city, jd: c.jd }, O);
  ck(c.label, r && r.ok && r.index === c.expect, JSON.stringify(r));
}

// 换一套任意命名、数量更多的选项（验证没有写死简历名称/数量）
const O2 = [
  { name: '在线简历', tip: '', online: true, active: true },
  { name: '简历-黄选权-实施顾问.pdf', tip: '2026.12.20上传', online: false, active: false },
  { name: '简历-黄选权-Java后端.pdf', tip: '2026.12.20上传', online: false, active: false },
  { name: '简历-黄选权-产品助理.pdf', tip: '2026.12.20上传', online: false, active: false },
  { name: '简历-黄选权-AI应用开发工程师.pdf', tip: '2026.12.20上传', online: false, active: false },
];
const r2 = await Core.agentApi.pickResume({
  title: '软件实施工程师（南宁）', co: '广西某科技', sal: '5-7k', city: '南宁',
  jd: '岗位职责：负责 B 端系统在客户侧的部署实施、需求调研、用户培训与上线支持；需要到客户现场对接，能出差。任职要求：计算机相关专业，沟通能力好。',
}, O2);
ck('任意命名/5 个选项：实施岗 → 选 实施顾问.pdf', r2 && r2.ok && r2.index === 1, JSON.stringify(r2));

const r3 = await Core.agentApi.pickResume({
  title: 'Java 后端开发实习生', co: '某科技', sal: '4-6k', city: '广州',
  jd: '岗位职责：参与后台服务开发，使用 Java / Spring Boot 编写接口；配合前端联调。任职要求：熟悉 Java 基础与 MySQL。',
}, O2);
ck('任意命名/5 个选项：Java 后端岗 → 选 Java后端.pdf', r3 && r3.ok && r3.index === 2, JSON.stringify(r3));

console.log(`\n结果：通过 ${pass}，失败 ${fail}`);
process.exit(fail ? 1 : 0);
