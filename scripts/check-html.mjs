import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const html = fs.readFileSync('public/index.html', 'utf8');
const scripts = [...html.matchAll(/<script(?:\\s[^>]*)?>([\\s\\S]*?)<\\/script>/gi)].map(m => m[1]).filter(Boolean);
if (!scripts.length) throw new Error('No inline JavaScript found in public/index.html');
const temp = path.join(os.tmpdir(), 'jandi-inline-check-' + process.pid + '.js');
try {
  fs.writeFileSync(temp, scripts.join('\\n;\\n'));
  const result = spawnSync(process.execPath, ['--check', temp], { encoding: 'utf8' });
  if (result.status !== 0) {
    process.stderr.write(result.stderr || result.stdout);
    process.exit(result.status || 1);
  }
  console.log('Inline storefront JavaScript syntax: OK');
} finally {
  try { fs.unlinkSync(temp); } catch {}
}
