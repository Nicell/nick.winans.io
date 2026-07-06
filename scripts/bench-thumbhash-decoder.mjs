import { readFile } from "node:fs/promises";
import { Buffer } from "node:buffer";
import { performance } from "node:perf_hooks";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";

globalThis.atob ??= (value) => Buffer.from(value, "base64").toString("binary");
globalThis.btoa ??= (value) => Buffer.from(value, "binary").toString("base64");

const repoRoot = new URL("../", import.meta.url);
const placeholders = JSON.parse(
  await readFile(new URL("src/photos/photos.generated.json", repoRoot), "utf8"),
);
const hashes = Object.values(placeholders)
  .map((placeholder) => placeholder.thumbhash)
  .filter(Boolean);

if (hashes.length === 0) {
  throw new Error("No ThumbHash placeholders found to benchmark.");
}

async function bundle(contents) {
  const result = await build({
    stdin: {
      contents,
      resolveDir: repoRoot.pathname,
      sourcefile: "entry.js",
    },
    bundle: true,
    format: "esm",
    minify: true,
    platform: "browser",
    target: "es2020",
    treeShaking: true,
    write: false,
  });

  return result.outputFiles[0].text;
}

async function importBundle(source) {
  const encoded = Buffer.from(source).toString("base64");
  return import(`data:text/javascript;base64,${encoded}`);
}

const packageDecodeBundle = await bundle(`
  import { thumbHashToRGBA } from "thumbhash";
  export function decode(hash) {
    return thumbHashToRGBA(Uint8Array.from(atob(hash), (char) => char.charCodeAt(0)));
  }
`);
const localDecodeBundle = await bundle(`
  export { decodeThumbHashBase64 as decode } from "./src/lib/thumbhash.ts";
`);
const packageDataUrlBundle = await bundle(`
  import { thumbHashToDataURL } from "thumbhash";
  export function render(hash) {
    return thumbHashToDataURL(Uint8Array.from(atob(hash), (char) => char.charCodeAt(0)));
  }
`);
const localDataUrlBundle = await bundle(`
  export { thumbHashBase64ToDataURL as render } from "./src/lib/thumbhash.ts";
`);
const packageRgbaDataUrlBundle = await bundle(`
  export { rgbaToDataURL as renderRgba } from "thumbhash";
`);
const localRgbaDataUrlBundle = await bundle(`
  export { rgbaToPngDataURL as renderRgba } from "./src/lib/thumbhash.ts";
`);

const packageDecoder = await importBundle(packageDecodeBundle);
const localDecoder = await importBundle(localDecodeBundle);
const packageRenderer = await importBundle(packageDataUrlBundle);
const localRenderer = await importBundle(localDataUrlBundle);
const packageRgbaRenderer = await importBundle(packageRgbaDataUrlBundle);
const localRgbaRenderer = await importBundle(localRgbaDataUrlBundle);

let differingBytes = 0;
let maxDelta = 0;
let dataUrlMismatches = 0;
for (const hash of hashes) {
  const expected = packageDecoder.decode(hash);
  const actual = localDecoder.decode(hash);

  if (
    expected.w !== actual.w ||
    expected.h !== actual.h ||
    expected.rgba.length !== actual.rgba.length
  ) {
    throw new Error(`Size mismatch for ${hash}`);
  }

  for (let i = 0; i < expected.rgba.length; i++) {
    const delta = Math.abs(expected.rgba[i] - actual.rgba[i]);
    if (delta) differingBytes++;
    if (delta > maxDelta) maxDelta = delta;
  }

  if (packageRenderer.render(hash) !== localRenderer.render(hash)) {
    dataUrlMismatches++;
  }
}

function benchmark(decode, rounds = 1500) {
  let checksum = 0;
  const start = performance.now();

  for (let round = 0; round < rounds; round++) {
    for (const hash of hashes) {
      const image = decode(hash);
      checksum += image.w + image.h + image.rgba[0];
    }
  }

  return { checksum, ms: performance.now() - start };
}

function benchmarkDataUrl(render, rounds = 1500) {
  let checksum = 0;
  const start = performance.now();

  for (let round = 0; round < rounds; round++) {
    for (const hash of hashes) {
      const dataUrl = render(hash);
      checksum += dataUrl.length + dataUrl.charCodeAt(32);
    }
  }

  return { checksum, ms: performance.now() - start };
}

function benchmarkRgbaDataUrl(render, images, rounds = 1500) {
  let checksum = 0;
  const start = performance.now();

  for (let round = 0; round < rounds; round++) {
    for (const image of images) {
      const dataUrl = render(image.w, image.h, image.rgba);
      checksum += dataUrl.length + dataUrl.charCodeAt(32);
    }
  }

  return { checksum, ms: performance.now() - start };
}

benchmark(packageDecoder.decode, 50);
benchmark(localDecoder.decode, 50);
benchmarkDataUrl(packageRenderer.render, 50);
benchmarkDataUrl(localRenderer.render, 50);

const packageTime = benchmark(packageDecoder.decode);
const localTime = benchmark(localDecoder.decode);
const packageDataUrlTime = benchmarkDataUrl(packageRenderer.render);
const localDataUrlTime = benchmarkDataUrl(localRenderer.render);
const images = hashes.map((hash) => localDecoder.decode(hash));

benchmarkRgbaDataUrl(packageRgbaRenderer.renderRgba, images, 50);
benchmarkRgbaDataUrl(localRgbaRenderer.renderRgba, images, 50);

const packageRgbaDataUrlTime = benchmarkRgbaDataUrl(
  packageRgbaRenderer.renderRgba,
  images,
);
const localRgbaDataUrlTime = benchmarkRgbaDataUrl(
  localRgbaRenderer.renderRgba,
  images,
);

console.table([
  {
    case: "decode bundle gzip",
    package: gzipSync(packageDecodeBundle).length,
    local: gzipSync(localDecodeBundle).length,
  },
  {
    case: "app PNG data URL bundle gzip",
    package: gzipSync(packageDataUrlBundle).length,
    local: gzipSync(localDataUrlBundle).length,
  },
  {
    case: "rgbaToDataURL bundle gzip",
    package: gzipSync(packageRgbaDataUrlBundle).length,
    local: gzipSync(localRgbaDataUrlBundle).length,
  },
]);

console.table([
  {
    case: `${hashes.length * 1500} RGBA decodes`,
    package: `${packageTime.ms.toFixed(1)}ms`,
    local: `${localTime.ms.toFixed(1)}ms`,
    speedup: `${(packageTime.ms / localTime.ms).toFixed(2)}x`,
  },
  {
    case: `${hashes.length * 1500} hash-to-dataURL renders`,
    package: `${packageDataUrlTime.ms.toFixed(1)}ms`,
    local: `${localDataUrlTime.ms.toFixed(1)}ms`,
    speedup: `${(packageDataUrlTime.ms / localDataUrlTime.ms).toFixed(2)}x`,
  },
  {
    case: `${hashes.length * 1500} RGBA-to-dataURL encodes`,
    package: `${packageRgbaDataUrlTime.ms.toFixed(1)}ms`,
    local: `${localRgbaDataUrlTime.ms.toFixed(1)}ms`,
    speedup: `${(packageRgbaDataUrlTime.ms / localRgbaDataUrlTime.ms).toFixed(
      2,
    )}x`,
  },
]);

console.log(
  `Output delta: ${differingBytes} byte${differingBytes === 1 ? "" : "s"} differ; max delta ${maxDelta}.`,
);
console.log(`Data URL mismatches: ${dataUrlMismatches}.`);
