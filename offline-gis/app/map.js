// 地図の表示。文字は端末のフォントで描くため、文字データ（glyphs）・記号画像（sprite）のファイルは使わない。
import * as maplibregl from '../vendor/maplibre/maplibre-gl.js';
import { MapSource } from './source.js';

export const COLORS = { 該当: '#1a7f4b', 境界付近: '#e07b00', 重複: '#7b3fb5', 該当なし: '#5b6470', 未判定: '#0b57d0' };
const FONT = ['Yu Gothic UI', 'Meiryo', 'Noto Sans CJK JP', 'sans-serif'];
const empty = { type: 'FeatureCollection', features: [] };
const fc = (features) => ({ type: 'FeatureCollection', features });
const url = (p) => new URL(p, import.meta.url).href;

function style(file) {
  const layer = (id, type, paint, extra = {}) => ({ id, type, source: 'town', 'source-layer': id.split('-')[0], paint, ...extra });
  const width = (a, b) => ['interpolate', ['exponential', 1.6], ['zoom'], 11, a, 17, b];
  return {
    version: 8,
    sources: {
      town: { type: 'vector', url: `pmtiles://${file}`, attribution: '背景：架空の地図（この試作用に作成）' },
      zones: { type: 'geojson', data: empty }, points: { type: 'geojson', data: empty }, picked: { type: 'geojson', data: empty },
    },
    layers: [
      { id: 'sea', type: 'background', paint: { 'background-color': '#dbe8f1' } },
      layer('land', 'fill', { 'fill-color': '#f7f5ef' }),
      layer('green', 'fill', { 'fill-color': '#dcebd2' }),
      layer('water', 'fill', { 'fill-color': '#c6dcea' }),
      layer('building', 'fill', { 'fill-color': '#e3ddd3' }),
      layer('road-street', 'line', { 'line-color': '#ffffff', 'line-width': width(0.6, 9) }, { filter: ['==', ['get', 'kind'], 'street'] }),
      layer('road-main', 'line', { 'line-color': '#f3cf7f', 'line-width': width(1.4, 14) }, { filter: ['==', ['get', 'kind'], 'main'] }),
      layer('rail', 'line', { 'line-color': '#6d7680', 'line-width': 2, 'line-dasharray': [4, 2] }),
      { id: 'zone-fill', type: 'fill', source: 'zones', paint: { 'fill-color': '#0b57d0', 'fill-opacity': 0.08 } },
      { id: 'zone-line', type: 'line', source: 'zones', paint: { 'line-color': '#0b57d0', 'line-width': 2 } },
      layer('label', 'symbol', { 'text-color': '#3a424c', 'text-halo-color': '#ffffff', 'text-halo-width': 1.5 }, { layout: { 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': ['case', ['==', ['get', 'rank'], 1], 18, 13] } }),
      { id: 'zone-name', type: 'symbol', source: 'zones', layout: { 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': 13 }, paint: { 'text-color': '#0a3f96', 'text-halo-color': '#ffffff', 'text-halo-width': 1.5 } },
      { id: 'point', type: 'circle', source: 'points', layout: { 'circle-sort-key': ['match', ['get', 'state'], ['該当', '未判定'], 0, 1] }, paint: { // 確認が必要な点を手前に描く
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 3, 16, 7], 'circle-stroke-width': 1.5,
        // 色だけに頼らず、「該当」以外は白抜きにする
        'circle-stroke-color': ['match', ['get', 'state'], '該当', '#ffffff', '未判定', '#ffffff', ...Object.entries(COLORS).filter(([k]) => k !== '該当' && k !== '未判定').flat(), '#000000'],
        'circle-color': ['match', ['get', 'state'], '該当', COLORS.該当, '未判定', COLORS.未判定, '#ffffff'] } },
      { id: 'picked-line', type: 'line', source: 'picked', filter: ['!=', ['geometry-type'], 'Point'], paint: { 'line-color': '#d0006f', 'line-width': 4 } },
      { id: 'picked-point', type: 'circle', source: 'picked', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 12, 'circle-color': '#d0006f', 'circle-opacity': 0.12, 'circle-stroke-color': '#d0006f', 'circle-stroke-width': 3 } },
    ],
  };
}

/** WebGL2 が使えないなどで地図を出せないときは例外を投げる。呼び出し側は、地図なしで判定を続けられる */
export function createMap(container, { file = url('../map/town.bin'), onMode, onError, onPick }) {
  maplibregl.setWorkerUrl(url('../vendor/maplibre/maplibre-gl-worker.js'));
  const protocol = new globalThis.pmtiles.Protocol();
  const source = new MapSource(file, onMode);
  protocol.add(new globalThis.pmtiles.PMTiles(source));
  maplibregl.addProtocol('pmtiles', protocol.tile);
  const map = new maplibregl.Map({ container, style: style(file), center: [141.198, 36.016], zoom: 12, maxZoom: 18, attributionControl: { compact: false }, localIdeographFontFamily: FONT.map((f) => `"${f}"`).join(',').replace('"sans-serif"', 'sans-serif'), dragRotate: false, pitchWithRotate: false, touchPitch: false,
    locale: { 'NavigationControl.ZoomIn': '拡大', 'NavigationControl.ZoomOut': '縮小', 'Map.Title': '地図', 'AttributionControl.ToggleAttribution': '出典' } });
  map.touchZoomRotate.disableRotation();
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }));
  map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }));
  map.on('error', (e) => onError(e.error?.message ?? '不明なエラー', e.sourceId));
  map.on('click', (e) => {
    const near = [[e.point.x - 6, e.point.y - 6], [e.point.x + 6, e.point.y + 6]];
    onPick({ points: map.queryRenderedFeatures(near, { layers: ['point'] }).map((f) => f.properties.i), zones: [...new Set(map.queryRenderedFeatures(e.point, { layers: ['zone-fill'] }).map((f) => f.properties.i))] });
  });
  for (const id of ['point', 'zone-fill']) {
    map.on('mouseenter', id, () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', id, () => { map.getCanvas().style.cursor = ''; });
  }
  const ready = new Promise((ok) => { map.once('load', ok); });
  const set = async (id, features) => { await ready; map.getSource(id).setData(fc(features)); };
  const zone = (z, i) => ({ type: 'Feature', properties: { i, name: z.name }, geometry: { type: 'MultiPolygon', coordinates: z.polygons } });
  const point = (p, i, state) => ({ type: 'Feature', properties: { i, state }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } });
  return {
    map, ready,
    zones: (zones) => set('zones', zones.map(zone)),
    points: (points, results) => set('points', points.flatMap((p, i) => (p.problem ? [] : [point(p, i, results?.[i].state ?? '未判定')]))),
    async pick({ point: p, zone: z }, move) {
      await set('picked', p ? [point(p, 0)] : z ? [zone(z, 0)] : []);
      if (p && move) map.easeTo({ center: [p.lon, p.lat], zoom: Math.max(map.getZoom(), 15), duration: 300 });
    },
    async fit([w, s, e, n]) { await ready; map.fitBounds([[w, s], [e, n]], { padding: 40, maxZoom: 16, duration: 0 }); },
  };
}
