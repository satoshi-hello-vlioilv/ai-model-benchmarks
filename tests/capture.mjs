// 画面キャプチャ：UI/UX評価用に全画面のスクリーンショットを撮る
// 使い方: node tests/capture.mjs <出力ディレクトリ> [--hover]
import { chromium } from "playwright";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import fs from "node:fs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const url = pathToFileURL(path.join(root, "index.html")).href;
const out = process.argv[2] || "shots";
fs.mkdirSync(out, { recursive: true });
const ROUTES = ["overview", "models/matrix", "models/profile", "models/reputation", "compare", "bench/index", "bench/agentic", "bench/reason", "bench/work", "bench/computer", "bench/heat", "guide/map", "guide/detail", "cost", "speed", "table", "lab/build", "lab/db", "future/roadmap", "future/diffusion", "future/capability", "future/infra", "future/frontier", "future/safety", "history/timeline", "history/growth", "data", "news/recent", "news/leak", "news/archive", "data/versions"];
const SETS = [["light", 1728, 1152], ["light", 1536, 864], ["dark", 1728, 1152]];
const LAB_STATES = {
  mix: { y: "bench:tb4*7,bench:deepswe*2,price:blended*3", x: "model", p: 1, l: 0 },
  group: { y: "bench:aa_index*1", x: "provider", l: 0 },
  few: { y: "bench:gpqa*1", x: "quarter", l: 1 },
  trend: { y: "bench:aa_index*1", x: "spec:date", s: "open", l: 0 },
  side: { y: "bench:aa_index*1,bench:gdpval*1,price:blended*1,spec:speed*1", x: "provider", m: "side", l: 1 },
  zero: { y: "bench:swepro*1,bench:gdpval*1", x: "model", c: "price:blended~le~5", l: 0 },
};
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
await Promise.all(SETS.map(async ([theme, w, h]) => {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  await page.addInitScript(t => { try { localStorage.clear(); localStorage.setItem("aimb.theme", JSON.stringify(t)); } catch {} }, theme);
  await page.goto(url);
  for (const r of ROUTES) {
    await page.evaluate(x => { location.hash = x; }, r);
    await page.waitForTimeout(120);
    await page.screenshot({ path: path.join(out, `${theme}-${w}-${r.replace("/", "_")}.png`) });
  }
  if (theme === "light" && w === 1728) {
    // 操作状態：ツールチップとモデル詳細ドロワー
    await page.evaluate(() => { location.hash = "bench/agentic"; }); await page.waitForTimeout(120);
    await page.waitForTimeout(250);   // 再描画（レイアウト確定後）を待ってから、画面上の座標を取得する
    const b = await page.evaluate(() => { const el = [...document.querySelectorAll("#view svg g[data-t] .mk")].find(e => e.getBoundingClientRect().width > 20); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; }); if (!b) console.warn("tooltip target not found"); if (b) { await page.mouse.move(b.x + b.width * 0.6, b.y + b.height / 2); await page.waitForTimeout(150); await page.screenshot({ path: path.join(out, `state-tooltip.png`) }); }
    await page.evaluate(() => { location.hash = "overview"; }); await page.waitForTimeout(120);
    await page.click(".kpi .k-m"); await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(out, `state-drawer.png`) });
  }
  // 集計・グラフ：代表的な組み合わせ（合成・群・推移・並列・0件）
  for (const [n, q] of Object.entries(LAB_STATES)) {
    await page.evaluate(x => { location.hash = "lab/build/" + new URLSearchParams(x); }, q); await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(out, `${theme}-${w}-lab_${n}.png`) });
  }
  await page.close();
}));
await browser.close();
console.log("saved to", out);
