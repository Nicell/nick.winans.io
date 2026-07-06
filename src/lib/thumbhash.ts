/**
 * This was an experiment to see if Codex could make a faster/smaller
 * version of the thumbhash decoder in the name of useless optimization.
 * It is in fact 2-3x faster and 10s of bytes smaller gzipped.
 */

type DecodedThumbHash = {
  w: number;
  h: number;
  rgba: Uint8Array;
};

let crcTable: Int32Array | undefined;

export function thumbHashBase64ToDataURL(hashBase64: string): string {
  const image = decodeThumbHashBase64(hashBase64);
  return rgbaToPngDataURL(image.w, image.h, image.rgba);
}

export function rgbaToPngDataURL(w: number, h: number, rgba: Uint8Array) {
  const row = w * 4 + 1;
  const idat = 6 + h * (5 + row);
  const bytes: number[] = [];
  let p = 0;
  let a = 1;
  let b = 0;

  const byte = (value: number) => {
    bytes[p++] = value;
  };
  const word = (value: number) => {
    byte(value >>> 24);
    byte((value >> 16) & 255);
    byte((value >> 8) & 255);
    byte(value & 255);
  };

  byte(137);
  byte(80);
  byte(78);
  byte(71);
  byte(13);
  byte(10);
  byte(26);
  byte(10);
  word(13);
  byte(73);
  byte(72);
  byte(68);
  byte(82);
  word(w);
  word(h);
  byte(8);
  byte(6);
  byte(0);
  byte(0);
  byte(0);
  word(crc(bytes, 12, 29));
  word(idat);
  byte(73);
  byte(68);
  byte(65);
  byte(84);
  byte(120);
  byte(1);

  for (let y = 0, i = 0; y < h; y++) {
    bytes[p++] = y + 1 < h ? 0 : 1;
    bytes[p++] = row & 255;
    bytes[p++] = row >> 8;
    bytes[p++] = ~row & 255;
    bytes[p++] = (row >> 8) ^ 255;
    bytes[p++] = 0;
    b += a;

    for (let end = i + row - 1; i < end; i++) {
      const value = rgba[i] & 255;
      bytes[p++] = value;
      a += value;
      b += a;
    }
  }

  a %= 65521;
  b %= 65521;
  word((b << 16) | a);
  word(crc(bytes, 37, 41 + idat));
  word(0);
  byte(73);
  byte(69);
  byte(78);
  byte(68);
  word(2923585666);

  return `data:image/png;base64,${btoa(String.fromCharCode(...bytes))}`;
}

export function decodeThumbHashBase64(hashBase64: string): DecodedThumbHash {
  const hash = atob(hashBase64);
  const byte = (index: number) => hash.charCodeAt(index);
  const header24 = byte(0) | (byte(1) << 8) | (byte(2) << 16);
  const header16 = byte(3) | (byte(4) << 8);
  const hasAlpha = header24 >> 23;
  const isLandscape = header16 >> 15;
  const lx = Math.max(
    3,
    isLandscape ? (hasAlpha ? 5 : 7) : header16 & 7,
  );
  const ly = Math.max(
    3,
    isLandscape ? header16 & 7 : hasAlpha ? 5 : 7,
  );
  const lDc = (header24 & 63) / 63;
  const pDc = ((header24 >> 6) & 63) / 31.5 - 1;
  const qDc = ((header24 >> 12) & 63) / 31.5 - 1;
  const lScale = ((header24 >> 18) & 31) / 31;
  const pScale = (((header16 >> 3) & 63) / 63) * 1.25;
  const qScale = (((header16 >> 9) & 63) / 63) * 1.25;
  const aDc = hasAlpha ? (byte(5) & 15) / 15 : 1;
  const aScale = hasAlpha ? (byte(5) >> 4) / 15 : 0;
  const acStart = hasAlpha ? 6 : 5;
  let acIndex = 0;

  const decodeAc = (nx: number, ny: number, scale: number) => {
    const ac: number[] = [];
    for (let cy = 0; cy < ny; cy++) {
      for (
        let cx = cy ? 0 : 1;
        cx * ny < nx * (ny - cy);
        cx++, acIndex++
      ) {
        const nibble =
          (byte(acStart + (acIndex >> 1)) >> ((acIndex & 1) << 2)) & 15;
        ac.push((nibble / 7.5 - 1) * scale);
      }
    }
    return ac;
  };

  const lAc = decodeAc(lx, ly, lScale);
  const pAc = decodeAc(3, 3, pScale);
  const qAc = decodeAc(3, 3, qScale);
  const aAc = hasAlpha ? decodeAc(5, 5, aScale) : [];
  const ratio = lx / ly;
  const w = Math.round(ratio > 1 ? 32 : 32 * ratio);
  const h = Math.round(ratio > 1 ? 32 / ratio : 32);
  const maxX = Math.max(lx, hasAlpha ? 5 : 3);
  const maxY = Math.max(ly, hasAlpha ? 5 : 3);
  const cosX: number[] = [];
  const cosY: number[] = [];

  for (let x = 0; x < w; x++) {
    for (let cx = 0; cx < maxX; cx++) {
      cosX[x * maxX + cx] = Math.cos((Math.PI / w) * (x + 0.5) * cx);
    }
  }

  for (let y = 0; y < h; y++) {
    for (let cy = 0; cy < maxY; cy++) {
      cosY[y * maxY + cy] = Math.cos((Math.PI / h) * (y + 0.5) * cy);
    }
  }

  const rgba = new Uint8Array(w * h * 4);

  for (let y = 0, i = 0; y < h; y++) {
    const yOffset = y * maxY;
    for (let x = 0; x < w; x++, i += 4) {
      const xOffset = x * maxX;
      let l = lDc;
      let p = pDc;
      let q = qDc;
      let a = aDc;

      for (let cy = 0, j = 0; cy < ly; cy++) {
        const fy = cosY[yOffset + cy] * 2;
        for (
          let cx = cy ? 0 : 1;
          cx * ly < lx * (ly - cy);
          cx++, j++
        ) {
          l += lAc[j] * cosX[xOffset + cx] * fy;
        }
      }

      for (let cy = 0, j = 0; cy < 3; cy++) {
        const fy = cosY[yOffset + cy] * 2;
        for (let cx = cy ? 0 : 1; cx < 3 - cy; cx++, j++) {
          const f = cosX[xOffset + cx] * fy;
          p += pAc[j] * f;
          q += qAc[j] * f;
        }
      }

      if (hasAlpha) {
        for (let cy = 0, j = 0; cy < 5; cy++) {
          const fy = cosY[yOffset + cy] * 2;
          for (let cx = cy ? 0 : 1; cx < 5 - cy; cx++, j++) {
            a += aAc[j] * cosX[xOffset + cx] * fy;
          }
        }
      }

      const b = l - (2 / 3) * p;
      const r = (3 * l - b + q) / 2;
      const g = r - q;
      rgba[i] = Math.max(0, 255 * Math.min(1, r));
      rgba[i + 1] = Math.max(0, 255 * Math.min(1, g));
      rgba[i + 2] = Math.max(0, 255 * Math.min(1, b));
      rgba[i + 3] = Math.max(0, 255 * Math.min(1, a));
    }
  }

  return { w, h, rgba };
}

function crc(bytes: number[], start: number, end: number) {
  let table = crcTable;

  if (!table) {
    table = crcTable = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let bit = 0; bit < 8; bit++) {
        c = (c >>> 1) ^ (-(c & 1) & 0xedb88320);
      }
      table[n] = c;
    }
  }

  let c = -1;

  for (let i = start; i < end; i++) {
    c = table[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  }

  return ~c;
}
