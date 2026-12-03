import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildStage2Image, STAGE2_MARKER, PM32_MARKER, STAGE2_BASE,
} from "../boot/stage2/stage2.ts";
import {
  GDT_NULL, GDT_CODE32, GDT_DATA32, GDT_CODE64,
  SEL_CODE32, SEL_DATA32, SEL_CODE64, encodeGdt,
} from "../boot/stage2/gdt.ts";
import { Asm32, R32 } from "../tools/asm/prot32.ts";
import { buildLoaderBootSector } from "../boot/stage1/loader.ts";
import { bootImage, qemuAvailable } from "../tools/qemu/run.ts";

function indexOf(hay: Uint8Array, needle: Uint8Array): number {
  outer: for (let i = 0; i + needle.length <= hay.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (hay[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

const hex = (b: Uint8Array): string =>
  Buffer.from(b).toString("hex").replace(/(..)/g, "$1 ").trim();

test("step 05: GDT descriptors and selectors are byte-exact", () => {
  assert.deepEqual([...GDT_NULL], [0, 0, 0, 0, 0, 0, 0, 0]);
  // Layout: [limit 0..15][base 0..23][access][flags+limit16..19][base24..31].
  // code32: limit 0xFFFFF, base 0, access 0x9A (present, DPL0, S, code),
  // flags 0xCF (G=1, D/B=1, B=1 + limit16..19 = 0xF).
  assert.deepEqual([...GDT_CODE32], [0xff, 0xff, 0x00, 0x00, 0x00, 0x9a, 0xcf, 0x00]);
  // data32: access 0x92 (writable data), flags 0xCF
  assert.deepEqual([...GDT_DATA32], [0xff, 0xff, 0x00, 0x00, 0x00, 0x92, 0xcf, 0x00]);
  // code64: L=1, D/B=0 -> flags 0x2F (limit/base ignored in long mode)
  assert.deepEqual([...GDT_CODE64], [0xff, 0xff, 0x00, 0x00, 0x00, 0x9a, 0x2f, 0x00]);
  assert.equal(SEL_CODE32, 0x08);
  assert.equal(SEL_DATA32, 0x10);
  assert.equal(SEL_CODE64, 0x18);
  assert.equal(encodeGdt([GDT_NULL, GDT_CODE32]).length, 16);
  assert.throws(() => encodeGdt([GDT_NULL.slice(0, 7)]), /expected 8/);
});

test("step 05: prot32 encodings are byte-exact", () => {
  const a = new Asm32({ org: 0 });
  a.movRI(R32.eax, 0x3000);            // B8 00 30 00 00
  a.movCRN(3, R32.eax);                // 0F 22 D8  (mov cr3, eax)
  a.movRNCR(R32.eax, 4);               // 0F 20 E0  (mov eax, cr4)
  a.orEAXImm32(0x20);                  // 0D 20 00 00 00
  a.movCRN(4, R32.eax);                // 0F 22 E0  (mov cr4, eax)
  a.movECXImm32(0xc0000080);           // B9 80 00 00 C0
  a.movRI(R32.eax, 0x100);             // B8 00 01 00 00  (EFER.LME)
  a.xorRR(R32.edx, R32.edx);           // 31 D2
  a.wrmsr();                           // 0F 32
  a.movRNCR(R32.eax, 0);               // 0F 20 C0  (mov eax, cr0)
  a.orEAXImm32(0x80000000);            // 0D 00 00 00 80
  a.movCRN(0, R32.eax);                // 0F 22 C0  (mov cr0, eax)
  a.jmpFarImm(SEL_CODE64, 0x1234);     // EA 34 12 00 00 18 00
  assert.equal(hex(a.finish()), [
    "b8 00 30 00 00", "0f 22 d8",
    "0f 20 e0", "0d 20 00 00 00", "0f 22 e0",
    "b9 80 00 00 c0", "b8 00 01 00 00", "31 d2", "0f 32",
    "0f 20 c0", "0d 00 00 00 80", "0f 22 c0",
    "ea 34 12 00 00 18 00",
  ].join(" "));
});

test("step 05: stage 2 contains the protected-mode switch and a valid GDTR/GDT", () => {
  const s2 = buildStage2Image();
  const b = s2.bytes;

  // lgdt [gdtr] somewhere in the image
  assert.ok(indexOf(b, Uint8Array.from([0x0f, 0x01, 0x16])) >= 0, "lgdt not found");

  // The PM-switch block: cli; mov eax,cr0; or eax,1; mov cr0,eax; jmp far 0x08:...
  const pmSwitch = Uint8Array.from([
    0xfa,                             // cli
    0x0f, 0x20, 0xc0,                 // mov eax, cr0
    0x66, 0x0d, 0x01, 0x00, 0x00, 0x00, // or eax, 1 (PE) — 66 prefix required
    0x0f, 0x22, 0xc0,                 // mov cr0, eax
    0xea,                             // jmp far (offset+selector follow)
  ]);
  const at = indexOf(b, pmSwitch);
  assert.ok(at >= 0, "PM switch sequence not found");
  // The far jump target must be SEL_CODE32 (0x08) and a plausible address.
  const sel = b[at + pmSwitch.length + 2] | (b[at + pmSwitch.length + 3] << 8);
  assert.equal(sel, SEL_CODE32, "far jump selector is not SEL_CODE32");
  const target = b[at + pmSwitch.length] | (b[at + pmSwitch.length + 1] << 8);
  assert.ok(target >= STAGE2_BASE && target < STAGE2_BASE + 32 * 1024,
    `far jump target out of stage-2 range: ${target}`);

  // GDTR + GDT data: limit (size-1) followed by base pointing at the table.
  // Step 06 appends the code64 descriptor, so the table is 4 entries wide.
  const gdt = encodeGdt([GDT_NULL, GDT_CODE32, GDT_DATA32, GDT_CODE64]);
  const g = indexOf(b, gdt);
  assert.ok(g >= 0, "GDT table not found in stage 2");
  assert.ok(g >= 6, "GDT too close to image start for a preceding GDTR");
  const limit = b[g - 6] | (b[g - 5] << 8);
  assert.equal(limit, gdt.length - 1, "GDTR limit != GDT size - 1");
  const base = (b[g - 4]) | (b[g - 3] << 8) | (b[g - 2] << 16) | (b[g - 1] << 24);
  assert.equal(base, STAGE2_BASE + g, "GDTR base != GDT address");
});

test("step 05: stage 2 still fits the budget and the loader loads it whole", () => {
  const s2 = buildStage2Image();
  assert.ok(s2.bytes.length <= 32 * 1024);
  // pm32At must point inside the image, exactly at the 32-bit body, whose
  // first instructions reload the data segments in protected mode:
  //   mov ax, SEL_DATA32 (66 B8 10 00); mov ds/es/ss, ax (66 8E D8/C0/D0)
  const off = s2.pm32At - STAGE2_BASE;
  assert.ok(off > 0 && off < s2.bytes.length, "pm32At outside the image");
  assert.deepEqual(
    [...s2.bytes.subarray(off, off + 4 + 3 + 3 + 3)],
    [
      0x66, 0xb8, 0x10, 0x00,         // mov ax, SEL_DATA32
      0x66, 0x8e, 0xd8,               // mov ds, ax
      0x66, 0x8e, 0xc0,               // mov es, ax
      0x66, 0x8e, 0xd0,               // mov ss, ax
    ],
    "pm32At does not point at the 32-bit body's segment reload",
  );
  const boot = buildLoaderBootSector(s2.bytes);
  assert.equal(boot.length, 512);
  assert.equal(boot[511], 0xaa);
});

test("step 05: boots in QEMU: stage1 -> stage2 -> protected mode marker", {
  skip: !qemuAvailable() && "qemu-system-i386 not installed",
}, async () => {
  const s2 = buildStage2Image();
  const boot = buildLoaderBootSector(s2.bytes);
  const disk = new Uint8Array(512 + s2.sectors * 512);
  disk.set(boot, 0);
  disk.set(s2.bytes, 512);
  const serial = await bootImage(disk, { timeoutMs: 3000 });
  const i1 = serial.indexOf("TSOS:stage1");
  const i2 = serial.indexOf(STAGE2_MARKER);
  const i3 = serial.indexOf(PM32_MARKER);
  assert.ok(i1 >= 0 && i2 > i1 && i3 > i2,
    `marker order broken, serial: ${JSON.stringify(serial)}`);
});