// 开场白技能卡的效果验证：同一份知识库，喂 4 个差异很大的岗位 JD，
// 看话术是否真的跟着岗位走（关键词命中 + 换岗是否还成立）。
// 只生成不发送，不碰 BOSS 页面。
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DATA = process.env.AAB_DATA_DIR || path.join(process.env.APPDATA, 'jiandi', '简递数据');

const Agt = await import(pathToFileURL(path.join(ROOT, 'lib', 'agent.mjs')).href);
Agt.initAgent({ dataDir: DATA, log: m => console.log('[AI]', m) });

const JOBS = [
  {
    key: 'FDE 前线部署',
    expect: ['部署', '客户现场', '出差', 'Linux', 'Python', '培训'],
    job: {
      title: 'FDE 前线部署工程师（实习）',
      salary: '200-300元/天',
      city: '深圳',
      company: '云汐科技',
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
    key: '前端开发实习',
    expect: ['Vue3', 'TypeScript', '小程序', '组件', 'SQL'],
    job: {
      title: '前端开发实习生',
      salary: '150-200元/天',
      city: '南宁',
      company: '北极星网络',
      jd: `职责描述：
1、参与公司 ToB SaaS 产品的前端开发，负责管理后台页面与业务模块实现；
2、基于 Vue3 + TypeScript 开发，配合后端完成接口联调；
3、参与组件库建设与页面性能优化；
4、参与微信小程序端功能迭代。
任职要求：
1、本科及以上在读，计算机相关专业，每周可到岗 4 天以上；
2、熟练掌握 HTML/CSS/JavaScript，熟悉 Vue3 及其生态（Vue Router、Pinia）；
3、了解小程序开发，有 UniApp 经验加分；
4、有完整项目经验，能独立完成页面开发与联调；
5、良好的沟通能力与代码习惯，会用 Git。`,
    },
  },
  {
    key: '实施工程师（医疗）',
    expect: ['实施', '医院', 'SQL', '服务器', '培训', '驻场'],
    job: {
      title: '医疗信息化实施工程师',
      salary: '5-7K',
      city: '南宁',
      company: '康泰医疗信息',
      jd: `岗位职责：
1、负责公司医疗信息化系统在医院的实施上线，包括服务器环境搭建、数据库部署；
2、负责客户现场的需求调研、流程配置、数据迁移与接口联调；
3、对医院科室人员进行系统培训，输出培训文档；
4、处理上线后的运维问题，跟进工单闭环；
5、需适应短期出差与驻场。
任职要求：
1、大专及以上，计算机相关专业；
2、熟悉 Windows Server / Linux 环境部署，了解 Tomcat、Nginx；
3、熟练使用 SQL Server / MySQL，能写复杂查询；
4、有医疗、政务行业实施经验优先；
5、沟通能力强，耐心细致，能承受现场压力。`,
    },
  },
  {
    key: 'AI 应用（RAG）',
    expect: ['RAG', 'Dify', '知识库', '大模型', 'Prompt'],
    job: {
      title: 'AI 应用开发实习生（知识库方向）',
      salary: '200-250元/天',
      city: '杭州',
      company: '知行智能',
      jd: `岗位职责：
1、基于大模型能力搭建企业知识库问答应用，负责 RAG 检索链路调优；
2、使用 Dify / Coze 等平台完成 Agent 流程编排与提示词设计；
3、对接业务部门，梳理知识库内容结构，提升问答准确率；
4、参与效果评测，沉淀 Prompt 与评测集。
任职要求：
1、本科及以上，计算机相关专业，可实习 6 个月以上；
2、熟悉 Python，了解常见大模型 API（OpenAI / DeepSeek / 通义）；
3、了解向量数据库与 RAG 原理，有实际搭建经验；
4、有 Dify、Coze、LangChain 使用经验优先；
5、逻辑清晰，能把业务问题转化为提示词与流程。`,
    },
  },
];

const out = [];
for (const { key, job, expect } of JOBS) {
  const r = await Agt.greetForJob(job);
  const text = r.ok ? r.text : `（失败：${r.msg}）`;
  const hit = expect.filter(w => text.includes(w));
  out.push({ key, ok: r.ok, len: text.length, text, hit, expect });
  console.log(`\n===== ${key} =====`);
  console.log(text);
  console.log(`字数 ${text.length}｜命中 JD 词 ${hit.length}/${expect.length}：${hit.join(' ')}`);
}

console.log('\n===== 汇总 =====');
for (const o of out) {
  console.log(`${o.key}\t${o.ok ? 'OK' : 'FAIL'}\t${o.len}字\t命中 ${o.hit.length}/${o.expect.length}`);
}
