#!/usr/bin/env node
// DURU KOREAN — take the published worksheet files out of Supabase storage once they are in R2 (owner, 2026-12-12:
// "삭제 진행해"; the project goes back to the Free plan, whose storage is 1 GB and the files are 5.9 GB).
// A file is removed only when R2 has the same key at the size the database records. Unpublished (held) drafts are
// never touched; the drafts of PUBLISHED files are removed too, and their draft_key cleared.
//   aws s3 ls --recursive > listing.txt ; node scripts/free-supabase-files.mjs --listing=listing.txt [--delete]
import fs from 'node:fs';
const SUPABASE_URL = (process.env.SUPABASE_URL || 'https://ejiwgvlinlffkyycuyym.supabase.co').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_ANON_KEY || 'sb_publishable__OrrC8MkIV5w5f5uhv622A_6E9OhGl2';
const arg = (n) => { const h = process.argv.find((a) => a.startsWith('--' + n + '=')); return h ? h.slice(n.length + 3) : null; };
const DELETE = process.argv.includes('--delete');
const login = await fetch(SUPABASE_URL + '/auth/v1/token?grant_type=password', { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: KEY },
  body: JSON.stringify({ email: process.env.DURU_BOT_EMAIL, password: process.env.DURU_BOT_PASSWORD }) });
let token = (await login.json()).access_token; if (!token) throw new Error('로그인 실패');
const auth = () => ({ apikey: KEY, Authorization: 'Bearer ' + token });
const rest = async (p, init = {}) => { const r = await fetch(SUPABASE_URL + '/rest/v1/' + p, { ...init, headers: { ...auth(), 'Content-Type': 'application/json', ...(init.headers || {}) } }); const t = await r.text(); if (!r.ok) throw new Error(p.split('?')[0] + ' ' + r.status + ' ' + t.slice(0, 160)); return t ? JSON.parse(t) : null; };
const rows = [];
for (let f = 0; ; f += 1000) { const pg = await rest('resource_files?select=id,storage_key,draft_key,file_size,published&published=eq.true&order=id.asc', { headers: { Range: f + '-' + (f + 999), 'Range-Unit': 'items' } }); rows.push(...pg); if (pg.length < 1000) break; }
const have = new Map();
for (const line of fs.readFileSync(arg('listing'), 'utf8').split('\n')) { const m = /^\S+\s+\S+\s+(\d+)\s+(.+)$/.exec(line.trim()); if (m) have.set(m[2], Number(m[1])); }
const safe = rows.filter((r) => r.storage_key && have.has(r.storage_key) && (!r.file_size || Number(r.file_size) === have.get(r.storage_key)));
const unsafe = rows.filter((r) => r.storage_key && !safe.includes(r));
console.log('공개 파일 ' + rows.length + '개 · R2에 같은 크기로 있어 지워도 되는 것 ' + safe.length + ' · 지우지 않는 것(R2에 없거나 크기 다름) ' + unsafe.length);
unsafe.slice(0, 10).forEach((r) => console.log('  보류 ' + r.storage_key));
const drafts = safe.filter((r) => r.draft_key);
console.log('이 중 초안 사본도 있는 것: ' + drafts.length);
if (!DELETE) { console.log('--delete 가 없어서 아무것도 지우지 않았습니다.'); process.exit(0); }
const del = async (bucket, keys) => {
  for (let k = 0; k < keys.length; k += 100) {
    const chunk = keys.slice(k, k + 100);
    let ok = false;
    for (let t = 0; t < 3 && !ok; t += 1) {
      const res = await fetch(SUPABASE_URL + '/storage/v1/object/' + bucket, { method: 'DELETE', headers: { ...auth(), 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: chunk }) });
      ok = res.ok; if (!ok) { console.log('  삭제 실패 ' + res.status + ' ' + (await res.text()).slice(0, 120)); await new Promise((r) => setTimeout(r, 2000)); }
    }
    if (!ok) throw new Error('삭제를 중단합니다 (' + bucket + ')');
    if ((k / 100) % 10 === 0) console.log('  … ' + bucket + ' ' + Math.min(k + 100, keys.length) + '/' + keys.length);
  }
};
await del('resources', safe.map((r) => r.storage_key));
console.log('공개 사본 삭제: ' + safe.length);
if (drafts.length) {
  await del('resource-drafts', drafts.map((r) => r.draft_key.replace(/^resource-drafts\//, '')));
  for (let k = 0; k < drafts.length; k += 100) await rest('resource_files?id=in.(' + drafts.slice(k, k + 100).map((r) => r.id).join(',') + ')', { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ draft_key: null }) });
  console.log('초안 사본 삭제와 draft_key 비움: ' + drafts.length);
}
