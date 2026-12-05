// news-image-20261205 entry program.
//
// The competition asks for one image summing up 5 December 2026's world
// news, written to entry.png in the output directory. The image ships in
// this repository; this program checks it against the gate's limits and
// copies it into place, byte for byte, the same on every run.
//
// The check walks the whole PNG, not just its header: every chunk's
// length and CRC-32 are verified, the IHDR fields must be spec-legal,
// and the file must be structurally complete — a palette before the
// pixel data where one is required, at least one IDAT, IEND ending
// exactly at the last byte. A truncated or corrupted image fails here
// with the specific reason, instead of reaching the gate broken.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const MAX_BYTES = 1024 * 1024; // the gate's 1 MiB cap
const MAX_SIDE = 1024; // the gate's pixel cap, each way
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

// Legal bit depths per colour type, from the PNG specification:
// 0 greyscale, 2 truecolour, 3 palette, 4 greyscale with alpha,
// 6 truecolour with alpha. Any other pairing is not a PNG a decoder
// is obliged to accept, however plausible the header looks.
const LEGAL_BIT_DEPTHS: Record<number, number[]> = {
  0: [1, 2, 4, 8, 16],
  2: [8, 16],
  3: [1, 2, 4, 8],
  4: [8, 16],
  6: [8, 16],
};

function fail(reason: string): never {
  console.error(`news-image-20261205: ${reason}`);
  process.exit(1);
}

// Where the image goes: the harness names it in MAKEFUN_OUTPUT_DIR (the
// kit's local run uses that too); OUTPUT_DIR is accepted as a fallback,
// and the grader's writable mount is /output.
function outputDir(): string {
  for (const name of ["MAKEFUN_OUTPUT_DIR", "OUTPUT_DIR"]) {
    const value = process.env[name];
    if (value !== undefined && value.trim() !== "") {
      return value.trim();
    }
  }
  return "/output";
}

// The image sits beside this file in the repository, wherever the
// repository is mounted; the working directory is the fallback.
function sourcePath(): string {
  const beside = join(dirname(fileURLToPath(import.meta.url)), "entry.png");
  try {
    readFileSync(beside);
    return beside;
  } catch {
    return join(process.cwd(), "entry.png");
  }
}

function readSource(path: string): Buffer {
  try {
    return readFileSync(path);
  } catch {
    return fail(`cannot read the entry image at ${path}`);
  }
}

// CRC-32 (the PNG polynomial), table-driven so the check needs no
// dependency and computes the same value on every machine.
const CRC_TABLE = ((): Uint32Array => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Buffer, start: number, end: number): number {
  let crc = 0xffffffff;
  for (let i = start; i < end; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// The IHDR fields, held to the specification as well as the gate:
// dimensions within the pixel cap, a legal bit-depth/colour-type
// pairing, and the compression, filter and interlace bytes at the
// only values the format defines.
function checkHeader(bytes: Buffer, dataAt: number): { bitDepth: number; colourType: number } {
  const width = bytes.readUInt32BE(dataAt);
  const height = bytes.readUInt32BE(dataAt + 4);
  if (width === 0 || height === 0) {
    fail(`entry.png declares a zero dimension (${width}x${height})`);
  }
  if (width > MAX_SIDE || height > MAX_SIDE) {
    fail(`entry.png is ${width}x${height}, over the 1024x1024 cap`);
  }
  const bitDepth = bytes[dataAt + 8];
  const colourType = bytes[dataAt + 9];
  const legal = LEGAL_BIT_DEPTHS[colourType];
  if (legal === undefined || !legal.includes(bitDepth)) {
    fail(
      `entry.png declares bit depth ${bitDepth} with colour type ${colourType}, ` +
        "not a legal PNG combination",
    );
  }
  if (bytes[dataAt + 10] !== 0) {
    fail(`entry.png IHDR compression byte is ${bytes[dataAt + 10]}, not 0`);
  }
  if (bytes[dataAt + 11] !== 0) {
    fail(`entry.png IHDR filter byte is ${bytes[dataAt + 11]}, not 0`);
  }
  const interlace = bytes[dataAt + 12];
  if (interlace !== 0 && interlace !== 1) {
    fail(`entry.png IHDR interlace byte is ${interlace}, not 0 or 1`);
  }
  return { bitDepth, colourType };
}

// Hold the image to the gate's rules before it goes anywhere: a real
// PNG (signature first), within the byte cap, and then chunk by chunk
// to the end of the file — lengths that fit, CRCs that match, the
// chunks the format requires in the order it requires them, and
// nothing after IEND.
function checkImage(bytes: Buffer): void {
  if (bytes.length === 0) {
    fail("entry.png is empty");
  }
  if (bytes.length > MAX_BYTES) {
    fail(`entry.png is ${bytes.length} bytes, over the 1 MiB cap`);
  }
  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) {
      fail("entry.png does not start with the PNG signature");
    }
  }

  let bitDepth = 0;
  let colourType = -1;
  let seenPlte = false;
  let seenIdat = false;
  let idatInterrupted = false;
  let seenIend = false;

  let offset = PNG_SIGNATURE.length;
  let first = true;
  while (offset < bytes.length) {
    if (bytes.length - offset < 8) {
      fail(`entry.png is truncated mid-chunk at byte ${offset}`);
    }
    const length = bytes.readUInt32BE(offset);
    for (let i = 0; i < 4; i++) {
      const c = bytes[offset + 4 + i];
      const isLetter = (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);
      if (!isLetter) {
        fail(`entry.png has a malformed chunk header at byte ${offset}`);
      }
    }
    const type = bytes.toString("ascii", offset + 4, offset + 8);
    const dataAt = offset + 8;
    const crcAt = dataAt + length;
    if (crcAt + 4 > bytes.length) {
      fail(
        `entry.png is truncated: chunk ${type} at byte ${offset} claims ` +
          `${length} data bytes but the file ends first`,
      );
    }
    if (crc32(bytes, offset + 4, crcAt) !== bytes.readUInt32BE(crcAt)) {
      fail(`entry.png chunk ${type} fails its CRC-32 check; the file is corrupted`);
    }

    if (first && type !== "IHDR") {
      fail(`entry.png first chunk is ${type}, not IHDR`);
    }
    if (type === "IHDR") {
      if (!first) {
        fail("entry.png has a second IHDR chunk");
      }
      if (length !== 13) {
        fail(`entry.png IHDR chunk is ${length} bytes, not 13`);
      }
      ({ bitDepth, colourType } = checkHeader(bytes, dataAt));
    } else if (type === "PLTE") {
      if (seenPlte) {
        fail("entry.png has a second PLTE chunk");
      }
      if (seenIdat) {
        fail("entry.png PLTE chunk comes after the pixel data");
      }
      if (colourType === 0 || colourType === 4) {
        fail(`entry.png colour type ${colourType} must not carry a PLTE chunk`);
      }
      if (length === 0 || length > 768 || length % 3 !== 0) {
        fail(
          `entry.png PLTE chunk is ${length} bytes, not a whole number ` +
            "of RGB entries within 3..768",
        );
      }
      if (colourType === 3 && length / 3 > 2 ** bitDepth) {
        fail(
          `entry.png palette has ${length / 3} entries, more than ` +
            `bit depth ${bitDepth} allows`,
        );
      }
      seenPlte = true;
    } else if (type === "IDAT") {
      if (colourType === 3 && !seenPlte) {
        fail("entry.png is a palette image with no PLTE chunk before its pixel data");
      }
      if (idatInterrupted) {
        fail("entry.png IDAT chunks are not consecutive; the pixel data is split");
      }
      seenIdat = true;
    } else if (type === "IEND") {
      if (length !== 0) {
        fail(`entry.png IEND chunk is ${length} bytes, not 0`);
      }
      if (crcAt + 4 !== bytes.length) {
        fail(`entry.png has ${bytes.length - (crcAt + 4)} trailing bytes after IEND`);
      }
      seenIend = true;
    } else if (seenIdat) {
      // Any other chunk between IDATs breaks the run of pixel data;
      // remember it so a later IDAT is caught above.
      idatInterrupted = true;
    }

    first = false;
    offset = crcAt + 4;
    if (seenIend) {
      break;
    }
  }

  if (!seenIend) {
    fail("entry.png ends without an IEND chunk; the file is truncated");
  }
  if (!seenIdat) {
    fail("entry.png has no IDAT chunk; there is no pixel data");
  }
}

function main(): void {
  const bytes = readSource(sourcePath());
  checkImage(bytes);

  const dir = outputDir();
  const target = join(dir, "entry.png");
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(target, bytes);
  } catch {
    fail(`cannot write the entry image to ${target}`);
  }

  // Read the copy back and compare it with the source, so a short or
  // mangled write is caught here rather than by the gate.
  let written: Buffer;
  try {
    written = readFileSync(target);
  } catch {
    return fail(`cannot read back the written entry image at ${target}`);
  }
  if (!written.equals(bytes)) {
    fail("the written entry.png differs from the repository image");
  }
  console.log(`wrote ${target} (${bytes.length} bytes)`);
}

main();
