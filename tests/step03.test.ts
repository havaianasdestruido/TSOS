import { test } from "node:test";
import assert from "node:assert/strict";
import { buildHelloBootSector, BANNER } from "../boot/stage1/hello.ts";
import { bootImage, qemuAvailable } from "../tools/qemu/run.ts";

test("step 03: boot sector is exactly 512 bytes with a 0x55AA signature", () => {
  const s = buildHelloBootSector();
  assert.equal(s.length, 512);
  assert.equal(s[510], 0x55);
  assert.equal(s[511], 0xaa);
});

test("step 03: boots in QEMU and prints the banner on COM1", { skip: !qemuAvailable() && "qemu-system-i386 not installed" }, async () => {
  const serial = await bootImage(buildHelloBootSector(), { untilSerial: "TypeScript!" });
  assert.ok(serial.includes(BANNER.trim()), `serial was: ${JSON.stringify(serial)}`);
});
