import { test } from "node:test";
import assert from "node:assert/strict";
import { Asm32, R32, SREG32 } from "../tools/asm/prot32.ts";
import { buildStage1Loader } from "../boot/stage1/loader.ts";
import { buildStage2, buildBootDisk, PROT32_MARKER } from "../boot/stage2/stage2.ts";
import { bootImage, qemuAvailable } from "../tools/qemu/run.ts";

test("step 05: Asm32 encodings match Intel SDM", () => {
  const a = new Asm32({ org: 0x8200 });
  a.cli()
    .movRI(R32.eax, 0x12345678)
    .movSR(SREG32.ds, R32.eax)
    .xorRR(R32.ecx, R32.ecx)
    .orRI(R32.eax, 0x80000000)
    .repStosd()
    .rdmsr()
    .wrmsr()
    .hlt();
  const b = a.finish();
  assert.deepEqual([...b.slice(0, 6)], [0xfa, 0xb8, 0x78, 0x56, 0x34, 0x12]);
  assert.deepEqual([...b.slice(6, 8)], [0x8e, 0xd8]); // mov ds, eax
  assert.deepEqual([...b.slice(8, 10)], [0x31, 0xc9]); // xor ecx, ecx
  assert.deepEqual([...b.slice(10, 16)], [0x81, 0xc8, 0x00, 0x00, 0x00, 0x80]); // or eax, 0x80000000
  assert.deepEqual([...b.slice(16, 18)], [0xf3, 0xab]); // rep stosd
  assert.deepEqual([...b.slice(18, 22)], [0x0f, 0x32, 0x0f, 0x30]); // rdmsr, wrmsr
  assert.equal(b[22], 0xf4); // hlt
});

test("step 05: Asm32 labels, rel32 call, and abs32 fixups", () => {
  const a = new Asm32({ org: 0x1000 });
  a.call("fn").movRL(R32.esi, "data").hlt();
  a.label("fn").ret();
  a.label("data").dd(0xdeadbeef);
  const b = a.finish();
  // call at 0 (5 bytes) -> fn at 11 -> rel32 = 11 - 5 = 6
  assert.equal(b[0], 0xe8);
  assert.equal(b[1], 6);
  // mov esi, abs32(data) -> data at 12 -> 0x100c
  assert.equal(b[5], 0xbe);
  assert.equal(b[6], 0x0c);
  assert.equal(b[7], 0x10);
});

test("step 05: QEMU enters 32-bit protected mode and prints TSOS:prot32", { skip: !qemuAvailable("x86_64") && "qemu-system-x86_64 not installed" }, async () => {
  const s2 = buildStage2();
  const disk = buildBootDisk(buildStage1Loader(s2.length / 512), s2);
  const serial = await bootImage(disk, { arch: "x86_64", untilSerial: "TSOS:prot32" });
  assert.ok(serial.includes(PROT32_MARKER.trim()), `serial was: ${JSON.stringify(serial)}`);
});
