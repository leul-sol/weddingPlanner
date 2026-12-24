import { deflateSync } from 'zlib';
import { encodeQR } from 'qr';

/**
 * QR code rendering (spec §8.1). The module matrix comes from the `qr`
 * library (paulmillr/qr, zero dependencies); this file only draws that matrix
 * as PNG or SVG. Images are generated per request and never stored.
 *
 * Both formats are drawn from the same matrix, so they always encode the same
 * text. Black modules on an opaque white background with a 4-module quiet
 * zone, as ISO/IEC 18004 recommends, so printed codes scan reliably.
 */
const QUIET_ZONE = 4;

/** Row-major matrix (true = dark module), quiet zone included. */
export function qrMatrix(text: string): boolean[][] {
  return encodeQR(text, 'raw', { ecc: 'medium', border: QUIET_ZONE });
}

/**
 * PNG, 8-bit grayscale. Each module is a whole number of pixels so edges stay
 * sharp; the image is therefore the largest multiple of the module count that
 * fits in `targetPx` (never smaller than one pixel per module).
 */
export function qrPng(text: string, targetPx: number): Buffer {
  const matrix = qrMatrix(text);
  const n = matrix.length;
  const scale = Math.max(1, Math.floor(targetPx / n));
  const size = n * scale;

  // One filter byte (0 = none) per row, then one byte per pixel.
  const stride = size + 1;
  const pixels = Buffer.alloc(stride * size, 0xff);
  for (let y = 0; y < size; y++) {
    const offset = y * stride;
    pixels[offset] = 0;
    const row = matrix[Math.floor(y / scale)];
    for (let x = 0; x < size; x++) {
      if (row[Math.floor(x / scale)]) pixels[offset + 1 + x] = 0x00;
    }
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0); // width
  header.writeUInt32BE(size, 4); // height
  header[8] = 8; // bit depth
  header[9] = 0; // color type: grayscale
  header[10] = 0; // compression: deflate
  header[11] = 0; // filter method
  header[12] = 0; // no interlace

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(pixels, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** SVG scaled by its viewBox; one path, horizontal runs merged per row. */
export function qrSvg(text: string): string {
  const matrix = qrMatrix(text);
  const n = matrix.length;
  let d = '';
  for (let y = 0; y < n; y++) {
    const row = matrix[y];
    let x = 0;
    while (x < n) {
      if (!row[x]) {
        x++;
        continue;
      }
      const start = x;
      while (x < n && row[x]) x++;
      d += `M${start} ${y}h${x - start}v1h-${x - start}z`;
    }
  }
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" ` +
    `width="${n * 8}" height="${n * 8}" shape-rendering="crispEdges">` +
    `<rect width="${n}" height="${n}" fill="#fff"/>` +
    `<path fill="#000" d="${d}"/></svg>`
  );
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
