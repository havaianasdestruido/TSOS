import { test } from "node:test";
import assert from "node:assert/strict";
import { Asm64, R64 } from "../tools/asm/long64.ts";
import { PagingBuilder, PAGE_FLAGS, makePte, indexPML4, indexPDPT } from "../tools/asm/paging.ts";
import { buildStage2 } from "../boot/stage2/stage2.ts";
import { buildDiskImage } from "../tools/image/disk.ts";

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

test("step 06: PML4 bootstrap identity maps and sets correct flags", () => {
  const { builder } = PagingBuilder.buildBootstrap({ identitySize: 2*1024*1024, mapHigherHalf: false });
  const pml4 = builder.getTable(0x1000)!;
  assert.equal(pml4.entries[0] & 0xFFFn, BigInt(PAGE_FLAGS.PRESENT | PAGE_FLAGS.WRITABLE));
  assert.equal((pml4.entries[0] >> 12n) & 0xFFFFFFn, 0x2n); // points to 0x2000
  const pd = builder.getTable(0x3000)!;
  assert.equal(pd.entries[0], BigInt(PAGE_FLAGS.PRESENT | PAGE_FLAGS.WRITABLE | PAGE_FLAGS.HUGE)); // 0x83 with phys 0
  assert.ok((pd.entries[0] & 0x80n) !== 0n, "PD entry should have PS bit for 2M page");
});

test("step 06: long64 encodings match SDM", () => {
  assert.equal(hex(new Asm64().movRI64(R64.rax, 0x1122334455667788n).finish()), "48b88877665544332211");
  assert.equal(hex(new Asm64().movRegCr(R64.rax, 3).finish()), "480f20d8");
  assert.equal(hex(new Asm64().movCrReg(3, R64.rax).finish()), "480f22d8");
  assert.equal(hex(new Asm64().wrmsr().finish()), "0f30");
  assert.equal(hex(new Asm64().rdmsr().finish()), "0f32");
});

test("step 06: paging helper helpers compute indices", () => {
  assert.equal(indexPML4(0n), 0);
  assert.equal(indexPML4(0xFFFF_FFFF_8000_0000n), 511);
  assert.equal(indexPDPT(0xFFFF_FFFF_8000_0000n), 510);
});

test("step 06: stage2 long-mode entry prints kmain marker", () => {
  const s = buildStage2();
  const str = Buffer.from(s).toString("latin1");
  assert.ok(str.includes("TSOS:stage2"), "stage2 should contain stage2 banner");
  assert.ok(str.includes("TSOS:kmain"), "stage2 should contain kmain banner");
  // Check that long mode far jump exists: EA with selector 0x18 => EA 00 8E 00 00 18 00
  const h = hex(s);
  assert.ok(h.includes("ea008e00001800"), "should have far jmp to long mode via selector 0x18");
});

test("step 06: disk image combines stage1+stage2 correctly", () => {
  const img = buildDiskImage();
  assert.equal(img[510], 0x55);
  assert.equal(img[511], 0xAA);
  assert.ok(img.length % 512 === 0);
  // Check that stage2 marker appears after first sector
  const s = Buffer.from(img).toString("latin1");
  assert.ok(s.includes("TSOS:stage1"));
  assert.ok(s.includes("TSOS:stage2"));
});
