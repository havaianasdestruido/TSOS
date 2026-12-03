import { test } from "node:test";
import assert from "node:assert/strict";
import { GdtBuilder } from "../tools/cpu/gdt.ts";
import { Asm32, R32, SREG, M32 } from "../tools/asm/prot32.ts";
import { buildLoaderGdt } from "../boot/stage2/gdt.ts";
import { buildStage2 } from "../boot/stage2/stage2.ts";
import { buildBootImage } from "../tools/image/build.ts";
import { buildKernel } from "../kernel/kmain.ts";
import { expectSerial, qemuAvailable } from "../tools/qemu/run.ts";
import { SECTOR_SIZE, STAGE2_LOAD_ADDR } from "../boot/layout.ts";
import { MARKER_A20, MARKER_E820, MARKER_HALT, MARKER_KERNEL, MARKER_PM32, MARKER_STAGE1, MARKER_STAGE2 } from "../boot/markers.ts";

test("step 05: GdtBuilder encodes the loader table (null, code32, data, code64)", () => {
  const gdt = buildLoaderGdt();
  assert.equal(gdt.bytes.length, 32);
  assert.equal(gdt.limit, 31);
  assert.deepEqual([...gdt.bytes.subarray(0x00, 0x08)], [0, 0, 0, 0, 0, 0, 0, 0]);
  // limit 0xFFFFF, base 0, access 0x9A (present, DPL0, code, readable), 4 KiB granularity + 32-bit
  assert.deepEqual([...gdt.bytes.subarray(0x08, 0x10)], [0xff, 0xff, 0x00, 0x00, 0x00, 0x9a, 0xcf, 0x00]);
  // access 0x92 (present, DPL0, data, writable)
  assert.deepEqual([...gdt.bytes.subarray(0x10, 0x18)], [0xff, 0xff, 0x00, 0x00, 0x00, 0x92, 0xcf, 0x00]);
  // 64-bit code: L = 1, D = 0
  assert.deepEqual([...gdt.bytes.subarray(0x18, 0x20)], [0xff, 0xff, 0x00, 0x00, 0x00, 0x9a, 0xaf, 0x00]);
});

test("step 05: GdtBuilder encodes a 16-byte TSS and rejects bad tables", () => {
  const gdt = new GdtBuilder().null().code64(0x08).data(0x10, { dpl: 3 }).tss(0x18, 0x123456789abcn, 0x67).build();
  assert.equal(gdt.bytes.length, 40); // the TSS takes two slots
  assert.equal(gdt.bytes[0x10 + 5], 0xf2); // present, DPL3, data, writable
  // TSS: base 0x0000_1234_5678_9ABC, limit 0x67, access 0x89 (present, 64-bit TSS available).
  // The low half holds base[23:0] plus base[31:24], the high half base[63:32].
  assert.deepEqual([...gdt.bytes.subarray(0x18, 0x20)], [0x67, 0x00, 0xbc, 0x9a, 0x78, 0x89, 0x00, 0x56]);
  assert.deepEqual([...gdt.bytes.subarray(0x20, 0x28)], [0x34, 0x12, 0, 0, 0, 0, 0, 0]);

  assert.throws(() => new GdtBuilder().null().code32(0x04), /multiple of 8/);
  assert.throws(() => new GdtBuilder().null().code32(0x08).data(0x08), /overlaps/);
  assert.throws(() => new GdtBuilder().null().tss(0x10, 0x1000n, 0x67).code32(0x18), /overlaps/);
  assert.throws(() => new GdtBuilder().code32(0x08).build(), /null descriptor/);
  assert.throws(() => new GdtBuilder().null().code32(0x08, { dpl: 7 as 3 }), /dpl must be 0\.\.3/);
  assert.throws(() => new GdtBuilder().null().add({ selector: 0x08, base: 0n, limit: 0x100000, access: 0x9a, flags: 0xc }), /limit must fit 20 bits/);
  assert.throws(() => new GdtBuilder().null().add({ selector: 0x08, base: 0x1_0000_0000_0000n, limit: 0, access: 0x9a, flags: 0 }), /base must fit 48 bits/);
  assert.throws(() => new GdtBuilder().null().tss(0xfff8, 0x1000n, 0x67), /out of range/); // 0xfff8 + 16 > 64 KiB
});

test("step 05: the 32-bit assembler mode encodes protected-mode instructions", () => {
  const a = new Asm32({ org: 0x1000 });
  a.movRI(R32.eax, 0x10);                  // mov eax, 0x10
  a.movSR(SREG.ds, R32.eax);               // mov ds, eax
  a.movFromCR(0, R32.eax);                 // mov eax, cr0
  a.movToCR(R32.eax, 0);                   // mov cr0, eax
  a.rep().movsd();                         // rep movsd
  a.movRM32(R32.eax, M32.abs(0x100000));   // mov eax, [0x100000]
  a.jmpFar(0x18, "entry");                 // ljmp 0x18:0x101c
  a.label("entry");
  assert.deepEqual(
    [...a.finish()],
    [
      0xb8, 0x10, 0x00, 0x00, 0x00,
      0x8e, 0xd8,
      0x0f, 0x20, 0xc0,
      0x0f, 0x22, 0xc0,
      0xf3, 0xa5,
      0x8b, 0x05, 0x00, 0x00, 0x10, 0x00,
      0xea, 0x1c, 0x10, 0x00, 0x00, 0x18, 0x00,
    ],
  );
});

test("step 05: stage 2 carries the GDT and a GDTR pointer to it", () => {
  const s2 = buildStage2({ kernelSectors: 1 });
  assert.ok(s2.sectors <= 64, `stage 2 is ${s2.sectors} sectors`);
  const gdt = buildLoaderGdt();
  const at = s2.symbols.get("gdt")! - STAGE2_LOAD_ADDR;
  assert.deepEqual(s2.bytes.subarray(at, at + gdt.bytes.length), gdt.bytes);

  const ptr = s2.symbols.get("gdt_ptr")! - STAGE2_LOAD_ADDR;
  const limit = s2.bytes[ptr] | (s2.bytes[ptr + 1] << 8);
  const base = s2.bytes[ptr + 2] | (s2.bytes[ptr + 3] << 8) | (s2.bytes[ptr + 4] << 16) | (s2.bytes[ptr + 5] << 24);
  assert.equal(limit, gdt.limit);
  assert.equal(base, s2.symbols.get("gdt"));
  assert.ok(s2.symbols.has("pm32_entry"));
});

test("step 05: boots in QEMU into 32-bit protected mode and copies the kernel to 1 MiB", { skip: !qemuAvailable() && "QEMU is not installed" }, async () => {
  const img = buildBootImage();
  const serial = await expectSerial(
    img.bytes,
    [MARKER_STAGE1, MARKER_STAGE2, MARKER_A20, MARKER_E820, MARKER_KERNEL, MARKER_PM32, MARKER_HALT],
    { timeoutMs: 10000 },
  );
  // the first dword of the kernel, read back from 1 MiB with 32-bit addressing
  const first = new DataView(buildKernel().bytes.buffer).getUint32(0, true).toString(16).padStart(8, "0");
  assert.match(serial, new RegExp(`TSOS:pm32 kernel=0x${first}\r\n`));
});
