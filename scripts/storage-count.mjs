#!/usr/bin/env node
// DURU KOREAN — read-only: how many files and how many bytes are in each Supabase storage bucket right now (owner, 2026-12-12).
const SUPABASE_URL = (process.env.SUPABASE_URL || 'https://ejiwgvlinlffkyycuyym.supabase.co').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_ANON_KEY || 'sb_publishable__OrrC8MkIV5w5f5uhv622A_6E9OhGl2';
const login = await fetch(SUPABASE_URL + '/auth/v1/token?grant_type=password', { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: KEY },
  body: JSON.stringify({ email: process.env.DURU_BOT_EMAIL, password: process.env.DURU_BOT_PASSWORD }) });
const token = (await login.json()).access_token; if (!token) throw new Error('로그인 실패');
const h = { apikey: KEY, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
// The bot (an admin of the site, not of the project) cannot list buckets, so the ones the site uses are named.
const buckets = ['resources', 'resource-drafts', 'resource-covers', 'blog-photos', 'avatars', 'community'].map((name) => ({ name }));
const mb = (n) => (n / 1048576).toFixed(1) + ' MB';
async function walk(bucket, prefix, acc) {
  for (let offset = 0; ; offset += 1000) {
    const r = await fetch(SUPABASE_URL + '/storage/v1/object/list/' + bucket, { method: 'POST', headers: h, body: JSON.stringify({ prefix, limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } }) });
    if (!r.ok) { if (r.status !== 404) console.log('  목록 실패 ' + bucket + '/' + prefix + ' ' + r.status); return; }
    const items = await r.json();
    for (const it of items) {
      if (it.id == null) await walk(bucket, prefix + it.name + '/', acc);
      else { acc.n += 1; acc.bytes += Number((it.metadata && it.metadata.size) || 0); if (acc.sample.length < 3) acc.sample.push(prefix + it.name); }
    }
    if (items.length < 1000) break;
  }
}
let total = 0;
for (const b of buckets) {
  const acc = { n: 0, bytes: 0, sample: [] };
  await walk(b.name, '', acc);
  total += acc.bytes;
  console.log(b.name + ': 파일 ' + acc.n + '개 · ' + mb(acc.bytes) + (acc.sample.length ? ' · 예 ' + acc.sample.join(', ') : ''));
}
console.log('합계 ' + mb(total));
