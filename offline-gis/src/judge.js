// 地点がどの区域に入るかの判定。結果は、該当・境界付近・重複・該当なし・座標不明の5つに分ける。
export const STATES = ['該当', '境界付近', '重複', '該当なし', '座標不明'];

/** 判定しやすい形（区域ごとの範囲と、辺の座標の並び）にしておく */
export function prepare(zones) {
  return zones.map(({ name, polygons }) => {
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    const parts = polygons.map((rings) => rings.map((ring) => {
      const a = new Float64Array(ring.length * 2);
      ring.forEach(([x, y], i) => { a[i * 2] = x; a[i * 2 + 1] = y; box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y); });
      return a;
    }));
    return { name, parts, box };
  });
}

/** その緯度での、緯度1度・経度1度の長さ（m）。GRS80楕円体 */
function metres(lat) {
  const s = Math.sin(lat * Math.PI / 180), w = 1 - 0.0066943800229 * s * s, r = 6378137 * Math.PI / 180;
  return [r * Math.cos(lat * Math.PI / 180) / Math.sqrt(w), r * (1 - 0.0066943800229) / w ** 1.5];
}

/** 1つの地点を判定する。tolerance（m）より境界に近ければ、どちらの区域とも決めずに「境界付近」とする */
export function judge(point, zones, tolerance) {
  if (point.problem) return { state: '座標不明', inside: [], near: [], distance: null, reason: point.problem };
  const { lon, lat } = point, [kx, ky] = metres(lat), limit = tolerance + 0.001; // 0.001m は座標の丸めの分
  const inside = [], near = [];
  let distance = Infinity;
  for (const z of zones) {
    if (lon < z.box[0] - limit / kx || lon > z.box[2] + limit / kx || lat < z.box[1] - limit / ky || lat > z.box[3] + limit / ky) continue;
    let hit = false, best = Infinity;
    for (const rings of z.parts) {
      let odd = false;
      for (const a of rings) {
        let x0 = (a[0] - lon) * kx, y0 = (a[1] - lat) * ky;
        for (let i = 2; i < a.length; i += 2) {
          const x1 = (a[i] - lon) * kx, y1 = (a[i + 1] - lat) * ky, dx = x1 - x0, dy = y1 - y0;
          if ((y0 > 0) !== (y1 > 0) && (x0 * dy - y0 * dx > 0) === (dy > 0)) odd = !odd;
          const l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, -(x0 * dx + y0 * dy) / l)) : 0;
          const px = x0 + t * dx, py = y0 + t * dy, d = px * px + py * py;
          if (d < best) best = d;
          x0 = x1; y0 = y1;
        }
      }
      if (odd) hit = true;
    }
    best = Math.sqrt(best);
    if (hit) inside.push(z.name);
    if (best <= limit) near.push(z.name);
    if (hit || best <= limit) distance = Math.min(distance, best);
  }
  const state = near.length ? '境界付近' : inside.length > 1 ? '重複' : inside.length ? '該当' : '該当なし';
  const reason = near.length ? `境界から${tolerance}m以内。どの区域か確認が必要` : inside.length > 1 ? `${inside.length}つの区域に入る` : inside.length ? '' : 'どの区域にも入らない';
  return { state, inside, near, distance: distance === Infinity ? null : distance, reason };
}

/** 元の表の右に、判定の列を足した表を作る。元の列と値は変えない */
export function resultRows(layer, results, note) {
  const extra = ['判定', '区域名', '入る区域の数', '境界まで(m)', '境界付近の区域', '確認すること', '判定に使った緯度', '判定に使った経度', '判定の条件'];
  const width = Math.max(layer.headers.length, ...layer.rows.map((r) => r.length));
  const pad = (r) => [...r, ...Array(width - r.length).fill('')];
  return [[...pad(layer.headers), ...extra], ...layer.rows.map((row, i) => {
    const r = results[i], p = layer.points[i];
    return [...pad(row), r.state, r.inside.join('／'), r.state === '座標不明' ? '' : r.inside.length, r.distance === null ? '' : r.distance.toFixed(1), r.near.join('／'), r.reason, p.problem ? '' : p.lat.toFixed(8), p.problem ? '' : p.lon.toFixed(8), note];
  })];
}
