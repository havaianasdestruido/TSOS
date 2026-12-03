import { test } from "node:test";
import assert from "node:assert/strict";
import { buildStage1 } from "../boot/stage1/stage1.ts";
import { buildA20EnableStub } from "../boot/stage2/a20.ts";
import { buildE820Stub, E820_SMAP } from "../boot/stage2/e820.ts";
import { buildDap } from "../boot/stage2/disk.ts";
import { Asm16 } from "../tools/asm/real16.ts";

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

test("step 04: stage1 loads stage2 via INT13 AH=42h with DAP and boot signature", () => {
  const s = buildStage1({ stage2Sectors: 16, stage2Lba: 1 });
  assert.equal(s.length, 512);
  assert.equal(s[510], 0x55);
  assert.equal(s[511], 0xaa);
  const h = hex(s);
  // Must contain INT13 (CD13) and mov ah,0x42 (B442)
  assert.ok(h.includes("b442"), "stage1 should set AH=0x42");
  assert.ok(h.includes("cd13"), "stage1 should use INT 13h");
  // DAP size 0x10 and sectors 16 => bytes 10 00 10 00
  assert.ok(h.includes("10001000"), "DAP should have size 0x10 and sectors 16");
});

test("step 04: DAP structure is 16 bytes with correct layout", () => {
  const d = buildDap({ lba: 1, sectors: 16, loadAddr: 0x7E00, loadSeg: 0 });
  assert.equal(d.length, 16);
  assert.equal(d[0], 0x10);
  assert.equal(d[1], 0x00);
  assert.equal(d[2], 16);
  assert.equal(d[3], 0);
  assert.equal(d[4], 0x00);
  assert.equal(d[5], 0x7E);
  assert.equal(d[6], 0x00);
  assert.equal(d[7], 0x00);
  assert.equal(d[8], 1);
});

test("step 04: A20 enable stub contains BIOS, KBC and fast-gate sequences", () => {
  const stub = buildA20EnableStub();
  const h = hex(stub);
  // BIOS INT15 AX=2401 => B8 01 24 CD15
  assert.ok(h.includes("b80124") || h.includes("b80124cd15".toLowerCase()), "should have mov ax,0x2401");
  assert.ok(h.includes("cd15"), "should have int 0x15");
  // KBC: out 0x64, al D1 (E6 64 with al D1 = B0 D1 E6 64)
  assert.ok(h.includes("b0d1e664") || h.includes("e664"), "should have KBC sequence");
  // Fast gate: in al,0x92 (E4 92), or al,2 (0C02), out 0x92 (E6 92)
  assert.ok(h.includes("e492"), "should have in al,0x92");
  assert.ok(h.includes("e692"), "should have out 0x92,al");
});

test("step 04: E820 stub contains SMAP and INT15 E820 pattern", () => {
  const stub = buildE820Stub(0x6000, 0x5FF0);
  const h = hex(stub);
  // mov eax,0xE820 => 66 B8 20 E8 00 00 (with prefix)
  assert.ok(h.includes("66b820e8"), "should set EAX=0xE820");
  // edx = SMAP 0x534D4150 => 66 BA 50 41 4D 53 ?
  assert.ok(h.toLowerCase().includes("534d4150") || h.includes("50414d53"), "should have SMAP");
  assert.ok(h.includes("cd15"), "should have int 0x15 for E820");
});

test("step 04: Asm16 extensions encode 32-bit ops correctly", () => {
  const a = new Asm16();
  a.movRI32(0 as any, 0xE820);
  assert.equal(hex(a.finish()), "66b820e80000");
  const b = new Asm16();
  b.movEaxCr0();
  assert.equal(hex(b.finish()), "660f20c0");
  const c = new Asm16();
  c.lgdtDirect(0x1000);
  assert.equal(hex(c.finish()), "0f01160010");
});
