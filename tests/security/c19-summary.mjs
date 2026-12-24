import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const dir = process.argv[2];
assert(dir, 'Pass the directory containing auth.json, location.json, gateway.json and zap.log');
function report(file) {
  const bytes = readFileSync(join(dir, file));
  console.log(file, createHash('sha256').update(bytes).digest('hex'));
  return JSON.parse(bytes);
}
for (const app of ['auth', 'location']) {
  const image = report(app + '.json');
  assert(image.Metadata.ImageID && image.Results.some(r => r.Class === 'os-pkgs'));
  assert(image.Results.some(r => r.Type === 'jar' && (r.Target.includes(app + '.jar') ||
    [...(r.Packages ?? []), ...(r.Vulnerabilities ?? [])].some(v =>
      (v.FilePath ?? v.PkgPath)?.startsWith('app/' + app + '.jar/')))),
    'Missing application JAR results for ' + app);
  console.log(app, image.Metadata.ImageID);
  for (const r of image.Results) {
    const counts = {};
    for (const v of r.Vulnerabilities ?? []) {
      counts[v.Severity] = (counts[v.Severity] ?? 0) + 1;
    }
    console.log(r.Target, counts);
  }
}
const log = readFileSync(join(dir, 'zap.log'), 'utf8');
assert(log.includes('Automation plan succeeded!'));
assert.equal(log.match(/Job requestor requesting URL /g)?.length, 7);
const zap = report('gateway.json');
assert.equal(zap.site.length, 1);
assert.equal(zap.site[0]['@name'], 'https://host.docker.internal:19443');
for (const alert of zap.site[0].alerts) {
  console.log(alert.alert, alert.riskdesc, alert.count);
}
