// データの整合性検査（ブラウザ不要）：ID の重複・参照切れ・版と件数の一致・日付形式・評判の比率
// 使い方: node tests/datacheck.mjs [index.html のパス]
import fs from "node:fs";

const file = process.argv[2] || new URL("../index.html", import.meta.url);
const html = fs.readFileSync(file, "utf8");
const D = JSON.parse(html.match(/<script type="application\/json" id="seed">([\s\S]*?)<\/script>/)[1]);
const errs = [];
const err = (where, msg) => errs.push(`${where}: ${msg}`);
const ids = (arr = []) => new Set(arr.map(x => x.id));
const DATE = /^\d{4}-\d{2}-\d{2}$/;

// 1. ID の重複
const lists = { models: D.models, sources: D.sources, benchmarks: D.benchmarks, providers: D.providers, news: D.news,
  upcoming: D.outlook?.upcoming, reputation: D.reputation?.items, changelog: (D.changelog || []).map(c => ({ id: c.version })) };
for (const [name, arr] of Object.entries(lists)) {
  const seen = new Set();
  for (const x of arr || []) { if (seen.has(x.id)) err(name, `ID の重複 "${x.id}"`); seen.add(x.id); }
}

// 2. 参照の解決
const S = ids(D.sources), M = ids(D.models), B = ids(D.benchmarks), P = ids(D.providers), N = ids(D.news), U = ids(D.outlook?.upcoming);
const src = (where, list) => (list || []).forEach(s => S.has(s) || err(where, `出典 "${s}" が sources にない`));
for (const m of D.models) {
  const w = `model ${m.id}`;
  P.has(m.provider) || err(w, `提供元 "${m.provider}" が providers にない`);
  src(w, m.sources);
  if (m.speed?.src) src(w, [m.speed.src]);
  for (const [k, v] of Object.entries(m.scores || {})) {
    B.has(k) || err(w, `ベンチ "${k}" が benchmarks にない`);
    if (v && typeof v === "object" && v.src) src(w, [v.src]);
  }
  if (m.released != null && !DATE.test(m.released)) err(w, `発表日の形式 "${m.released}"`);
}
for (const n of D.news) {
  const w = `news ${n.id}`;
  src(w, n.srcs);
  DATE.test(n.date) || err(w, `発生日の形式 "${n.date}"`);
  if (n.recorded && n.recorded < n.date) err(w, `記録日 ${n.recorded} が発生日 ${n.date} より前`);
  if (n.ver && !D.changelog.some(c => c.version === n.ver)) err(w, `記録した版 "${n.ver}" が changelog にない`);
}
for (const u of D.outlook?.upcoming || []) { src(`upcoming ${u.id}`, u.srcs); P.has(u.provider) || err(`upcoming ${u.id}`, `提供元 "${u.provider}"`); }
for (const r of D.reputation?.items || []) {
  const w = `reputation ${r.id}`;
  M.has(r.id) || err(w, "モデルが models にない");
  src(w, r.srcs);
  if (r.split?.every(v => v != null) && r.split.reduce((a, b) => a + b, 0) !== 100) err(w, `比率の合計が100でない ${r.split}`);
}
for (const t of D.reputation?.themes || []) (t.refs || []).forEach(id => M.has(id) || err(`theme「${t.t}」`, `モデル "${id}" がない`));

// changelog の参照：削除の記録（k=remove）や過去の版で消えた見通しは許容し、最新版だけ厳密に見る
const latest = D.changelog.at(-1);
const REF = { m: M, n: N, u: U, b: B };
for (const ch of latest.changes || []) {
  if (ch.k === "remove") continue;
  for (const r of ch.refs || []) { const [k, id] = r.split(":"); REF[k]?.has(id) || err(`changelog ${latest.version}`, `参照 "${r}" が見つからない`); }
}

// 3. 版・基準日・件数の一致
if (D.meta.version !== latest.version) err("meta", `version ${D.meta.version} ≠ 最新の changelog ${latest.version}`);
if (D.meta.asOf !== latest.asOf) err("meta", `asOf ${D.meta.asOf} ≠ 最新の changelog ${latest.asOf}`);
if (D.reputation && D.reputation.asOf > D.meta.asOf) err("reputation", `asOf ${D.reputation.asOf} が基準日より新しい`);
const snap = { models: D.models.length, legacy: D.models.filter(m => m.legacy).length,
  bench: D.benchmarks.length, upcoming: (D.outlook?.upcoming || []).length, news: D.news.length };
for (const [k, v] of Object.entries(snap)) if (latest.snapshot?.[k] !== v) err(`changelog ${latest.version}`, `snapshot.${k} = ${latest.snapshot?.[k]}（実数 ${v}）`);

console.log(errs.length ? errs.join("\n") : "");
console.log(`データ検査: 違反 ${errs.length} 件`);
process.exit(errs.length ? 1 : 0);
