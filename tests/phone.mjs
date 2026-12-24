// スマートフォン表示の自動検査：画面サイズ × 全画面 × テーマで、読めるか・押せるか・はみ出さないかを確かめる
// 使い方: node tests/phone.mjs [--verbose] [--shots <dir>]
// 検査: ページの横はみ出し／縦の長さ／固定部の高さ／文字の実寸／省略・切れ・重なり／押せる所の大きさ／入力欄の文字（iOSの自動拡大）／タップで値／シートの開閉と「戻る」
import { chromium } from "playwright";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import fs from "node:fs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const url = pathToFileURL(path.join(root, "index.html")).href, verbose = process.argv.includes("--verbose");
const shots = process.argv.includes("--shots") ? process.argv[process.argv.indexOf("--shots") + 1] : null;
if (shots) fs.mkdirSync(shots, { recursive: true });
const ROUTES = ["overview", "compare", "bench/index", "bench/agentic", "bench/reason", "bench/work", "bench/computer", "bench/heat", "models/matrix", "models/profile", "models/reputation", "guide/map", "guide/detail", "cost", "speed", "table", "lab/build", "lab/db", "future/roadmap", "future/diffusion", "future/capability", "future/infra", "future/frontier", "future/safety", "history/timeline", "history/growth", "news/recent", "news/leak", "news/archive", "data", "data/versions"];
const SETS = [["light", 390, 844], ["dark", 390, 844], ["light", 360, 800], ["light", 844, 390]];
const LIMIT = { overview: 4, default: 6 };   // 縦の長さの上限（画面何枚分か。縦向きのみ）

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const bad = [], sizes = [];
const probe = ([max, W]) => {
  const out = [], add = (k, m) => out.push([k, m]), H = innerHeight, de = document.documentElement;
  const vis = el => { const r = el.getBoundingClientRect(), cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && !el.closest(".sheet:not(.on), .drawer:not(.on), .tip, .toast, #rail:not(.on), details:not([open]) > :not(summary)"); };
  const name = el => (el.getAttribute("aria-label") || el.textContent || el.className?.baseVal || el.className || el.tagName).toString().trim().replace(/\s+/g, " ").slice(0, 28);
  if (de.scrollWidth > W) add("page-x", `${de.scrollWidth}>${W}`);
  if (max && de.scrollHeight > H * max) add("too-long", `${(de.scrollHeight / H).toFixed(1)}画面分`);
  const bar = document.querySelector(".top").getBoundingClientRect().height, dock = document.querySelector("#dock").getBoundingClientRect().height;
  if (bar > 57 || (W > H && bar + dock > H * 0.25 + 1)) add("chrome", `固定部 ${bar}+${dock}`);
  const inScroll = el => { for (let e = el.parentElement; e && e.id !== "view"; e = e.parentElement) if (e.scrollWidth > e.clientWidth + 2 && /auto|scroll/.test(getComputedStyle(e).overflowX)) return true; return false; };
  document.querySelectorAll("#view *, .subbar *, .top *, #dock *").forEach(el => {
    if (!vis(el)) return; const cs = getComputedStyle(el), r = el.getBoundingClientRect(), svg = el.closest("svg");
    const own = [...el.childNodes].filter(n => n.nodeType === 3 && n.textContent.trim().length > 1);
    if (own.length) {
      const z = svg ? el.getScreenCTM?.()?.a || 1 : el.currentCSSZoom || 1, px = parseFloat(cs.fontSize) * (svg ? z / (devicePixelRatio ? 1 : 1) : 1);
      const real = svg ? px : parseFloat(cs.fontSize) * z; if (real < 10.95) add("small", `${real.toFixed(1)}px "${name(el)}"`);
      if (el.textContent.trim().endsWith("…") && el.textContent.trim().length > 1) add("ellipsis", name(el));
      if (!svg && !inScroll(el)) own.forEach(n => { const g = document.createRange(); g.selectNodeContents(n); for (const q of g.getClientRects()) if (q.right > W + 1 || q.left < -1) { add("off-screen", name(el)); break; } });
      if (!svg && cs.overflowX === "hidden" && el.scrollWidth > el.clientWidth + 2) add("clip", name(el));
    }
    if (el.matches("input:not([type=checkbox]):not([type=radio]):not([type=range]), select") && parseFloat(cs.fontSize) * (el.currentCSSZoom || 1) < 15.9) add("input-zoom", `${(parseFloat(cs.fontSize) * (el.currentCSSZoom || 1)).toFixed(1)}px ${name(el)}`);
    if (el.matches("button:not(:disabled), select, summary, .btn") && r.height < 32) add("tap", `${r.width.toFixed(0)}×${r.height.toFixed(0)} "${name(el)}"`);
  });
  // 1つの行・枠の中で、隣り合う文字どうしが重ならない
  const tx = [...document.querySelectorAll("#view .card *, .subbar *")].filter(el => vis(el) && !el.closest("svg, .lane, .lanew") && [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()));
  const by = new Map(); tx.forEach(el => { const c = el.closest("tr, button, .rep-row, .nrow, .vrow, .rec, .kpi, .card-h, .tier, .li, .wbr") || el.closest(".card"); (by.get(c) || by.set(c, []).get(c)).push(el); });
  by.forEach(els => { const rs = els.flatMap(el => [...el.childNodes].filter(n => n.nodeType === 3 && n.textContent.trim()).flatMap(n => { const g = document.createRange(); g.selectNodeContents(n); return [...g.getClientRects()].map(q => ({ el, q })); }));
    for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) { const a = rs[i], b = rs[j]; if (a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el)) continue; const ox = Math.min(a.q.right, b.q.right) - Math.max(a.q.left, b.q.left), oy = Math.min(a.q.bottom, b.q.bottom) - Math.max(a.q.top, b.q.top); if (ox > 2 && oy > 6) { add("overlap", `"${name(a.el)}" × "${name(b.el)}"`); return; } } });
  document.querySelectorAll("#view .chart svg").forEach(sv => { const rs = [...sv.querySelectorAll("text")].filter(t => vis(t) && !(sv.querySelector(".stick") && !t.closest(".stick") && t.getBoundingClientRect().left < sv.parentElement.getBoundingClientRect().left + 90)).map(t => [t, t.getBoundingClientRect()]), box = sv.getBoundingClientRect();
    rs.forEach(([t, q]) => { if (q.right > box.right + 2 || q.left < box.left - 2) add("svg-clip", name(t)); });
    for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) { const a = rs[i][1], b = rs[j][1]; if (rs[i][0].closest(".stick") && !rs[j][0].closest(".stick") || rs[j][0].closest(".stick") && !rs[i][0].closest(".stick")) continue; if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 4) add("svg-overlap", `"${name(rs[i][0])}" × "${name(rs[j][0])}"`); } });
  // カードの中身がカードの下端を越えない／縦に送る枠を画面の中に作らない／カード内に大きな空白を残さない
  document.querySelectorAll("#view .card").forEach(c => { if (!vis(c)) return; const q = c.getBoundingClientRect(), z = c.currentCSSZoom || 1, bs = [...c.querySelectorAll("*")].filter(e => (vis(e) || e.matches("line")) && !e.parentElement.closest("pre") && (e.closest("svg") ? e.matches("text, rect, circle, line") : e.matches("pre") || e.children.length === 0)).map(e => e.getBoundingClientRect()).sort((a, b) => a.top - b.top);
    const low = Math.max(...bs.map(b => b.bottom)); if (low > q.bottom + 2) add("card-overflow", `${name(c)} ${Math.round(low - q.bottom)}px`);
    let y = q.top; for (const b of [...bs.map(b => [b.top, b.bottom]), [q.bottom, q.bottom]]) { if (b[0] - y > 80 * z) { add("gap", `${name(c)} ${Math.round(b[0] - y)}px`); break; } y = Math.max(y, b[1]); } });
  document.querySelectorAll("#view *").forEach(e => { if (vis(e) && !e.closest(".sheet, pre") && /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 3) add("nested-scroll", `${e.id || e.className} ${e.scrollHeight}>${e.clientHeight}`); });
  document.querySelectorAll("#view a").forEach(a => { if (vis(a) && a.getBoundingClientRect().height < 30) add("tap", `リンク ${Math.round(a.getBoundingClientRect().height)}px "${name(a)}"`); });
  document.querySelectorAll("#view .chart.wide").forEach(w => { const x = w.querySelector(".stick rect")?.getBoundingClientRect().right; if (x) w.querySelectorAll("text").forEach(t => { const b = t.getBoundingClientRect(); if (!t.closest(".stick") && getComputedStyle(t).visibility !== "hidden" && b.left < x - 2 && b.right > x + 2) add("cut-label", name(t)); }); });
  // 図の値が点に触れない／選択欄の文字が収まる
  document.querySelectorAll("#view .chart svg").forEach(sv => { const cs = [...sv.querySelectorAll("circle:not(.hit)")].filter(vis).map(c => c.getBoundingClientRect()); sv.querySelectorAll("text.vl").forEach(t => { const b = t.getBoundingClientRect(); if (vis(t) && cs.some(c => Math.min(b.right, c.right) - Math.max(b.left, c.left) > -2 && Math.min(b.bottom, c.bottom) - Math.max(b.top, c.top) > 3)) add("value-on-dot", name(t)); }); });
  const cx = document.createElement("canvas").getContext("2d");
  document.querySelectorAll("#view select").forEach(e => { if (!vis(e)) return; const c = getComputedStyle(e), z = e.currentCSSZoom || 1; cx.font = `${c.fontWeight} ${c.fontSize} ${c.fontFamily}`; const need = cx.measureText(e.selectedOptions[0]?.textContent || "").width + parseFloat(c.paddingLeft) + 20; if (need > e.offsetWidth + 1) add("select-cut", `${Math.round(need)}>${e.offsetWidth} ${e.selectedOptions[0].textContent}`); });
  if (/カーソル|クリック|ホバー/.test(document.querySelector("#view").innerText + document.querySelector(".subbar").innerText)) add("wording", (document.querySelector("#view").innerText.match(/.{0,10}(カーソル|クリック|ホバー).{0,6}/) || [""])[0]);
  return { out, len: de.scrollHeight / H };
};
await Promise.all(SETS.map(async ([theme, w, h]) => {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true, deviceScaleFactor: shots ? 2 : 1 }), page = await ctx.newPage(), id = `${theme} ${w}x${h}`;
  page.setDefaultTimeout(4000);
  page.on("pageerror", e => bad.push([id, "error", e.message]));
  await page.addInitScript(t => { try { localStorage.clear(); localStorage.setItem("aimb.theme", JSON.stringify(t)); } catch {} }, theme);
  await page.goto(url);
  const chk = (ok, m) => { if (!ok) bad.push([id, "action", m]); };
  for (const r of ROUTES) {
    await page.evaluate(x => { location.hash = x; scrollTo(0, 0); }, r); await page.waitForTimeout(110);
    const v = await page.evaluate(probe, [h > w ? LIMIT[r] || LIMIT.default : 0, w]); sizes.push([id, r, v.len]);
    v.out.forEach(([k, m]) => bad.push([`${id} #${r}`, k, m]));
    if (shots) { await page.screenshot({ path: path.join(shots, `${theme}-${w}-${r.replace("/", "_")}.png`), fullPage: true }); }
  }
  // 操作：シートの開閉（ボタン・戻る・背景）、選ぶ、タップで値、続きを表示
  const nav = async r => { await page.evaluate(x => { location.hash = x; scrollTo(0, 0); }, r); await page.waitForTimeout(120); };
  const on = sel => page.evaluate(q => !!document.querySelector(q)?.classList.contains("on"), sel);
  const snap = async n => { if (shots) await page.screenshot({ path: path.join(shots, `${theme}-${w}-state_${n}.png`) }); };
  try {
  await nav("overview"); await page.tap("#dock button:last-child"); await page.waitForTimeout(320); await snap("menu");
  chk(await page.evaluate(() => { const r = document.querySelector("#rail").getBoundingClientRect(); return r.top >= innerHeight * 0.09 && r.top < innerHeight - 50; }), "メニューが高さ90%以内で開く");
  // 動きの長さは負荷で変わるため、固定時間でなく「閉じた状態になったか」を待つ（画面が概要のままであることも確かめる）
  await page.goBack(); chk(await page.waitForFunction(() => { const r = document.querySelector("#rail"); return location.hash.includes("overview") && (r.getBoundingClientRect().top >= innerHeight - 1 || getComputedStyle(r).visibility === "hidden"); }, null, { timeout: 3000 }).then(() => true, () => false), "「戻る」でメニューだけが閉じる");
  await page.tap("#filterBtn"); await page.waitForTimeout(320); await snap("filter"); await page.goBack(); await page.waitForTimeout(300);
  await nav("compare"); await page.tap(".pickbar"); await page.waitForTimeout(320); chk(await on("#view .sheet.choose"), "比較：選ぶ一覧が開く"); await snap("pick");
  const cnt = () => page.locator("#view [data-pick]:checked").count(), open = async m => chk(await on("#view .sheet.choose") && !(await on("#drawer")), m);
  await page.locator(".pick label").nth(5).click({ position: { x: 90, y: 20 }, force: true }); chk(await cnt() === 4, "上限の4件を超えない"); await open("上限時に押しても一覧は開いたまま"); await snap("limit");
  await page.locator(".pick label .mname").nth(1).click(); await page.waitForTimeout(120); chk(await cnt() === 3, "名前を押すと選択が外れる"); await open("名前を押しても一覧は開いたまま");
  await page.locator(".pick label").nth(5).scrollIntoViewIfNeeded(); const bx = await page.locator(".pick label").nth(5).boundingBox(); await page.touchscreen.tap(bx.x + bx.width - 90, bx.y + bx.height / 2); await page.waitForTimeout(120); chk(await cnt() === 4, "行の右側を押すと選択される"); await open("行を押しても一覧は開いたまま");
  await page.locator(".pick .more").first().tap(); await page.waitForTimeout(320); chk(await on("#drawer"), "詳細が開く"); await snap("detail"); await page.goBack(); await page.waitForTimeout(320); chk(await on("#view .sheet.choose") && !(await on("#drawer")), "詳細から戻ると選ぶ一覧に戻る");
  await page.goBack(); await page.waitForTimeout(300); chk(!(await on("#view .sheet.choose")), "比較：戻るで閉じる");
  await nav("news/recent"); await page.tap("#nlist .nrow:nth-of-type(2)"); await page.waitForTimeout(320); chk(await on("#view .sheet.detail"), "ニュース：行を押すと詳細"); await snap("news");
  const lay = await page.evaluate(() => { const s = document.querySelector("#view .sheet.detail"); return { h: s.getBoundingClientRect().height / innerHeight, x: s.scrollWidth - s.clientWidth }; }); chk(lay.h <= 0.91, `詳細シートの高さ ${lay.h}`); chk(lay.x <= 1, `詳細シートの横はみ出し ${lay.x}`);
  await page.goBack(); await page.waitForTimeout(300); chk(!(await on("#view .sheet.detail")), "ニュース：戻るで閉じる");
  await nav("news/archive"); const n0 = await page.locator("#nlist .nrow").count(); await page.tap(".mbtn"); await page.waitForTimeout(150); chk(await page.locator("#nlist .nrow").count() > n0, "「続きを表示」で行が増える");
  await nav("table"); await page.tap(".mbtn"); await page.waitForTimeout(150); await page.evaluate(() => scrollTo(0, document.querySelector("#tblWrap").getBoundingClientRect().top + scrollY + 200)); await page.waitForTimeout(150);
  chk(await page.evaluate(() => { const w = document.querySelector("#tblWrap"), t = document.querySelector(".top").getBoundingClientRect().bottom, h = w.querySelector("th").getBoundingClientRect(); return w.scrollHeight <= w.clientHeight + 3 && Math.abs(h.top - t) < 3; }), "仕様一覧：縦はページで送り、見出し行が上部に残る"); await snap("tablehead");
  await nav("cost"); await page.tap("#view .chart svg g[data-t]"); await page.waitForTimeout(150); chk(await page.evaluate(() => document.querySelector(".tip")?.classList.contains("on") || !!document.querySelector(".readout.on, .card-h .readout:not(:empty)")), "図の点を押すと値が出る"); await snap("tip");
  // 横に送って止まったとき、列の途中（数字の頭が切れた状態）で固定列に隠れない
  for (const [r, id] of [["table", "#tblWrap"], ["lab/db", "#dbW"]]) { await nav(r); chk(await page.evaluate(async id => { const w = document.querySelector(id); for (const x of [40, 95, 150]) { w.scrollLeft = x; await new Promise(f => setTimeout(f, 200)); const [a, ...cs] = [...w.querySelectorAll("thead tr:last-child th")].map(e => e.getBoundingClientRect()); if (w.scrollLeft + w.clientWidth < w.scrollWidth - 2 && cs.some(c => c.left < a.right - 3 && c.right > a.right + 3)) return false; } w.scrollLeft = 0; return true; }, id), `${r}：横に送ると列の区切りで止まる`); }
  await page.locator('#dbW tr[data-i="3"] td:nth-child(3)').tap(); await page.waitForTimeout(150); chk(await page.evaluate(() => { const n = document.querySelector("#dbW .nr"), t = document.querySelector('#dbW tr[data-i="3"]'); return n && t.nextElementSibling === n && n.getBoundingClientRect().top < innerHeight; }), "データベース：押した行の直下に注記が出る"); await snap("dbnote");
  await nav("lab/build"); await page.tap("#view .pickbar"); await page.waitForTimeout(320); chk(await on("#view .sheet.choose"), "集計：条件が開く"); await snap("lab");
  await page.tap('#view .sheet.choose [data-y]:not([aria-pressed="true"]):not(:disabled)'); await page.waitForTimeout(200); chk(await on("#view .sheet.choose"), "集計：値を選んでも条件は開いたまま");
  } catch (e) { chk(false, "操作できない：" + e.message.split("\n").filter(l => /Timeout|waiting for|intercepts/.test(l)).slice(0, 3).join(" ")); }
  await ctx.close();
}));
await browser.close();
const kinds = {}; bad.forEach(([, k]) => { kinds[k] = (kinds[k] || 0) + 1; });
if (verbose) bad.forEach(b => console.log(b.join(" | ")));
console.log(`検査 ${SETS.length} 組 × ${ROUTES.length} 画面＋操作。違反 ${bad.length} 件`, kinds);
console.log("長い画面：", sizes.filter(x => x[0] === "light 390x844").sort((a, b) => b[2] - a[2]).slice(0, 6).map(x => `${x[1]} ${x[2].toFixed(1)}`).join("、"));
process.exit(bad.length ? 1 : 0);
