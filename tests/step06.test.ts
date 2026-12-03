import { test } from "node:test";
import assert from "node:assert/strict";
import { Asm64, R64 } from "../tools/asm/long64.ts";
import { buildStage1Loader } from "../boot/stage1/loader.ts";
import { buildStage2, buildBootDisk, LONG64_MARKER } from "../boot/stage2/stage2.ts";
import { bootImage, qemuAvailable } from "../tools/qemu/run.ts";

test("step 06: Asm64 encodings match AMD64/Intel 64 SDM", () => {
  const a = new Asm64({ org: 0xffffffff80000000n });
  a.movRI64(R64.rax, 0x1122334455667788n)
    .movRR(R64.r8, R64.rax)
    .pushR(R64.r15)
    .popR(R64.r15)
    .syscall()
    .sysretq();
  const b = a.finish();
  // mov rax, imm64: 48 b8 + 8 bytes LE
  assert.deepEqual([...b.slice(0, 10)], [0x48, 0xb8, 0x88, 0x77, 0x66, 0x55, 0x44, 0x33, 0x22, 0x11]);
  // mov r8, rax: REX.WB (0x49) 89 c0
  assert.deepEqual([...b.slice(10, 13)], [0x49, 0x89, 0xc0]);
  // push r15 (41 57), pop r15 (41 5f)
  assert.deepEqual([...b.slice(13, 17)], [0x41, 0x57, 0x41, 0x5f]);
  // syscall (0f 05), sysretq (48 0f 07)
  assert.deepEqual([...b.slice(17, 22)], [0x0f, 0x05, 0x48, 0x0f, 0x07]);
});

test("step 06: Asm64 abs64 label fixup", () => {
  const a = new Asm64({ org: 0x8400 });
  a.movRL64(R64.rsi, "msg").hlt().label("msg").asciz("hi");
  const b = a.finish();
  // mov rsi, 0x840b (10 bytes mov + 1 byte hlt = 11 = 0x0b)
  assert.equal(b[0], 0x48);
  assert.equal(b[1], 0xbe);
  assert.equal(b[2], 0x0b);
  assert.equal(b[3], 0x84);
});

test("step 06: QEMU bootstraps PML4 long mode and prints TSOS:long64", { skip: !qemuAvailable("x86_64") && "qemu-system-x86_64 not installed" }, async () => {
  const s2 = buildStage2();
  const disk = buildBootDisk(buildStage1Loader(s2.length / 512), s2);
  const serial = await bootImage(disk, { arch: "x86_64", untilSerial: "TSOS:long64" });
  assert.ok(serial.includes(LONG64_MARKER.trim()), `serial was: ${JSON.stringify(serial)}`);
});
