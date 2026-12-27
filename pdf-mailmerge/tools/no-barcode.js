// bwip-js の代わり。このPoCはバーコードを使わない（呼ばれたら、黙って進まずに止める）
const unavailable = () => { throw new Error('このPoCでは、バーコードを使えません。'); };
export default { toSVG: unavailable, toCanvas: unavailable, toBuffer: unavailable, raw: unavailable, fixupOptions: unavailable };
