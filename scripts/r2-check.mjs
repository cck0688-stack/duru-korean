#!/usr/bin/env node
// DURU KOREAN — read-only: is every published worksheet file in Cloudflare R2, at the size the database says?
// (owner, 2026-12-12: before the Supabase worksheet files are removed and the plan goes back to Free).
//   aws s3 ls --recursive > listing.txt ; node scripts/r2-check.mjs --listing=listing.txt
import fs from 'node:fs';
const SUPABASE_URL = (process.env.SUPABASE_URL || 'https://ejiwgvlinlffkyycuyym.supabase.co').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_ANON_KEY || 'sb_publishable__OrrC8MkIV5w5f5uhv622A_6E9OhGl2';
const arg = (n) => { const h = process.argv.find((a) => a.startsWith('--' + n + '=')); return h ? h.slice(n.length + 3) : null; };
const login = await fetch(SUPABASE_URL + '/auth/v1/token?grant_type=password', { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: KEY },
  body: JSON.stringify({ email: process.env.DURU_BOT_EMAIL, password: process.env.DURU_BOT_PASSWORD }) });
const token = (await login.json()).access_token; if (!token) throw new Error('로그인 실패');
const h = { apikey: KEY, Authorization: 'Bearer ' + token };
const rows = [];
for (let f = 0; ; f += 1000) {
  const r = await fetch(SUPABASE_URL + '/rest/v1/resource_files?select=id,resource_id,lang,storage_key,draft_key,file_size,published&order=id.asc', { headers: { ...h, Range: f + '-' + (f + 999), 'Range-Unit': 'items' } });
  if (!r.ok) throw new Error('읽기 ' + r.status);
  const pg = await r.json(); rows.push(...pg); if (pg.length < 1000) break;
}
const have = new Map();
for (const line of fs.readFileSync(arg('listing'), 'utf8').split('\n')) { const m = /^\S+\s+\S+\s+(\d+)\s+(.+)$/.exec(line.trim()); if (m) have.set(m[2], Number(m[1])); }
const pub = rows.filter((r) => r.published && r.storage_key);
let ok = 0; const missing = [], diff = [];
for (const r of pub) { const s = have.get(r.storage_key); if (s == null) missing.push(r); else if (r.file_size && Number(r.file_size) !== s) diff.push(r); else ok += 1; }
const mb = (n) => (n / 1048576).toFixed(0) + ' MB';
console.log('공개 파일 ' + pub.length + '개 (DB 기준 ' + mb(pub.reduce((a, r) => a + Number(r.file_size || 0), 0)) + ')');
console.log('R2에 크기까지 맞게 있는 것: ' + ok + ' · R2에 없는 것: ' + missing.length + ' · 크기가 다른 것: ' + diff.length);
missing.slice(0, 15).forEach((r) => console.log('  없음 ' + r.storage_key));
diff.slice(0, 10).forEach((r) => console.log('  다름 ' + r.storage_key));
const drafts = rows.filter((r) => r.draft_key);
console.log('초안 경로가 남은 행: ' + drafts.length + ' (미공개 ' + rows.filter((r) => !r.published && r.draft_key).length + ')');
console.log('R2 전체 객체: ' + have.size + ' · 합계 ' + mb([...have.values()].reduce((a, b) => a + b, 0)));
process.exit(missing.length || diff.length ? 1 : 0);
