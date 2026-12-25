// 印刷用のページを組み立てる。寸法は Word・Excel と同じ値（ledger.js）を使う。
import { fit } from '../src/xml.js';
import { diagramTitle, infoLines, LEDGER, ledgerRows, photoBox } from '../src/ledger.js';
import { FONT, svgBody } from '../src/svg.js';

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const size = (e, w, h) => { if (w) e.style.width = `${w}mm`; if (h) e.style.height = `${h}mm`; };

export async function buildPrint(root, project, layouts, images) {
  root.replaceChildren();
  const info = infoLines(project.info);
  if (project.output.target !== 'ledger') {
    for (const { sheet, layout } of layouts) {
      const s = el('section', `diagram ${sheet.orient}`);
      s.append(el('h2', '', diagramTitle(project, sheet)), ...info.map((t) => el('p', '', t)));
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', `0 0 ${layout.w} ${layout.h}`);
      svg.setAttribute('font-family', FONT);
      size(svg, layout.w, layout.h);
      svg.innerHTML = svgBody(layout, (id) => images.get(id).url);
      const figure = el('div', 'figure');
      figure.append(svg);
      s.append(figure);
      root.append(s);
    }
  }
  if (project.output.target !== 'diagram') {
    const d = LEDGER[project.output.perPage];
    const bx = photoBox(d);
    for (let i = 0; i < project.photos.length; i += project.output.perPage) {
      const s = el('section', 'ledger');
      s.append(el('h2', '', '写真台帳'), ...info.map((t) => el('p', '', t)));
      for (const f of project.photos.slice(i, i + project.output.perPage)) {
        const t = el('table');
        size(t, d.photo + d.label + d.value);
        const cols = el('colgroup');
        for (const w of [d.photo, d.label, d.value]) { const c = el('col'); size(c, w); cols.append(c); }
        t.append(cols);
        const rows = ledgerRows(project, f, d);
        rows.forEach((r, k) => {
          const tr = el('tr');
          size(tr, 0, r.h);
          if (k === 0) {
            const td = el('td', 'photo');
            td.rowSpan = rows.length;
            const img = new Image();
            const im = images.get(f.imageId);
            const z = fit(im.w, im.h, bx.w, bx.h);
            img.src = im.url;
            size(img, z.w, z.h);
            td.append(img);
            tr.append(td);
          }
          tr.append(el('td', 'label', r.label), el('td', r.key === 'no' ? 'no' : '', r.text));
          t.append(tr);
        });
        s.append(t);
      }
      root.append(s);
    }
  }
  await Promise.all([...root.querySelectorAll('img')].map((i) => i.decode().catch(() => {})));
}
