// pdfme の使う部分だけをまとめる入口。ビルド時に esbuild で vendor/pdfme.js にする。
import * as fontkit from 'fontkit';
import { generate } from '@pdfme/generator';
import { text } from '@pdfme/schemas';
import { measureTextHeight } from '@pdfme/schemas/utils';
import { Designer } from '@pdfme/ui';

const KEEP = ['fontName', 'fontSize', 'characterSpacing', 'lineHeight'];
const HIDE = ['type', 'editable', 'required', 'rotate', 'opacity'];
const inner = text.propPanel;

// 設定欄を、位置・大きさ・書体・文字サイズ・行間・そろえだけにする
const limited = {
  ...text,
  propPanel: {
    ...inner,
    schema: (props) => {
      const all = inner.schema(props);
      return {
        ...Object.fromEntries(HIDE.map((k) => [k, { type: 'string', hidden: true }])),
        ...Object.fromEntries(KEEP.map((k) => [k, all[k]])),
        formatter: { ...all.formatter, buttons: all.formatter.buttons.filter((b) => b.type === 'select' && b.value !== 'justify') },
      };
    },
    defaultSchema: { ...inner.defaultSchema, rotate: undefined, opacity: undefined, content: '', width: 50, height: 8, fontSize: 11, lineHeight: 1.2, verticalAlignment: 'middle' },
  },
};

export { Designer, fontkit, generate, limited as textField, measureTextHeight, text };
