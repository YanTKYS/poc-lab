// 架空のサンプル図面・写真を描く（ブラウザの中で動かす）。外部の素材は使わない。
export function rng(seed) { let s = seed; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; }

function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; }
export const toBytes = (c, type, q) => new Promise((r) => { c.toBlob(async (b) => r([...new Uint8Array(await b.arrayBuffer())]), type, q); });

function noise(g, r, x, y, w, h, n, colors) {
  for (let i = 0; i < n; i++) { g.fillStyle = colors[Math.floor(r() * colors.length)]; g.globalAlpha = 0.35; const s = 1 + r() * 4; g.fillRect(x + r() * w, y + r() * h, s, s); }
  g.globalAlpha = 1;
}
function crack(g, r, x, y, len, width) {
  g.strokeStyle = '#1f1d1a'; g.lineJoin = 'round';
  g.beginPath(); g.moveTo(x, y);
  for (let i = 0, cx = x, cy = y; i < 24; i++) { cx += len / 24; cy += (r() - 0.48) * len * 0.07; g.lineTo(cx, cy); }
  g.lineWidth = width; g.stroke();
}
function caption(g, w, h, text) {
  const s = Math.round(Math.min(w, h) * 0.04);
  g.font = `bold ${s}px sans-serif`;
  const t = `架空サンプル ${text}`;
  g.fillStyle = 'rgba(255,255,255,.85)'; g.fillRect(0, h - s * 1.8, g.measureText(t).width + s * 1.4, s * 1.8);
  g.fillStyle = '#111'; g.fillText(t, s * 0.7, h - s * 0.55);
}

export function photo(kind, w, h, seed, text) {
  const [c, g] = canvas(w, h);
  const r = rng(seed);
  const horizon = h * 0.36;
  if (['crack', 'pothole', 'curb', 'street', 'gutter'].includes(kind)) {
    const sky = g.createLinearGradient(0, 0, 0, horizon); sky.addColorStop(0, '#8fbce6'); sky.addColorStop(1, '#e3eef7');
    g.fillStyle = sky; g.fillRect(0, 0, w, horizon);
    for (let i = 0; i < 7; i++) { g.fillStyle = ['#b9aa95', '#a3b1a8', '#c8c1b5', '#97a3b0'][Math.floor(r() * 4)]; const bw = w * (0.1 + r() * 0.12); const bh = horizon * (0.35 + r() * 0.5); g.fillRect(i * w * 0.15, horizon - bh, bw, bh); }
    g.fillStyle = '#7d8f62'; g.fillRect(0, horizon - h * 0.02, w, h);
    g.fillStyle = '#77787a'; g.beginPath(); g.moveTo(w * 0.36, horizon + h * 0.02); g.lineTo(w * 0.64, horizon + h * 0.02); g.lineTo(w * 1.2, h); g.lineTo(-w * 0.2, h); g.fill();
    noise(g, r, 0, horizon + h * 0.05, w, h, 5000, ['#5d5e60', '#929395', '#6b6c6e']);
    g.fillStyle = '#f0efe8'; for (let i = 0; i < 5; i++) { const t = i / 5; const y = horizon + h * 0.05 + (h * 0.6) * t * t; g.fillRect(w * 0.5 - w * 0.008 * (1 + t * 3), y, w * 0.016 * (1 + t * 3), h * 0.05 * (0.4 + t)); }
    if (kind === 'crack') { crack(g, r, w * 0.12, h * 0.72, w * 0.6, w * 0.006); crack(g, r, w * 0.3, h * 0.8, w * 0.35, w * 0.004); }
    if (kind === 'pothole') { g.fillStyle = '#3b352e'; g.beginPath(); g.ellipse(w * 0.4, h * 0.76, w * 0.15, h * 0.07, 0.1, 0, 7); g.fill(); g.fillStyle = '#5c5347'; g.beginPath(); g.ellipse(w * 0.4, h * 0.775, w * 0.12, h * 0.045, 0.1, 0, 7); g.fill(); }
    if (kind === 'curb' || kind === 'gutter') { for (let i = 0; i < 6; i++) { g.fillStyle = i === 3 ? '#8c8579' : '#cfccc4'; g.save(); g.translate(w * (0.68 + i * 0.045), horizon + h * (0.08 + i * 0.1)); if (i === 3) g.rotate(0.25); g.fillRect(0, 0, w * (0.05 + i * 0.012), h * 0.085); g.restore(); } }
    if (kind === 'gutter') { g.fillStyle = '#2f3437'; g.fillRect(w * 0.7, h * 0.74, w * 0.16, h * 0.1); }
  } else {
    g.fillStyle = '#e9e4d8'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#b89f7c'; g.fillRect(0, h * 0.74, w, h * 0.26);
    g.strokeStyle = '#a28a69'; g.lineWidth = 2; for (let i = 0; i < 14; i++) { g.beginPath(); g.moveTo(w * (i / 13), h * 0.74); g.lineTo(w * (i / 13 - 0.5) * 2.4 + w * 0.5, h); g.stroke(); }
    noise(g, r, 0, 0, w, h * 0.74, 1500, ['#ddd6c6', '#f4f0e6']);
    if (kind === 'leak') { for (let i = 0; i < 9; i++) { g.fillStyle = `rgba(126,96,52,${0.1 + r() * 0.14})`; g.beginPath(); g.ellipse(w * (0.45 + r() * 0.12), h * (0.12 + r() * 0.12), w * (0.08 + r() * 0.12), h * (0.05 + r() * 0.08), 0, 0, 7); g.fill(); } }
    if (kind === 'wall') { crack(g, r, w * 0.2, h * 0.35, w * 0.55, w * 0.005); }
    if (kind === 'window' || kind === 'room') { g.fillStyle = '#9ec3dc'; g.fillRect(w * 0.2, h * 0.15, w * 0.6, h * 0.36); g.strokeStyle = '#6b7280'; g.lineWidth = w * 0.012; g.strokeRect(w * 0.2, h * 0.15, w * 0.6, h * 0.36); g.beginPath(); g.moveTo(w * 0.5, h * 0.15); g.lineTo(w * 0.5, h * 0.51); g.stroke(); if (kind === 'window') { g.lineWidth = w * 0.003; g.strokeStyle = '#fff'; for (let i = 0; i < 9; i++) { g.beginPath(); g.moveTo(w * 0.66, h * 0.33); g.lineTo(w * (0.55 + r() * 0.24), h * (0.17 + r() * 0.32)); g.stroke(); } } }
    if (kind === 'door') { g.fillStyle = '#8a6a48'; g.fillRect(w * 0.3, h * 0.14, w * 0.4, h * 0.6); g.fillStyle = '#d8d8d8'; g.fillRect(w * 0.63, h * 0.45, w * 0.035, h * 0.05); g.strokeStyle = '#3a2a1a'; g.lineWidth = w * 0.006; g.beginPath(); g.moveTo(w * 0.3, h * 0.66); g.lineTo(w * 0.52, h * 0.74); g.stroke(); }
    if (kind === 'floor') { g.fillStyle = '#6b5636'; g.fillRect(w * 0.35, h * 0.82, w * 0.25, h * 0.06); }
  }
  caption(g, w, h, text);
  return c;
}

export function roadPlan() {
  const [c, g] = canvas(2650, 1600);
  g.fillStyle = '#fff'; g.fillRect(0, 0, 2650, 1600);
  g.fillStyle = '#eef0e6'; for (const q of [[60, 60, 1080, 560], [1400, 60, 1190, 560], [60, 980, 1080, 560], [1400, 980, 1190, 560]]) g.fillRect(...q);
  g.fillStyle = '#e4e6ea'; g.fillRect(0, 660, 2650, 280); g.fillRect(1180, 0, 180, 1600);
  g.strokeStyle = '#555'; g.lineWidth = 5;
  const line = (...p) => { g.beginPath(); g.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]); g.stroke(); };
  line(0, 660, 1180, 660, 1180, 0); line(1360, 0, 1360, 660, 2650, 660); line(0, 940, 1180, 940, 1180, 1600); line(1360, 1600, 1360, 940, 2650, 940);
  g.setLineDash([50, 35]); g.lineWidth = 4; line(0, 800, 1180, 800); line(1360, 800, 2650, 800); g.setLineDash([]);
  g.font = '44px sans-serif'; g.textAlign = 'center';
  const house = (x, y, w, h, t) => { g.fillStyle = '#fff'; g.fillRect(x, y, w, h); g.lineWidth = 3; g.strokeRect(x, y, w, h); g.fillStyle = '#333'; g.fillText(t, x + w / 2, y + h / 2 + 15); };
  house(160, 180, 380, 300, 'みほん商店'); house(660, 160, 360, 340, '架空住宅A'); house(1520, 150, 440, 330, '見本公民館'); house(2100, 200, 380, 280, '架空住宅B');
  house(180, 1100, 420, 300, '架空住宅C'); house(720, 1120, 320, 280, '倉庫'); house(1540, 1100, 900, 320, 'みほん公園');
  g.fillText('市道みほん1号線（架空）', 480, 780); g.save(); g.translate(1290, 1300); g.rotate(-Math.PI / 2); g.fillText('みほん2号線', 0, 0); g.restore();
  return c;
}

export function floorPlan(floor) {
  const [c, g] = canvas(1800, 2350);
  g.fillStyle = '#fff'; g.fillRect(0, 0, 1800, 2350);
  g.strokeStyle = '#222'; g.lineWidth = 14; g.strokeRect(150, 250, 1500, 1850);
  g.lineWidth = 8; g.textAlign = 'center'; g.fillStyle = '#222'; g.font = '46px sans-serif';
  const room = (x, y, w, h, t, door) => { g.strokeRect(x, y, w, h); g.fillText(t, x + w / 2, y + h / 2); g.save(); g.strokeStyle = '#fff'; g.lineWidth = 12; g.beginPath(); g.moveTo(...door[0]); g.lineTo(...door[1]); g.stroke(); g.restore(); };
  const names = floor === 1 ? ['集会室', '事務室', '倉庫', '和室', '便所', '湯沸室'] : ['会議室1', '会議室2', '書庫', '図書室', '便所', '機械室'];
  room(150, 250, 650, 700, names[0], [[800, 780], [800, 900]]); room(1000, 250, 650, 450, names[1], [[1000, 520], [1000, 640]]);
  room(150, 950, 650, 450, names[2], [[800, 1100], [800, 1220]]); room(1000, 700, 650, 700, names[3], [[1000, 900], [1000, 1020]]);
  room(150, 1400, 650, 400, names[4], [[800, 1550], [800, 1670]]); room(1000, 1400, 650, 400, names[5], [[1000, 1550], [1000, 1670]]);
  g.fillText('廊下', 900, 1180); g.fillText(floor === 1 ? '玄関' : '階段', 900, 1960);
  g.font = 'bold 60px sans-serif'; g.fillText(`見本集会所（架空） ${floor}階平面図`, 900, 160);
  return c;
}
