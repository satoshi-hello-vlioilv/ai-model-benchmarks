// 評価関数: 主要解像度 × 全画面 × テーマで「スクロールレス」「表示切れ」「実行時エラー」「データ整合」を検証する
// 使い方: node tests/evaluate.mjs [--shots <dir>]
import { chromium } from "playwright";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const url = pathToFileURL(path.join(root, "index.html")).href;
const shotDir = process.argv.includes("--shots") ? process.argv[process.argv.indexOf("--shots") + 1] : null;
if (shotDir) fs.mkdirSync(shotDir, { recursive: true });

// Windows 11 / 125% スケーリングの実効CSSピクセル（2160x1440 → 1728x1152、FHD → 1536x864）を含む
const VIEWPORTS = [[1536, 864], [1728, 1152], [1920, 1080], [2560, 1440]];
const ROUTES = ["overview", "models/matrix", "models/profile", "models/reputation", "guide/map", "guide/detail", "future/roadmap", "future/diffusion", "history/timeline", "history/growth", "future/capability", "future/infra", "future/frontier", "future/safety", "bench/index", "bench/agentic", "bench/reason", "bench/work", "bench/computer", "bench/heat", "cost", "speed", "compare", "table", "lab/build", "lab/db", "data", "news/recent", "news/leak", "news/archive", "data/versions"];

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const failures = [];
let checks = 0;
const fail = (ctx, msg) => failures.push(`${ctx}: ${msg}`);

// テーマ×画面サイズの組は互いに独立なので、CPU数に合わせて並行に検査する
const jobs = ["light", "dark"].flatMap(theme => VIEWPORTS.map(([w, h]) => [theme, w, h]));
await Promise.all(Array.from({ length: Math.min(jobs.length, Math.max(2, os.availableParallelism())) }, async () => {
  for (let job; (job = jobs.shift());) {
    const [theme, w, h] = job;
    const page = await browser.newPage({ viewport: { width: w, height: h } });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", m => m.type() === "error" && errors.push(m.text()));
    await page.addInitScript(t => { try { localStorage.clear(); localStorage.setItem("aimb.theme", JSON.stringify(t)); } catch {} }, theme);
    await page.goto(url);
    // データ整合（アプリ内の検証関数を利用）
    if (theme === "light" && w === 1536) {
      const v = await page.evaluate(() => Data.validate(Data.seed()));
      checks++; if (v.errors.length) fail("data", v.errors.join(" / "));
      if (v.warnings.length) console.log("data warnings:", v.warnings);
    }
    for (const r of ROUTES) {
      await page.evaluate(h => { location.hash = h; }, r);
      await page.waitForTimeout(60);
      const ctx = `${theme} ${w}x${h} #${r}`;
      const res = await page.evaluate(() => {
        const out = { pageScroll: document.documentElement.scrollHeight > innerHeight + 1 || document.documentElement.scrollWidth > innerWidth + 1, clipped: [], empty: 0, svgOverflow: [] };
        // 内容がはみ出して隠れている領域（overflow:hidden のラッパー）
        document.querySelectorAll("#view .body > div, #view .body .chart").forEach(el => {
          if (getComputedStyle(el).overflow === "auto") { // スクロール領域：出典リスト・JSON見本以外で中身があふれたら「スクロールレス違反」
            if (!el.closest(".src-list, pre") && !el.querySelector(":scope > .src-list, :scope > pre") && el.scrollHeight > el.clientHeight + 2) out.clipped.push("要スクロール:" + (el.closest(".card")?.querySelector("h2")?.textContent || el.className) + ` ${el.scrollHeight}>${el.clientHeight}`);
            return;
          }
          if (el.scrollHeight > el.clientHeight + 2) out.clipped.push((el.id || el.className) + ` 縦 ${el.scrollHeight}>${el.clientHeight}`);
          if (el.scrollWidth > el.clientWidth + 2) out.clipped.push((el.id || el.className) + ` 横 ${el.scrollWidth}>${el.clientWidth}`);
        });
        // テキストの重なり（SVGラベル同士）
        out.overlap = [];
        document.querySelectorAll("#view .chart svg").forEach(svg => {
          const rs = [...svg.querySelectorAll("text.lb, text.lb2, text.vl, text.ax")].map(t => ({ t: t.textContent, r: t.getBoundingClientRect() })).filter(x => x.r.width);
          for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) { const a = rs[i].r, b = rs[j].r;
            const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left), oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
            if (ox > 2 && oy > 3) out.overlap.push(rs[i].t + "×" + rs[j].t); }
        });
        document.querySelectorAll("#view .card").forEach(c => { if (c.scrollHeight > c.clientHeight + 2) out.clipped.push("card:" + c.querySelector("h2")?.textContent + ` ${c.scrollHeight}>${c.clientHeight}`); });
        // SVG内テキストがチャート領域外へはみ出していないか
        document.querySelectorAll("#view .chart svg").forEach(svg => {
          const b = svg.getBoundingClientRect();
          svg.querySelectorAll("text").forEach(t => { const r = t.getBoundingClientRect(); if (r.width && (r.left < b.left - 4 || r.right > b.right + 4 || r.top < b.top - 6 || r.bottom > b.bottom + 6)) out.svgOverflow.push(t.textContent); });
        });
        const f = document.querySelector("#filters"); if (f.scrollWidth > f.clientWidth + 1) out.clipped.push(`上部フィルター 横 ${f.scrollWidth}>${f.clientWidth}`);
        document.querySelectorAll("#view .chart svg").forEach(svg => { const ls = [...svg.querySelectorAll("g.r text.lb")].map(x => x.textContent).filter(x => x.endsWith("…")); const dup = ls.filter((x, i) => ls.indexOf(x) !== i); if (dup.length) out.clipped.push("省略後に区別できないラベル: " + [...new Set(dup)].join(", ")); });
        // ドットレーンでまとめた番号の印は、中の並びがレーンの位置の順（左＝小・右＝大）であること
        out.laneOrder = [...document.querySelectorAll("#view .ld.grp")].filter(g => { const f = [...g.children].map(b => +b.dataset.f); return f.some((v, i) => Number.isNaN(v) || (i && v < f[i - 1])); /* 位置が付いていない印も違反 */ }).map(g => g.textContent);
        out.empty = document.querySelectorAll("#view .empty").length;
        out.cards = document.querySelectorAll("#view .card").length;
        return out;
      });
      checks++;
      if (res.pageScroll) fail(ctx, "ページ全体がスクロールしている");
      if (res.clipped.length) fail(ctx, "内容が切れている → " + res.clipped.join(", "));
      if (res.svgOverflow.length) fail(ctx, "SVGラベルがはみ出し → " + [...new Set(res.svgOverflow)].slice(0, 6).join(", "));
      if (res.overlap.length) fail(ctx, "ラベル重なり → " + res.overlap.slice(0, 5).join(", "));
      if (res.laneOrder?.length) fail(ctx, "レーンの番号の並びが位置の順でない → " + res.laneOrder.slice(0, 5).join(", "));
      if (!res.cards) fail(ctx, "カードが描画されていない");
      if (res.empty) console.log(`note ${ctx}: 空表示 ${res.empty} 件`);
      if (shotDir && (theme === "light" ? [1536, 1728].includes(w) : w === 1728)) await page.screenshot({ path: path.join(shotDir, `${theme}-${w}-${r.replace("/", "_")}.png`) });
    }
    // 旧世代を含めた最大件数でも収まるか（ベンチ・ヒートマップ・仕様一覧・コスト）
    await page.evaluate(() => { S.f.legacy = true; });
    for (const r of ["bench/agentic", "bench/heat", "table", "lab/build", "lab/db", "cost", "speed", "models/matrix", "overview"]) {
      await page.evaluate(h => { location.hash = h; render(); }, r);
      const bad = await page.evaluate(() => [...document.querySelectorAll("#view .body > div, #view .body .chart")].filter(el => getComputedStyle(el).overflow !== "auto" && (el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 2)).map(el => (el.id || el.className) + ` ${el.scrollHeight}>${el.clientHeight}/${el.scrollWidth}>${el.clientWidth}`));
      const amb = await page.evaluate(() => { const o = []; document.querySelectorAll("#view .chart svg").forEach(svg => { const ls = [...svg.querySelectorAll("g.r text.lb")].map(x => x.textContent); const d = ls.filter((x, i) => ls.indexOf(x) !== i); if (d.length) o.push(...d); }); return o; });
      checks++; if (amb.length) fail(`${theme} ${w}x${h} #${r}（旧世代込み）`, "同名に見えるラベル → " + [...new Set(amb)].join(", "));
      checks++; if (bad.length) fail(`${theme} ${w}x${h} #${r}（旧世代込み）`, "内容が切れている → " + bad.join(", "));
      if (shotDir && theme === "light" && w === 1536) await page.screenshot({ path: path.join(shotDir, `light-1536-legacy-${r.replace("/", "_")}.png`) });
    }
    await page.evaluate(() => { S.f.legacy = false; });
    // 個別解説・プロフィールを全件巡回（項目により文章量が異なるため）
    for (const [route, ids, key] of [["guide/detail", await page.evaluate(() => S.D.benchmarks.map(b => b.id)), "guideBench"], ["models/profile", await page.evaluate(() => visible().map(m => m.id)), "profile"], ["models/reputation", await page.evaluate(() => repItems().map(r => r.id)), "rep"], ["future/roadmap", await page.evaluate(() => S.D.outlook.upcoming.map(u => u.id)), "upcoming"]]) {
      for (const id of ids) {
        await page.evaluate(([r, k, i]) => { S[k] = i; location.hash = r; render(); }, [route, key, id]);
        const bad = await page.evaluate(() => [...document.querySelectorAll("#view .body > div")].filter(el => el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 2).map(el => el.closest(".card")?.querySelector("h2")?.textContent + ` ${el.scrollHeight}>${el.clientHeight}`));
        checks++; if (bad.length) fail(`${theme} ${w}x${h} #${route}:${id}`, "内容があふれている → " + bad.join(", "));
        // 値のある指標がないモデルで「0 指標中 0 指標で首位」のように、データがないのに競っている文にならないこと
        if (route === "models/profile") { const txt = await page.evaluate(() => document.querySelector("#view")?.parentElement?.innerText || document.body.innerText); checks++; if (/(^|\s)0 指標中/.test(txt)) fail(`${theme} ${w}x${h} #${route}:${id}`, "結論文が「0 指標中…」になっている（データなしの文にする）"); }
        if (shotDir && theme === "light" && w === 1536 && ["tb4", "gdpval", "swepro", "claude-opus-5-5", "gemini-4-argon", "gemini4", "grok5"].includes(id)) await page.screenshot({ path: path.join(shotDir, `light-1536-${route.replace("/", "_")}-${id}.png`) });
      }
    }
    // 集計・グラフ：値の組み合わせ × 切り口 × 並べ方 を巡回し、どれも切れ・はみ出し・重なりなく描けること
    for (const leg of [0, 1]) for (const y of ["bench:aa_index*1", "price:blended*1", "bench:gdpval*1", "bench:tb4*7,price:blended*3", "bench:tb4*1,bench:deepswe*1,bench:aa_index*1,spec:speed*1"]) for (const x of ["model", "provider", "tier", "open", "quarter", "spec:date", "price:blended", "spec:context", "bench:gpqa"]) for (const m of y.includes(",") ? ["mix", "side"] : ["mix"]) {
      const q = new URLSearchParams({ y, x, m, l: leg, p: 1, s: "open" }).toString();
      const res = await page.evaluate(q => { Lab.apply(q); S.sub.lab = "build"; S.view = "lab"; render(); const o = [], V = document.querySelector("#view");
        V.querySelectorAll(".body > div, .chart, .card, .labp, .labt").forEach(e => { if (e.scrollHeight > e.clientHeight + 2 || e.scrollWidth > e.clientWidth + 2) o.push(`切れ ${e.id || e.className} ${e.scrollWidth}>${e.clientWidth}/${e.scrollHeight}>${e.clientHeight}`); });
        V.querySelectorAll(".chart svg").forEach(s => { const b = s.getBoundingClientRect(), rs = [...s.querySelectorAll("text")].map(t => [t.textContent, t.getBoundingClientRect()]); rs.forEach(([t, r]) => { if (r.left < b.left - 4 || r.right > b.right + 4 || r.bottom > b.bottom + 6) o.push("はみ出し " + t); });
          rs.forEach(([t, a], i) => rs.slice(i + 1).forEach(([u, c]) => { if (Math.min(a.right, c.right) - Math.max(a.left, c.left) > 2 && Math.min(a.bottom, c.bottom) - Math.max(a.top, c.top) > 3) o.push(`重なり ${t}×${u}`); })); });
        const ids = [...document.querySelectorAll("[id]")].map(e => e.id); const dup = ids.find((x, i) => ids.indexOf(x) !== i); if (dup) o.push("ID重複 " + dup);
        { const f = Lab.run().facets[0]; let n = 0, g = 0; do { n += V.querySelectorAll("#labTbl tbody tr").length; const nx = V.querySelector("#labNext"); if (!nx || nx.disabled || V.querySelector("#labPgr").hidden) break; nx.click(); } while (++g < 60); const want = labTable(Lab.run()).all.length; if (n !== want) o.push(`表の全ページの行数 ${n}≠${want}`); }
        V.querySelectorAll(".card-h .sub, .card-h h2").forEach(e => { if (e.scrollWidth > e.clientWidth + 1) o.push("見出しが切れている " + e.textContent.slice(0, 60)); });
        if (/NaN|undefined|Infinity/.test(V.textContent + document.querySelector("#subbar").textContent)) o.push("数値でない表示"); const l = document.querySelector("#lead"); if (l.scrollWidth > l.clientWidth + 1) o.push("結論文が切れている"); return o; }, q);
      checks++; if (res.length) fail(`${theme} ${w}x${h} #lab ${q}`, [...new Set(res)].slice(0, 4).join(", "));
    }
    // 集計エンジン：手計算と一致すること（表示の確認ではなく値の確認）
    if (theme === "light" && w === 1536) {
      const bad = await page.evaluate(() => { const o = [], eq = (n, a, b) => { if (!(Math.abs(a - b) < 1e-9)) o.push(`${n}: ${a} ≠ ${b}`); }, all = S.D.models, val = (m, b) => m.scores[b]?.v;
        const raw = Data.seed().models.reduce((n, m) => n + Object.keys(m.scores || {}).length, 0); eq("記録の件数", DB.results(all).length, raw);
        const an = all.filter(m => m.provider === "anthropic" && val(m, "gpqa") != null).map(m => val(m, "gpqa")).sort((a, b) => a - b), g = (a, p = "anthropic") => Lab.run({ y: [["bench:gpqa", 1]], x: "provider", a }, all).facets[0].rows.find(r => r.m.name === S.D.pv.get(p).label);
        eq("平均", g("avg").v, an.reduce((a, b) => a + b, 0) / an.length); eq("中央値", g("med").v, an.length % 2 ? an[(an.length - 1) / 2] : (an[an.length / 2 - 1] + an[an.length / 2]) / 2); eq("最良", g("best").v, an[an.length - 1]); eq("件数", g("n").v, an.length); eq("群の全体数", g("med").total, all.filter(m => m.provider === "anthropic").length);
        const cheap = Lab.run({ y: [["price:blended", 1]], x: "provider", a: "best" }, all).facets[0].rows.find(r => r.m.name === "OpenAI").v; eq("安いほど良い指標の最良", cheap, Math.min(...all.filter(m => m.provider === "openai" && m.blended != null).map(m => m.blended)));
        const tb = all.map(m => val(m, "tb4")).filter(x => x != null), pr = all.map(m => m.blended).filter(x => x > 0).map(Math.log10), mm = (v, a) => (v - Math.min(...a)) / (Math.max(...a) - Math.min(...a));
        const q = { y: [["bench:tb4", 7], ["price:blended", 3]], x: "model" }, R = Lab.run(q, all).facets[0], h = R.rows[0].m; eq("合成（7:3）", R.rows[0].v, 70 * mm(val(h, "tb4"), tb) + 30 * (1 - mm(Math.log10(h.blended), pr)));
        eq("合成は全項目そろったモデルだけ", R.n, all.filter(m => val(m, "tb4") != null && m.blended != null).length);
        const few = Lab.run({ ...q, c: [{ f: "price:blended", o: "le", v: "5" }] }, all).facets[0]; few.rows.forEach(r => eq(`絞り込みで点数が動かない ${r.m.name}`, r.v, R.rows.find(x => x.m === r.m).v)); if (few.rows.some(r => r.m.blended > 5)) o.push("条件に合わないモデルが混ざる");
        if (Lab.run({ ...q, p: true }, all).facets[0].rows.some(r => val(r.m, "tb4") == null)) o.push("重みの半分に満たないモデルが出る");
        const part = Lab.run({ y: [["bench:tb4", 1], ["bench:deepswe", 1]], x: "model", p: true }, all).facets[0].rows, i = part.findIndex(r => r.ref); if (i < 0 || part.slice(i).some(r => !r.ref)) o.push("参考値が順位の中に混ざる");
        const qs = Lab.sane({ y: [["bench:tb4", 7], ["price:blended", 3]], x: "spec:date", s: "open", p: true, c: [{ f: "name", o: "has", v: "a/b~c &d" }] }), enc = Lab.encode(qs); if (enc.includes("/")) o.push("URLの文字列に / が入る"); Lab.apply(enc); if (JSON.stringify(Lab.sane(S.lab)) !== JSON.stringify(qs)) o.push("URLの往復で組み立てが変わる");
        const gp = Lab.gaps([{ m: { openWeights: "yes", released: "a" }, x: 1, y: 10 }, { m: { released: "b" }, x: 2, y: 30 }, { m: { openWeights: "yes", released: "c" }, x: 3, y: 25 }, { m: { released: "d" }, x: 4, y: 28 }], { higher: true }); if (JSON.stringify(gp.map(g => [g.x, g.d])) !== "[[2,20],[3,5]]") o.push("オープン／非公開の差の推移 " + JSON.stringify(gp));
        const junk = Lab.sane({ y: [["bench:nope", 1], "x", ["bench:tb4", 99]], x: "??", a: "zz", c: [{ f: "nope", o: "ge" }, null] }); if (junk.y.length !== 1 || junk.y[0][1] !== 9 || junk.x !== "model" || junk.c.length) o.push("壊れた入力を捨てていない");
        return o; });
      checks++; if (bad.length) fail("集計エンジン", bad.join(" / "));
    }
    await page.evaluate(() => { S.lab = null; S.f.legacy = false; S.f.open = false; S.f.off = new Set(); store.del("lab"); persistF(); });
    // 操作系：ドロワー・フィルター・比較選択
    if (w === 1728) {
      await page.evaluate(() => { location.hash = "overview"; });
      await page.click(".kpi .k-m"); await page.waitForTimeout(250);
      checks++; if (!(await page.$eval("#drawer", d => d.classList.contains("on")))) fail(`${theme} drawer`, "モデル詳細が開かない");
      if (shotDir && theme === "light") await page.screenshot({ path: path.join(shotDir, `light-1728-drawer.png`) });
      await page.keyboard.press("Escape");
      // 画面間の導線：ベンチの i → 解説、早見表の行 → プロフィール
      await page.evaluate(() => { location.hash = "bench/agentic"; }); await page.waitForTimeout(80);
      await page.click('#view [data-gb="tb4"]'); await page.waitForTimeout(80);
      checks++; if (await page.evaluate(() => location.hash) !== "#guide/detail" || !(await page.evaluate(() => S.guideBench === "tb4"))) fail(`${theme} nav`, "ベンチ解説への遷移が効かない");
      await page.evaluate(() => { location.hash = "models/matrix"; }); await page.waitForTimeout(80);
      const pid = await page.getAttribute("#view tr[data-prof]", "data-prof");   // 特定のモデル名に頼らない（世代交代で一覧から外れても検査が続く）
      await page.click(`#view tr[data-prof="${pid}"]`); await page.waitForTimeout(80);
      checks++; if (!(await page.evaluate(id => location.hash === "#models/profile" && S.profile === id, pid))) fail(`${theme} nav`, "プロフィールへの遷移が効かない");
      await page.evaluate(() => { location.hash = "overview"; }); await page.waitForTimeout(80);
      await page.click('[data-prov="anthropic"]');
      checks++; const n = await page.evaluate(() => visible().some(m => m.provider === "anthropic")); if (n) fail(`${theme} filter`, "提供元フィルターが効かない");
      await page.click('[data-prov="anthropic"]');
      await page.click("#fLegacy");
      checks++; const leg = await page.evaluate(() => visible().some(m => m.legacy)); if (!leg) fail(`${theme} legacy`, "旧世代表示が効かない");
      await page.click("#fLegacy");
      // 集計・グラフ：項目を押す → 図・URL・保存に反映／URLから同じ図が開く／データベースの検索・絞り込み・ページ送り
      await page.keyboard.press("g"); await page.waitForTimeout(80);
      await page.click('[data-y="bench:aa_index"]'); await page.click('[data-y="bench:tb4"]'); await page.click('[data-y="price:blended"]'); await page.click('[data-x="model"]'); await page.click('[data-fk="w+0"]');
      checks++; const lb = await page.evaluate(() => ({ q: S.lab, h: location.hash, t: document.querySelector(".labf h2")?.textContent, f: document.activeElement?.dataset?.fk })); if (JSON.stringify(lb.q.y) !== '[["bench:tb4",2],["price:blended",1]]' || !lb.h.startsWith("#lab/build/y=") || !lb.t.includes("合成スコア") || lb.f !== "w+0") fail(`${theme} lab`, "項目の選択が図・URL・フォーカスに反映されない " + JSON.stringify(lb));
      await page.click("#labAdd"); await page.fill('[data-fk="cv0"]', "2"); await page.press('[data-fk="cv0"]', "Enter"); await page.waitForTimeout(60);
      checks++; if (!(await page.evaluate(() => Lab.run().pool.length && Lab.run().pool.every(m => m.blended <= 2)))) fail(`${theme} lab`, "条件の絞り込みが効かない");
      await page.click("#labSave"); await page.click('[data-ps="2"]'); await page.click(".menu summary"); await page.click('[data-sv="0"]'); checks++; if (await page.evaluate(() => S.lab.c.length !== 1 || S.lab.y.length !== 2)) fail(`${theme} lab`, "保存した図が元どおり開かない");
      for (const [k, ext] of [["csv", ".csv"], ["png", ".png"]]) { await page.click("details.menu:last-child summary"); const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 5000 }).catch(() => null), page.click(`[data-ex="${k}"]`)]); checks++; if (!dl?.suggestedFilename().endsWith(ext)) fail(`${theme} lab`, `${k} の書き出しができない`); else if (shotDir) await dl.saveAs(path.join(shotDir, `export-${theme}${ext}`)); }
      await page.evaluate(() => { location.hash = "lab/db"; }); await page.waitForTimeout(80); await page.click('[data-b="tb4"]'); const n0 = parseInt(await page.textContent("#dbN")); await page.fill("#dbQ", "gemini");
      checks++; if (await page.evaluate(n0 => { const r = [...document.querySelectorAll("#dbW tbody tr")], n = parseInt(document.querySelector("#dbN").textContent); return !(n > 0 && n < n0) || r.some(x => x.cells[3]?.textContent !== "TB 4.0"); }, n0)) fail(`${theme} db`, "データベースの絞り込み・検索が効かない");
      await page.evaluate(() => { S.db = { bench: null, text: "", key: "released", dir: -1, page: 0, sel: null }; S.f.legacy = true; render(); }); await page.click("#dbNext"); checks++; if (!(await page.textContent("#dbPg")).startsWith("2 /")) fail(`${theme} db`, "ページ送りが効かない");
      await page.evaluate(() => { S.f.legacy = false; S.lab = null; S.labSaved = []; persistF(); store.del("lab"); store.del("labSaved"); location.hash = "overview"; }); await page.waitForTimeout(80);
      // 取り込み（マージ）
      checks++;
      const before = await page.evaluate(() => S.D.models.length);
      const merged = await page.evaluate(() => ingest({ meta: { asOf: "2026-10-05" }, models: [{ id: "test-x", name: "Test X", provider: "openai", released: "2026-10-01", price: { input: 1, output: 2 }, scores: { tb4: 99 } }] }, "merge", "local") && S.D.models.length);
      if (merged !== before + 1) fail(`${theme} import`, "マージ取り込み件数が想定外: " + merged);
      const bad = await page.evaluate(() => ingest({ models: [] }, "replace", "local"));
      checks++; if (bad) fail(`${theme} import`, "不正データを受け入れてしまう");
    }
    checks++; if (errors.length) fail(`${theme} ${w}x${h}`, "JSエラー → " + [...new Set(errors)].join(" | "));
    await page.close();
  }
}));
await browser.close();
console.log(`\n${checks} checks, ${failures.length} failures`);
failures.forEach(f => console.log("  ✕ " + f));
process.exit(failures.length ? 1 : 0);
