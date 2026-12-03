import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildLoaderBootSector, stage2SectorCount,
  STAGE1_MARKER, STAGE1_READ_FAIL, MAX_STAGE2_SECTORS,
} from "../boot/stage1/loader.ts";
import {
  buildStage2Image, STAGE2_MARKER, A20_ON, A20_OFF, E820_MARKER,
  E820_BUFFER_SEG, E820_ENTRY_SIZE, SMAP_SIGNATURE, STAGE2_BASE,
} from "../boot/stage2/stage2.ts";
import { Asm16, R16, R8 } from "../tools/asm/real16.ts";
import { bootImage, qemuAvailable } from "../tools/qemu/run.ts";

/** First index of `needle` in `hay`, or -1. */
function indexOf(hay: Uint8Array, needle: Uint8Array): number {
  outer: for (let i = 0; i + needle.length <= hay.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (hay[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

const hex = (b: Uint8Array | number[]): string =>
  Buffer.from(b).toString("hex").replace(/(..)/g, "$1 ").trim();

test("step 04: real16 encodings for the stage-2 loader instructions are byte-exact", () => {
  const a = new Asm16({ org: 0 });
  a.movEAXImm32(0xe820);            // 66 B8 20 E8 00 00
  a.cmpEAXImm32(SMAP_SIGNATURE);    // 66 3D 53 4D 41 50
  a.orRR32(R16.dx, R16.dx);         // 66 09 D2
  a.xorRR32(R16.dx, R16.dx);        // 66 31 D2
  a.incR16(R16.bx);                 // FF C3
  a.shrAL(4);                       // C0 E8 04
  a.stoM8Raw(0x1234, R8.dl);        // 88 16 34 12
  a.movR8MRaw(0x1234, R8.dl);       // 8A 16 34 12
  a.stoRM16Raw(0x1234, R16.bx);     // 89 1E 34 12
  a.movR16MRaw(0x1234, R16.ax);     // 8B 06 34 12
  a.movM16IRaw(0x1234, 0x4321);     // C7 06 34 12 21 43
  const out = a.finish();
  assert.equal(hex(out), [
    "66 b8 20 e8 00 00",
    "66 3d 53 4d 41 50",
    "66 09 d2",
    "66 31 d2",
    "ff c3",
    "c0 e8 04",
    "88 16 34 12",
    "8a 16 34 12",
    "89 1e 34 12",
    "8b 06 34 12",
    "c7 06 34 12 21 43",
  ].join(" "));
});

test("step 04: stage 2 fits the 32 KiB budget and maps to whole sectors", () => {
  const s2 = buildStage2Image();
  assert.ok(s2.bytes.length > 0 && s2.bytes.length <= 32 * 1024,
    `stage 2 is ${s2.bytes.length} B`);
  assert.equal(s2.sectors, Math.ceil(s2.bytes.length / 512));
  assert.ok(s2.sectors <= MAX_STAGE2_SECTORS);
});

test("step 04: loader sector is 512 B, signed 0x55AA, with a valid DAP", () => {
  const s2 = buildStage2Image();
  const boot = buildLoaderBootSector(s2.bytes);
  assert.equal(boot.length, 512);
  assert.equal(boot[510], 0x55);
  assert.equal(boot[511], 0xaa);

  // DAP: size=16, reserved=0, sectors, offset=0, segment=0x07E0, LBA=1..
  const sectors = stage2SectorCount(s2.bytes);
  const dap = Uint8Array.from([
    16, 0,
    sectors & 0xff, (sectors >> 8) & 0xff,
    0x00, 0x00,                       // offset
    0xe0, 0x07,                       // segment 0x07E0 (linear 0x7E00)
    0x01, 0x00, 0x00, 0x00,           // LBA low = 1
    0x00, 0x00, 0x00, 0x00,           // LBA mid/high = 0
  ]);
  assert.ok(indexOf(boot, dap) >= 0, "DAP not found in loader sector");
  // INT 13h AH=42h must be present (CD 13 with B4 42 before it)
  assert.ok(indexOf(boot, Uint8Array.from([0xb4, 0x42, 0xcd, 0x13])) >= 0,
    "INT 13h AH=42h sequence not found");
});

test("step 04: stage 2 contains the A20 fast-gate sequence and the E820 loop", () => {
  const s2 = buildStage2Image();
  const b = s2.bytes;
  // in al,0x92; or al,0x02; and al,0xfe; out 0x92,al
  assert.ok(indexOf(b, Uint8Array.from([0xe4, 0x92, 0x0c, 0x02, 0x24, 0xfe, 0xe6, 0x92])) >= 0,
    "A20 fast-gate sequence not found");
  // mov eax,0xE820; mov ecx,24; int 15h
  assert.ok(indexOf(b, Uint8Array.from([
    0x66, 0xb8, 0x20, 0xe8, 0x00, 0x00,   // mov eax, 0xE820
    0x66, 0xb9, E820_ENTRY_SIZE, 0x00, 0x00, 0x00, // mov ecx, 24 (32-bit!)
    0xcd, 0x15,                           // int 15h
  ])) >= 0, "E820 call sequence not found");
  // cmp eax, 'SMAP'
  assert.ok(indexOf(b, Uint8Array.from([0x66, 0x3d,
    SMAP_SIGNATURE & 0xff, (SMAP_SIGNATURE >>> 8) & 0xff,
    (SMAP_SIGNATURE >>> 16) & 0xff, (SMAP_SIGNATURE >>> 24) & 0xff])) >= 0,
  "SMAP signature check not found");
});

test("step 04: stage 2 prints its marker, A20 status and E820 count", () => {
  const s2 = buildStage2Image();
  const text = Buffer.from(s2.bytes).toString("latin1");
  assert.ok(text.includes(STAGE2_MARKER), "stage-2 marker string missing");
  assert.ok(text.includes(A20_ON) && text.includes(A20_OFF), "A20 status strings missing");
  assert.ok(text.includes(E820_MARKER), "e820 marker string missing");
  assert.equal(STAGE2_BASE, 0x7e00);
  assert.equal(E820_BUFFER_SEG, 0x5000);
});

test("step 04: boots in QEMU: stage1 -> stage2, A20 verified, E820 collected", {
  skip: !qemuAvailable() && "qemu-system-i386 not installed",
}, async () => {
  const s2 = buildStage2Image();
  const boot = buildLoaderBootSector(s2.bytes);
  const disk = new Uint8Array(512 + s2.sectors * 512);
  disk.set(boot, 0);
  disk.set(s2.bytes, 512);
  // No untilSerial: the guest halts after printing, so run to the timeout and
  // capture the whole log (the E820 count trails the marker).
  const serial = await bootImage(disk, { timeoutMs: 3000 });
  const i1 = serial.indexOf(STAGE1_MARKER);
  const i2 = serial.indexOf(STAGE2_MARKER);
  assert.ok(i1 >= 0, `stage-1 marker missing, serial: ${JSON.stringify(serial)}`);
  assert.ok(i2 > i1, `stage-2 marker missing or out of order, serial: ${JSON.stringify(serial)}`);
  assert.ok(serial.includes(A20_ON) || serial.includes(A20_OFF),
    `A20 status missing, serial: ${JSON.stringify(serial)}`);
  assert.match(serial, new RegExp(`${E820_MARKER}[0-9A-F]{2}`),
    `e820 count missing, serial: ${JSON.stringify(serial)}`);
  assert.ok(!serial.includes(STAGE1_READ_FAIL), "stage-2 load failed");
});