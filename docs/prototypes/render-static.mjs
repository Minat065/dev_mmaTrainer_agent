// today.html を jsdom で動かし、代表的な状態の描画結果を today-static.html に書き出す。
// 目的は 2 つ。描画がスクリプトの失敗で止まっていないことを示すこと。スクリプトが動かない場所でも見られる静的な写しを作ること。
//
// 使い方（リポジトリのルートで）:
//   cd app && npm install --no-save jsdom && cd ..
//   node docs/prototypes/render-static.mjs
// jsdom は app/node_modules に入るが、package.json には記録しない（--no-save）。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const { JSDOM } = await import(path.join(root, 'app', 'node_modules', 'jsdom', 'lib', 'api.js'));

const source = fs.readFileSync(path.join(here, 'today.html'), 'utf8');
const exampleFile = JSON.parse(fs.readFileSync(path.join(here, 'day.example.json'), 'utf8'));

function load() {
  const errors = [];
  const dom = new JSDOM(source, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'about:srcdoc' });
  dom.window.addEventListener('error', (e) => errors.push(String((e.error && e.error.stack) || e.message)));
  return { dom, errors, doc: dom.window.document };
}

function click(doc, selector, text) {
  const node = [...doc.querySelectorAll(selector)].find((n) => !text || n.textContent.trim() === text);
  if (!node) throw new Error(`見つからない: ${selector} ${text ?? ''}`);
  node.click();
  return node;
}
function setValue(doc, selector, value) {
  const input = doc.querySelector(selector);
  if (!input) throw new Error(`見つからない: ${selector}`);
  input.value = value;
  input.dispatchEvent(new input.ownerDocument.defaultView.Event('change', { bubbles: true }));
}
function fillMorning(doc, condition) {
  const panel = [...doc.querySelectorAll('.panel')].find((p) => p.querySelector('h2')?.textContent === '朝の記録を入れる');
  if (!panel) throw new Error('朝の記録の面が無い');
  const nums = panel.querySelectorAll('input[type=number]');
  setValue(doc, `#${ensureId(nums[0])}`, '7');
  click(panel, '.chips button', condition);
  click(panel, '.chips button', '予定どおり');
  click(panel, 'button.primary', '保存');
}
let idSeq = 0;
function ensureId(node) { if (!node.id) node.id = `auto-${idSeq++}`; return node.id; }

const scenarios = [
  { title: '1. A 一覧。06:10、起床直後。朝の記録はまだ', run(doc) { setValue(doc, '#clock', '06:10'); } },
  { title: '2. A 一覧。15:00、朝の記録を「問題なし」で保存した後。昼と朝食に済み印', run(doc) {
      setValue(doc, '#clock', '15:00'); fillMorning(doc, '問題なし');
      click(doc, 'li.item input[type=checkbox]');
      [...doc.querySelectorAll('li.item input[type=checkbox]')][1].click();
    } },
  { title: '3. A 一覧。体調を「関節の警告」で保存した後（ゲート: 縮小）', run(doc) { setValue(doc, '#clock', '07:00'); fillMorning(doc, '関節の警告'); } },
  { title: '4. B 次の 1 項目。15:00、朝の記録済み', run(doc) { setValue(doc, '#clock', '15:00'); fillMorning(doc, '問題なし'); click(doc, '#switcher button', 'B 次の 1 項目'); } },
  { title: '5. B 次の 1 項目。練習の項目まで進めたところ', run(doc) {
      setValue(doc, '#clock', '15:00'); fillMorning(doc, '問題なし'); click(doc, '#switcher button', 'B 次の 1 項目');
      click(doc, '.nav button', '次へ');
    } },
  { title: '6. 夕の記録を開いたところ（済み印から埋まる）', run(doc) {
      setValue(doc, '#clock', '21:00'); fillMorning(doc, '問題なし');
      const boxes = [...doc.querySelectorAll('li.item input[type=checkbox]')];
      boxes[0].click(); boxes[1].click(); boxes[3].click();
      click(doc, '#dock button', '夕の記録を入れる（済み 3）');
    } },
  { title: '7. 決めることを開いたところ（調達リストに同意するか）', run(doc) { setValue(doc, '#clock', '15:00'); fillMorning(doc, '問題なし'); click(doc, '#dock button', '決めること 1 件'); } },
  { title: '8. 計画未着', run(doc) { click(doc, '#switcher button', '計画未着'); } },
];

const shots = [];
const report = [];
for (const s of scenarios) {
  const { doc, errors } = load();
  s.run(doc);
  const main = doc.getElementById('main');
  const text = main.textContent.replace(/\s+/g, ' ').trim();
  if (errors.length || main.querySelector('.error') || text.length === 0) {
    report.push(`NG ${s.title}\n  errors: ${errors.join(' | ') || 'none'}\n  main: ${text.slice(0, 200)}`);
  } else {
    report.push(`OK ${s.title}\n  ヘッダー: ${doc.getElementById('date-label').textContent} / ${doc.getElementById('gate').textContent}\n  本文の先頭: ${text.slice(0, 120)}…\n  下部: ${doc.getElementById('dock').textContent.trim()}`);
  }
  // 入力の現在値を属性に写し、静的な写しでも見えるようにする。
  for (const input of doc.querySelectorAll('input')) {
    if (input.type === 'checkbox') { if (input.checked) input.setAttribute('checked', ''); else input.removeAttribute('checked'); }
    else if (input.value) input.setAttribute('value', input.value);
  }
  for (const b of doc.querySelectorAll('button')) b.setAttribute('disabled', '');
  shots.push({ title: s.title, html: doc.getElementById('frame').outerHTML });
}

const embedded = JSON.parse(doc0().getElementById('day-json').textContent);
function doc0() { return load().doc; }
const sameData = JSON.stringify(embedded) === JSON.stringify(exampleFile);
report.push(`埋め込みデータと day.example.json の一致: ${sameData ? 'OK' : 'NG'}`);

const css = source.match(/<style>([\s\S]*?)<\/style>/)[1];
const out = `<!doctype html>
<!-- render-static.mjs が today.html から生成した静的な写し。手で編集しない。スクリプトは含まない。 -->
<html lang="ja"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="color-scheme" content="light dark" /><title>今日（試作）の写し</title>
<style>${css}
  body { background: var(--page); padding: 12px; }
  .shots { display: flex; flex-wrap: wrap; gap: 20px; justify-content: center; }
  .shot h3 { font-size: 14px; color: var(--fg); max-width: 390px; margin: 0 0 6px; }
  .shot .frame { width: 390px; height: 760px; margin: 0; border: 10px solid #1f2937; border-radius: 36px; overflow: hidden; }
  .shot main { overflow: hidden; }
  .shot .frame.scroll main { overflow-y: auto; }
  .intro { max-width: 820px; margin: 0 auto 16px; color: var(--fg); font-size: 14px; }
</style></head><body>
<div class="intro"><p>docs/DOMAIN.md 6.3 の試作 today.html を 8 つの状態で描画した写し。各枠が iPhone の 1 画面（390 × 760）で、枠の下端より下は実機ではスクロールして見る部分。ボタンは押せない。操作できる版は today.html。値は一般的な見本で、特定の選手の値ではない。</p></div>
<div class="shots">
${shots.map((s) => `<div class="shot"><h3>${s.title}</h3>${s.html}</div>`).join('\n')}
</div></body></html>`;
fs.writeFileSync(path.join(here, 'today-static.html'), out);

console.log(report.join('\n'));
console.log(`\n書き出し: docs/prototypes/today-static.html（${shots.length} 枚）`);
if (report.some((r) => r.startsWith('NG'))) process.exit(1);
