import path from 'node:path';
import * as A from '../lib/agent.mjs';

A.initAgent({ dataDir: path.resolve('简递数据'), log: m => console.log(m) });

const job = {
  title: '测试开发工程师（校招）',
  sal: '12-20K',
  co: '某科技有限公司',
  jd: `岗位职责：
1. 负责公司 Web 产品的自动化测试框架搭建与用例维护；
2. 使用 Python + Selenium/pytest 编写并执行自动化测试脚本；
3. 参与 CI 流程建设，持续提升回归效率。
任职要求：
1. 本科及以上，计算机相关专业；
2. 熟悉 Python，了解 pytest、Selenium；
3. 有接口自动化或性能测试经验优先。`,
};

const st = A.agentState();
console.log('hasKey=', st.hasKey, 'greetAi=', st.greetAi, 'greetChars=', st.greetChars, 'resumeLen=', st.kb.resumeLen);
const t0 = Date.now();
const r = await A.greetForJob(job);
console.log('elapsed=', ((Date.now() - t0) / 1000).toFixed(1) + 's');
console.log(JSON.stringify(r, null, 2));
