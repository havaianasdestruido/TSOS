import { test } from "node:test";
import assert from "node:assert/strict";
import { Asm32, R32 } from "../tools/asm/prot32.ts";
import { GdtBuilder, encodeGdtEntry, GDT_ACCESS, GDT_FLAGS } from "../tools/asm/gdt.ts";
import { buildStage2 } from "../boot/stage2/stage2.ts";

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

test("step 05: GDT descriptors match Intel SDM values", () => {
  const code = encodeGdtEntry(0, 0xFFFFF, GDT_ACCESS.CODE_KERNEL, GDT_FLAGS.GRAN_4K_32);
  assert.equal(code.toString(16), (0x00CF9A000000FFFFn).toString(16));
  const data = encodeGdtEntry(0, 0xFFFFF, GDT_ACCESS.DATA_KERNEL, GDT_FLAGS.GRAN_4K_32);
  assert.equal(data.toString(16), (0x00CF92000000FFFFn).toString(16));
});

test("step 05: GdtBuilder produces standard kernel GDT", () => {
  const g = new GdtBuilder();
  g.addEntry(0, 0xFFFFF, GDT_ACCESS.CODE_KERNEL, GDT_FLAGS.GRAN_4K_32);
  g.addEntry(0, 0xFFFFF, GDT_ACCESS.DATA_KERNEL, GDT_FLAGS.GRAN_4K_32);
  const bytes = g.build();
  assert.equal(bytes.length, 24); // null +2
  assert.equal(bytes[0], 0);
  // check second entry (code) bytes little endian: FF FF 00 00 00 9A CF 00
  assert.deepEqual(bytes.slice(8,16), Uint8Array.from([0xFF,0xFF,0x00,0x00,0x00,0x9A,0xCF,0x00]));
});

test("step 05: prot32 encodings match SDM", () => {
  assert.equal(hex(new Asm32().movRI(R32.eax, 0x12345678).finish()), "b878563412");
  assert.equal(hex(new Asm32().movEaxCr0().finish()), "0f20c0");
  assert.equal(hex(new Asm32().movCr0Eax().finish()), "0f22c0");
  assert.equal(hex(new Asm32().lgdt(0x1000).finish()), "0f011500100000");
  assert.ok(hex(new Asm32().movRI(R32.eax, 0x10).movSR(3 as any, R32.eax).finish()).startsWith("b810000000"), "mov eax,0x10 should be b810000000");
});

test("step 05: protected mode far jump encoding", () => {
  const a = new Asm32({ org: 0x7E00 });
  a.farJmp(0x08, 0x8600);
  assert.equal(hex(a.finish()), "ea008600000800");
});

test("step 05: stage2 GDT transitions correctly", () => {
  const s = buildStage2();
  assert.ok(s.length >= 4096);
  // Check GDT at 0x1800 contains expected code descriptor
  const gdt = s.slice(0x1800, 0x1800+16);
  const h = hex(gdt);
  assert.ok(h.includes("ffff0000009acf00"), "GDT should contain kernel code descriptor");
});
