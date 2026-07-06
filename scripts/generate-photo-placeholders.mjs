import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { rgbaToThumbHash, thumbHashToAverageRGBA } from "thumbhash";

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const photosDir = path.join(root, "src", "photos");
const outputPath = path.join(photosDir, "photos.generated.json");
const overridesPath = path.join(photosDir, "photos.overrides.json");
const temporaryOutputPath = `${outputPath}.tmp`;
const imageExtensions = new Set([".jpg", ".jpeg", ".png", ".webp", ".avif"]);

function toCssColor({ r, g, b, a = 1 }) {
  return `rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(
    b * 255,
  )} / ${Math.round(a * 100) / 100})`;
}

function encodeBase64(bytes) {
  return Buffer.from(bytes).toString("base64");
}

function readString(value) {
  return typeof value === "string" ? value.replace(/\0+$/, "").trim() : undefined;
}

function readNumber(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (
    value &&
    typeof value.numerator === "number" &&
    typeof value.denominator === "number" &&
    value.denominator !== 0
  ) {
    return value.numerator / value.denominator;
  }
}

function formatFocalLength(value) {
  const number = readNumber(value);
  return number ? `${Math.round(number)}mm` : undefined;
}

function formatAperture(value) {
  const number = readNumber(value);
  return number ? `f/${Number(number.toFixed(1))}` : undefined;
}

function formatShutterSpeed(value) {
  const number = readNumber(value);
  if (!number) return undefined;
  if (number >= 1) return `${Number(number.toFixed(1))}s`;

  return `1/${Math.round(1 / number)}s`;
}

function formatIso(value) {
  const number = Array.isArray(value) ? readNumber(value[0]) : readNumber(value);
  return number ? `ISO ${Math.round(number)}` : undefined;
}

function parseExifBuffer(exif) {
  if (!exif) return {};

  const buffer = Buffer.from(exif);
  const tiffStart = buffer.subarray(0, 6).toString("binary") === "Exif\0\0" ? 6 : 0;
  const littleEndian = buffer.subarray(tiffStart, tiffStart + 2).toString("ascii") === "II";
  const marker = littleEndian
    ? buffer.readUInt16LE(tiffStart + 2)
    : buffer.readUInt16BE(tiffStart + 2);

  if (marker !== 42) return {};

  const readUInt16 = (offset) =>
    littleEndian ? buffer.readUInt16LE(offset) : buffer.readUInt16BE(offset);
  const readUInt32 = (offset) =>
    littleEndian ? buffer.readUInt32LE(offset) : buffer.readUInt32BE(offset);
  const readInt32 = (offset) =>
    littleEndian ? buffer.readInt32LE(offset) : buffer.readInt32BE(offset);

  const typeSizes = {
    1: 1,
    2: 1,
    3: 2,
    4: 4,
    5: 8,
    7: 1,
    9: 4,
    10: 8,
  };

  function readValue(type, count, valueOffset) {
    const size = typeSizes[type] * count;
    const offset = size <= 4 ? valueOffset : tiffStart + readUInt32(valueOffset);

    if (offset < 0 || offset + size > buffer.length) return undefined;

    if (type === 2) {
      return buffer.subarray(offset, offset + count).toString("utf8").replace(/\0+$/, "");
    }

    const values = Array.from({ length: count }, (_, index) => {
      const valueOffset = offset + index * typeSizes[type];

      if (type === 3) return readUInt16(valueOffset);
      if (type === 4) return readUInt32(valueOffset);
      if (type === 5) {
        return {
          numerator: readUInt32(valueOffset),
          denominator: readUInt32(valueOffset + 4),
        };
      }
      if (type === 9) return readInt32(valueOffset);
      if (type === 10) {
        return {
          numerator: readInt32(valueOffset),
          denominator: readInt32(valueOffset + 4),
        };
      }

      return buffer[valueOffset];
    });

    return count === 1 ? values[0] : values;
  }

  function readIfd(ifdOffset) {
    const offset = tiffStart + ifdOffset;
    if (offset < tiffStart || offset + 2 > buffer.length) return {};

    const entryCount = readUInt16(offset);
    const values = {};

    for (let index = 0; index < entryCount; index += 1) {
      const entryOffset = offset + 2 + index * 12;
      if (entryOffset + 12 > buffer.length) break;

      const tag = readUInt16(entryOffset);
      const type = readUInt16(entryOffset + 2);
      const count = readUInt32(entryOffset + 4);

      if (!typeSizes[type]) continue;

      values[tag] = readValue(type, count, entryOffset + 8);
    }

    return values;
  }

  const ifd0 = readIfd(readUInt32(tiffStart + 4));
  const exifIfd = ifd0[0x8769] ? readIfd(ifd0[0x8769]) : {};

  return {
    camera: [readString(ifd0[0x010f]), readString(ifd0[0x0110])]
      .filter(Boolean)
      .join(" "),
    lens: readString(exifIfd[0xa434]),
    focalLength: formatFocalLength(exifIfd[0x920a]),
    aperture: formatAperture(exifIfd[0x829d]),
    shutterSpeed: formatShutterSpeed(exifIfd[0x829a]),
    iso: formatIso(exifIfd[0x8827] ?? exifIfd[0x8833]),
    capturedAt: readString(exifIfd[0x9003] ?? ifd0[0x0132]),
  };
}

function compactObject(value) {
  return Object.fromEntries(
    Object.entries(value).filter(([, entryValue]) => Boolean(entryValue)),
  );
}

async function readOverrides() {
  try {
    return JSON.parse(await readFile(overridesPath, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
}

function applyExifOverrides(exif, relativePath, overrides) {
  const next = { ...exif };

  if (next.camera && overrides.cameraNames?.[next.camera]) {
    next.camera = overrides.cameraNames[next.camera];
  }

  if (next.lens && overrides.lensNames?.[next.lens]) {
    next.lens = overrides.lensNames[next.lens];
  }

  for (const [key, value] of Object.entries(overrides.photos?.[relativePath] ?? {})) {
    if (value === null) {
      delete next[key];
    } else {
      next[key] = value;
    }
  }

  return next;
}

async function findImages(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const images = [];

  for (const entry of entries) {
    const entryPath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      images.push(...(await findImages(entryPath)));
      continue;
    }

    if (imageExtensions.has(path.extname(entry.name).toLowerCase())) {
      images.push(entryPath);
    }
  }

  return images;
}

async function buildPlaceholder(filePath, relativePath, overrides) {
  const { exif } = await sharp(filePath).metadata();
  const { data, info } = await sharp(filePath)
    .rotate()
    .resize({
      width: 100,
      height: 100,
      fit: "inside",
      withoutEnlargement: true,
    })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const hash = rgbaToThumbHash(info.width, info.height, data);
  const average = thumbHashToAverageRGBA(hash);

  return {
    thumbhash: encodeBase64(hash),
    averageColor: toCssColor(average),
    exif: compactObject(
      applyExifOverrides(parseExifBuffer(exif), relativePath, overrides),
    ),
  };
}

await mkdir(photosDir, { recursive: true });

const overrides = await readOverrides();
const images = await findImages(photosDir);
const manifest = {};

for (const imagePath of images) {
  const relativePath = `/src/photos/${path.relative(photosDir, imagePath).split(path.sep).join("/")}`;
  manifest[relativePath] = await buildPlaceholder(
    imagePath,
    relativePath,
    overrides,
  );
}

await writeFile(temporaryOutputPath, `${JSON.stringify(manifest, null, 2)}\n`);
await rename(temporaryOutputPath, outputPath);

console.log(`Generated placeholders for ${images.length} photo${images.length === 1 ? "" : "s"}.`);
