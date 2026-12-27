// 同梱する部品の権利表示を集める共通の処理（build.mjs と licenses.mjs で使う。公開しない）。
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const LICENSES = fileURLToPath(new URL('../licenses/', import.meta.url));
export const isLicense = (f) => /^(licen[cs]e|copying|notice|third_party)/i.test(f);
const LINE = '='.repeat(72);
const squash = (s) => s.replace(/[\s*/]+/g, ' ').trim();

// 配布物に全文のない部品は、上流から取った licenses/extra/ の文を使う。どちらもなければ止める
export async function fullText(name, texts) {
  const file = path.join(LICENSES, 'extra', `${name.startsWith('@pdfme/') ? '@pdfme' : name.replace('/', '__')}.txt`);
  const all = texts.length ? texts : existsSync(file) ? [await readFile(file, 'utf8')] : [];
  if (!all.length) throw new Error(`${name}: ライセンスの全文がありません。licenses/extra/ に追加してください。`);
  return all.map((t) => t.replace(/\r/g, '').trim()).join('\n\n');
}

// ファイルの中身と、ソースマップにある元のソース。公開時に消されたコメントも見るため
export async function sourcesOf(file) {
  const out = [await readFile(file, 'utf8')];
  if (existsSync(`${file}.map`)) {
    const map = JSON.parse(await readFile(`${file}.map`, 'utf8'));
    map.sources.forEach((s, i) => { if (!s.includes('node_modules/') && map.sourcesContent?.[i]) out.push(map.sourcesContent[i]); });
  }
  return out;
}

// ソースのコメントにある著作権表示。package.json の表示には出ない、別の権利者の部分を拾うため
export function copyrights(sources) {
  const found = new Map();
  for (const code of sources) {
    for (const [block] of code.matchAll(/\/\*[\s\S]*?\*\/|(?:^[ \t]*\/\/[^\n]*\n)+/gm)) {
      if (/copyright\s*(\(c\)|©|\d{4}|[A-Z])/i.test(block) && /\(c\)|©|\d{4}/i.test(block)) found.set(squash(block), block.replace(/^[ \t]+/gm, ' ').trim());
    }
  }
  return [...found.values()];
}

// 同じ文は1回だけ載せ、対象の部品を並べる
export function format(entries) {
  const groups = new Map();
  for (const e of entries) {
    const known = squash(e.text);
    const extra = e.copyrights.filter((c) => !known.includes(squash(c)));
    const body = [e.text, ...(extra.length ? [`--- ソースの中の著作権表示 ---\n${extra.join('\n\n')}`] : [])].join('\n\n');
    groups.set(body, [...(groups.get(body) ?? []), `${e.name} ${e.version}（${e.license}）`]);
  }
  return [...groups].map(([body, names]) => `${LINE}\n${[...new Set(names)].join('\n')}\n${LINE}\n${body}\n`).join('\n');
}
