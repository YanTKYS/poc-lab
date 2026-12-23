// 生成するPDFの日付欄（計算スクリプト）に埋め込む JavaScript。
// Acrobat Reader の古い JavaScript エンジンで動くよう、ES3 相当の書き方に限る。

// 日付が入っていないことが見て分かる表示。空欄にすると、日付の入れ忘れに気づきにくい
export const NO_DATE = '--.--.--';

// PDF内では ASCII だけにする（文字コードの解釈の違いによる文字化けを避ける）
const toAscii = (s) => s.replace(/[^\x00-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

// v0.2 で実機確認済みの処理（令和より前の日付は西暦で表示）
const TODAY = `var d = new Date();
var y = d.getFullYear();
var m = d.getMonth() + 1;
var day = d.getDate();
var today;
if (y > 2019 || (y === 2019 && m >= 5)) {
    today = (y - 2018) + "." + m + "." + day;
} else {
    today = y + "." + m + "." + day;
}`;

export const autoScript = () => `${TODAY}
event.value = today;`;

// 押印時（event.source.forReal）で、かつこのスタンプが選ばれたときだけ入力を求める。
// 同じPDFの計算スクリプトはまとめて実行され得るため、スタンプ名の確認が要る。
// スタンプ名は「#内部名」または「#内部名=表示名」のどちらで渡されても一致とみなす。
// キャンセルしてもスタンプの配置自体は止められない（README「APIの制約」）ため、日付なしの表示にする。
export const manualScript = (id) => toAscii(`(function () {
    var src = event.source;
    if (!src || !src.forReal || String(src.stampName).split("=")[0] !== "#${id}") { return; }
    event.value = "${NO_DATE}";
    ${TODAY.replace(/\n/g, '\n    ')}

    function parse(s) {
        s = s.replace(/[０-９．]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); });
        s = s.replace(/。/g, ".").replace(/[\\s　]/g, "");
        var p = /^(\\d{1,2})\\.(\\d{1,2})\\.(\\d{1,2})$/.exec(s);
        if (!p) { return null; }
        var yy = Number(p[1]), mm = Number(p[2]), dd = Number(p[3]);
        var t = new Date(yy + 2018, mm - 1, dd);
        if (yy < 1 || t.getMonth() !== mm - 1 || t.getDate() !== dd) { return null; }
        if (yy === 1 && mm < 5) { return null; }
        return yy + "." + mm + "." + dd;
    }

    var question = "収受日を令和の「年.月.日」で入力してください（例: 8.4.1）";
    var input = today;
    while (true) {
        input = app.response(question, "収受日の指定", input);
        if (input === null || input === undefined) { return; }
        var value = parse(String(input));
        if (value) { event.value = value; return; }
        question = "日付として正しくありません。令和の「年.月.日」で入力してください（例: 8.4.1）";
    }
})();`);
