// 画面全体で共有する状態と、保存・原票の読み込み。
import { unzipSync, zipSync } from '../vendor/fflate.js';
import { readLayout } from '../lib/xlsx-layout.js';
import * as M from './model.js';

// ZIPの展開・圧縮（#14 の検証と同じ設定。出力を毎回同じバイト列にするため更新日時を固定）
export const zip = {
  unzip: (bytes) => unzipSync(bytes),
  zip: (files) => zipSync(files, { level: 6, mtime: new Date(2026, 0, 1, 0, 0, 0) }),
};

const STORAGE_KEY = 'inquiry-workflow-poc/v1';

export const S = {
  state: M.newState(),
  layout: null, // 原票から読んだ表示用の情報（保存しない。必要なときに作る）
  ui: {
    role: 'coordinator', // coordinator / answer
    tab: 'assign', // assign / request / progress / output
    sheet: null,
    sel: null, // { sheet, c1, r1, c2, r2 }
    dept: null, // 回答部署の画面で選んでいる課
    filter: 'caution',
    onlyMissing: false,
    focusKey: null,
    output: null, // 直近の出力結果
    savedAt: null, // 最後に保存できた時刻（失敗したときは更新しない）
    saveError: false, // 直近の保存に失敗したか
    lastChange: null, // 直近の受付開始後の変更（割当て画面に表示。保存しない）
    pasteResult: null, // 直近の表への範囲貼り付けの結果（回答画面の表の近くに表示。保存しない）
    pasteUndo: null, // 直前の範囲貼り付けを取り消すための記録（1回分だけ。保存しない）
    returnTo: null, // 出力前確認から確認・修正先へ移動したときの移動元 { key, list, label }（「出力前確認へ戻る」に使う。保存しない）
    backFrom: null, // 出力前確認へ戻った直後に、最新の状態を示す項目（保存しない）
  },
};

export function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return false;
    const st = JSON.parse(raw);
    if (st?.version !== 1) return false;
    st.submittedAnswers ??= {};
    st.changes ??= [];
    // 旧形式（空の担当＝自課）なら移行する。受付開始済みは自課担当に、受付前は担当未確認のまま。移行したら保存し直す
    S.ui.ownerMigrated = !(st.ownerModel >= M.OWNER_MODEL);
    M.migrateOwners(st);
    S.state = st;
    S.layout = null;
    return true;
  } catch {
    return false;
  }
}

/** ブラウザに保存する。成功したときだけ savedAt を更新し、失敗したら saveError を立てる。 */
export function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(S.state));
    S.ui.savedAt = new Date();
    S.ui.saveError = false;
    return true;
  } catch {
    // 容量不足（原票が大きい等）や、保存が禁止されたブラウザ。このタブを開いている間は動くが、再読み込みで失われる
    S.ui.saveError = true;
    return false;
  }
}

export function reset() {
  S.state = M.newState();
  S.layout = null;
  Object.assign(S.ui, { tab: 'assign', sheet: null, sel: null, dept: null, output: null, focusKey: null, saveError: false, lastChange: null, pasteResult: null, pasteUndo: null });
  try { localStorage.removeItem(STORAGE_KEY); } catch { /* 何もしない */ }
}

export function bytesToB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function b64ToBytes(b64) {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export const sourceBytes = () => b64ToBytes(S.state.inquiry.sourceB64);

export function layout() {
  if (!S.layout && S.state.inquiry) S.layout = readLayout(zip.unzip(sourceBytes()));
  return S.layout;
}

/** 項目のセルに、原票に元からある内容（なければ ''）。参照表示用で、回答には使わない。 */
export function originalText(item) {
  return layout()?.byName[item.sheet]?.cells.get(item.cell)?.display ?? '';
}

/** 共通リンク（照会ごとに1本。課別には作らない）。 */
export const answerUrl = () => `${location.href.split('#')[0]}#answer`;
