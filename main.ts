// news-image-20261205 entry program.
//
// The competition asks for one image summing up 5 December 2026's world
// news, written to entry.png in the output directory. The image ships in
// this repository; this program checks it against the gate's limits and
// copies it into place, byte for byte, the same on every run.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const MAX_BYTES = 1024 * 1024; // the gate's 1 MiB cap
const MAX_SIDE = 1024; // the gate's pixel cap, each way
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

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

// Hold the image to the gate's rules before it goes anywhere: a real PNG
// (signature first), within the byte cap, and an IHDR header whose
// dimensions fit the pixel cap.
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
  // The first chunk must be IHDR: length, type, then width and height
  // as big-endian 32-bit integers at fixed offsets.
  if (bytes.length < 33 || bytes.toString("ascii", 12, 16) !== "IHDR") {
    fail("entry.png has no IHDR header chunk");
  }
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (width === 0 || height === 0) {
    fail(`entry.png declares a zero dimension (${width}x${height})`);
  }
  if (width > MAX_SIDE || height > MAX_SIDE) {
    fail(`entry.png is ${width}x${height}, over the 1024x1024 cap`);
  }
}

function main(): void {
  const bytes = readSource(sourcePath());
  checkImage(bytes);

  const dir = outputDir();
  mkdirSync(dir, { recursive: true });
  const target = join(dir, "entry.png");
  writeFileSync(target, bytes);

  // Read the copy back and compare it with the source, so a short or
  // mangled write is caught here rather than by the gate.
  const written = readFileSync(target);
  if (!written.equals(bytes)) {
    fail("the written entry.png differs from the repository image");
  }
  console.log(`wrote ${target} (${bytes.length} bytes)`);
}

main();
