// 分片上传自测：小文件切成多片，验证签名/分片/合并/下载一致
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import * as oss from './oss.mjs';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const cfg = oss.loadConfig({}, __dirname);
const key = 'releases/_mp-test.bin';
const file = path.join(os.tmpdir(), '_mp-test.bin');
const buf = Buffer.alloc(1024 * 1024 + 12345);
for (let i = 0; i < buf.length; i++) buf[i] = i % 251;
fs.writeFileSync(file, buf);

let ok = true;
try {
  const r = await oss.putFileMultipart(cfg, {
    key, file, partSize: 256 * 1024, acl: cfg.acl || 'public-read',
    onProgress: (a, b) => {
      if (a === b) console.log('  进度 100%');
    },
  });
  console.log('上传完成', r.parts + ' 片', r.size + ' 字节');

  const g = await oss.publicGet(oss.publicUrl(cfg, key));
  if (!g.ok) { ok = false; console.log('✘ 下载失败', g.status, g.msg || ''); }
  else {
    const dl = await fetch(oss.publicUrl(cfg, key)).then(x => x.arrayBuffer());
    const got = Buffer.from(dl);
    console.log('下载大小', got.length, '本地大小', buf.length);
    console.log('内容一致', got.equals(buf) ? '✔ 是' : '✘ 否');
    if (!got.equals(buf)) ok = false;
  }
} catch (e) {
  ok = false;
  console.log('✘ 异常：' + e.message);
} finally {
  const d = await oss.removeObject(cfg, key).catch(e => ({ ok: false, status: e.message }));
  console.log('清理测试对象', d.ok ? '✔' : '（' + d.status + '）');
  fs.unlinkSync(file);
}
process.exit(ok ? 0 : 1);
