// QR code in SVG per aule e ingressi
import qrcode from '../vendor/qrcode.mjs';

export function qrSvg(text) {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  return q.createSvgTag({ cellSize: 8, margin: 2, scalable: true });
}
