import { test } from "node:test";
import assert from "node:assert/strict";
import { buildStage1 } from "../boot/stage1/boot.ts";
import { buildStage2 } from "../boot/stage2/stage2.ts";
import { buildBootImage } from "../tools/image/build.ts";
import { expectSerial, qemuAvailable } from "../tools/qemu/run.ts";
import { DAP_LBA_OFF, DAP_OFFSET_OFF, DAP_SECTORS_OFF, DAP_SEGMENT_OFF, DAP_SIZE } from "../boot/dap.ts";
import {
  KERNEL_BUFFER_ADDR,
  KERNEL_LBA,
  SECTOR_SIZE,
  STAGE1_LOAD_ADDR,
  STAGE2_LBA,
  STAGE2_LOAD_ADDR,
  STAGE2_MAX_SECTORS,
} from "../boot/layout.ts";
import { MARKER_A20, MARKER_E820, MARKER_HALT, MARKER_KERNEL, MARKER_STAGE1, MARKER_STAGE2 } from "../boot/markers.ts";
import { E820_USABLE } from "../kernel/abi/bootinfo.ts";

const u16 = (b: Uint8Array, at: number): number => b[at] | (b[at + 1] << 8);
const u64 = (b: Uint8Array, at: number): bigint =>
  b.subarray(at, at + 8).reduce((v, x, i) => v + (BigInt(x) << BigInt(8 * i)), 0n);
const text = (b: Uint8Array): string => Buffer.from(b).toString("latin1");

test("step 04: stage 1 is one sector, signed 0x55AA, and reads stage 2 with INT 13h AH=42h", () => {
  const { bytes, symbols } = buildStage1(3);
  assert.equal(bytes.length, SECTOR_SIZE);
  assert.equal(bytes[SECTOR_SIZE - 2], 0x55);
  assert.equal(bytes[SECTOR_SIZE - 1], 0xaa);
  assert.ok(text(bytes).includes(MARKER_STAGE1));

  const dap = symbols.get("dap")! - STAGE1_LOAD_ADDR;
  assert.equal(bytes[dap], DAP_SIZE);
  assert.equal(u16(bytes, dap + DAP_SECTORS_OFF), 3);
  assert.equal(u16(bytes, dap + DAP_OFFSET_OFF), STAGE2_LOAD_ADDR & 0x0f);
  assert.equal(u16(bytes, dap + DAP_SEGMENT_OFF), STAGE2_LOAD_ADDR >>> 4);
  assert.equal(u64(bytes, dap + DAP_LBA_OFF), BigInt(STAGE2_LBA));
});

test("step 04: stage 2 fits its 32 KiB region and reads the kernel payload into the low buffer", () => {
  const s2 = buildStage2({ kernelSectors: 7 });
  assert.ok(s2.sectors >= 1 && s2.sectors <= STAGE2_MAX_SECTORS, `stage 2 is ${s2.sectors} sectors`);
  assert.equal(s2.symbols.get("stage2_entry"), STAGE2_LOAD_ADDR);

  const dap = s2.symbols.get("dap_kernel")! - STAGE2_LOAD_ADDR;
  assert.equal(s2.bytes[dap], DAP_SIZE);
  assert.equal(u16(s2.bytes, dap + DAP_SECTORS_OFF), 7);
  assert.equal(u16(s2.bytes, dap + DAP_OFFSET_OFF), KERNEL_BUFFER_ADDR & 0x0f);
  assert.equal(u16(s2.bytes, dap + DAP_SEGMENT_OFF), KERNEL_BUFFER_ADDR >>> 4);
  assert.equal(u64(s2.bytes, dap + DAP_LBA_OFF), BigInt(KERNEL_LBA));

  const t = text(s2.bytes);
  for (const marker of [MARKER_STAGE2, MARKER_A20, MARKER_E820, MARKER_KERNEL]) {
    assert.ok(t.includes(marker), `stage 2 must contain ${marker}`);
  }
});

test("step 04: the disk image is stage 1 | stage 2 (padded) | kernel payload", () => {
  const kernel = new Uint8Array(3 * SECTOR_SIZE + 17).fill(0xa5);
  const img = buildBootImage({ kernel });
  assert.equal(img.kernelSectors, 4);
  assert.equal(img.bytes.length, (KERNEL_LBA + 4) * SECTOR_SIZE);

  const s2 = buildStage2({ kernelSectors: 4 });
  assert.deepEqual(img.bytes.subarray(0, SECTOR_SIZE), buildStage1(s2.sectors).bytes);
  assert.deepEqual(img.bytes.subarray(STAGE2_LBA * SECTOR_SIZE, STAGE2_LBA * SECTOR_SIZE + s2.bytes.length), s2.bytes);
  const padding = img.bytes.subarray((STAGE2_LBA + s2.sectors) * SECTOR_SIZE, KERNEL_LBA * SECTOR_SIZE);
  assert.ok(padding.every((b) => b === 0), "the rest of the stage 2 region is zero");
  assert.deepEqual(img.bytes.subarray(KERNEL_LBA * SECTOR_SIZE, KERNEL_LBA * SECTOR_SIZE + kernel.length), kernel);
});

test("step 04: boots in QEMU: stage1 -> stage2 -> A20 -> E820 -> kernel on COM1", { skip: !qemuAvailable() && "QEMU is not installed" }, async () => {
  const img = buildBootImage();
  const serial = await expectSerial(
    img.bytes,
    [MARKER_STAGE1, MARKER_STAGE2, MARKER_A20, MARKER_E820, MARKER_KERNEL, MARKER_HALT],
    { timeoutMs: 10000 },
  );
  assert.doesNotMatch(serial, /failed|error|unsupported/);
  const sectors = img.kernelSectors.toString(16).padStart(4, "0");
  assert.match(serial, new RegExp(`TSOS:kernel sectors=0x${sectors}\r\n`));

  const count = Number.parseInt(/TSOS:e820 entries=0x([0-9a-f]{4})/.exec(serial)![1], 16);
  assert.ok(count >= 2, `only ${count} E820 entries`);
  const entries = [...serial.matchAll(/E820 base=0x([0-9a-f]{16}) len=0x([0-9a-f]{16}) type=0x([0-9a-f]{8}) attrs=0x([0-9a-f]{8})/g)].map((m) => ({
    base: BigInt(`0x${m[1]}`),
    len: BigInt(`0x${m[2]}`),
    type: Number.parseInt(m[3], 16),
    attrs: Number.parseInt(m[4], 16),
  }));
  assert.equal(entries.length, count);
  const usable = entries.filter((e) => e.type === E820_USABLE);
  assert.ok(usable.some((e) => e.base === 0n && e.len >= 0x9fc00n), "the first 640 KiB must be usable");
  const total = usable.reduce((sum, e) => sum + e.len, 0n);
  assert.ok(total >= 60n * 1024n * 1024n, `usable memory is ${total} bytes, expected about 64 MiB`);
});
