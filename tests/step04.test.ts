import { test } from "node:test";
import assert from "node:assert/strict";
import { buildStage1Loader, STAGE1_MARKER } from "../boot/stage1/loader.ts";
import { buildStage2, buildBootDisk, STAGE2_MARKER, E820_MARKER } from "../boot/stage2/stage2.ts";
import { bootImage, qemuAvailable } from "../tools/qemu/run.ts";

test("step 04: stage 1 loader is 512 bytes with 0x55AA signature", () => {
  const s1 = buildStage1Loader(4);
  assert.equal(s1.length, 512);
  assert.equal(s1[510], 0x55);
  assert.equal(s1[511], 0xaa);
});

test("step 04: boot disk combines stage 1 and sector-aligned stage 2", () => {
  const s2 = buildStage2();
  assert.equal(s2.length % 512, 0);
  const s1 = buildStage1Loader(s2.length / 512);
  const disk = buildBootDisk(s1, s2);
  assert.equal(disk.length, 512 + s2.length);
  assert.equal(disk[510], 0x55);
  assert.equal(disk[511], 0xaa);
});

test("step 04: QEMU boots stage 1 -> stage 2 (A20 + E820)", { skip: !qemuAvailable("x86_64") && "qemu-system-x86_64 not installed" }, async () => {
  const s2 = buildStage2();
  const disk = buildBootDisk(buildStage1Loader(s2.length / 512), s2);
  const serial = await bootImage(disk, { arch: "x86_64", untilSerial: "TSOS:e820" });
  assert.ok(serial.includes(STAGE1_MARKER.trim()), `missing stage1: ${JSON.stringify(serial)}`);
  assert.ok(serial.includes(STAGE2_MARKER.trim()), `missing stage2: ${JSON.stringify(serial)}`);
  assert.ok(serial.includes(E820_MARKER.trim()), `missing e820: ${JSON.stringify(serial)}`);
});
