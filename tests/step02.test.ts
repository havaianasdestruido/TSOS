import { test } from "node:test";
import assert from "node:assert/strict";
import { Asm16, R16, R8, SREG } from "../tools/asm/real16.ts";

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

test("step 02: single-instruction encodings match the Intel SDM", () => {
  assert.equal(hex(new Asm16().cli().sti().cld().hlt().lodsb().finish()), "fafbfcf4ac");
  assert.equal(hex(new Asm16().int(0x10).finish()), "cd10");
  assert.equal(hex(new Asm16().movRI(R16.sp, 0x7c00).finish()), "bc007c");      // mov sp,0x7c00
  assert.equal(hex(new Asm16().movRI(R16.dx, 0x03f8).finish()), "baf803");      // mov dx,0x3f8
  assert.equal(hex(new Asm16().movR8I(R8.ah, 0x0e).finish()), "b40e");          // mov ah,0x0e
  assert.equal(hex(new Asm16().xorRR(R16.ax, R16.ax).finish()), "31c0");        // xor ax,ax
  assert.equal(hex(new Asm16().movSR(SREG.ds, R16.ax).finish()), "8ed8");       // mov ds,ax
  assert.equal(hex(new Asm16().movSR(SREG.ss, R16.ax).finish()), "8ed0");       // mov ss,ax
  assert.equal(hex(new Asm16().orR8R8(R8.al, R8.al).finish()), "08c0");         // or al,al
  assert.equal(hex(new Asm16().outDxAl().finish()), "ee");                      // out dx,al
});

test("step 02: labels, forward/backward rel8 jumps and abs16 fixups", () => {
  const a = new Asm16({ org: 0x7c00 });
  a.label("top").jmp("end").hlt().label("end").jz("top");
  // jmp end = EB 01 (skips the hlt); jz top at offset 3 -> disp = 0 - 5 = -5 = FB
  assert.equal(hex(a.finish()), "eb01f474fb");

  const b = new Asm16({ org: 0x7c00 });
  b.movRL(R16.si, "msg").label("msg").asciz("hi");
  assert.equal(hex(b.finish()), "be037c" + "686900");                          // mov si,0x7c03
});

test("step 02: errors are loud", () => {
  assert.throws(() => new Asm16().jmp("nowhere").finish(), /undefined label/);
  assert.throws(() => new Asm16().label("x").label("x"), /duplicate/);
  const far = new Asm16().jmp("far");
  for (let i = 0; i < 200; i++) far.hlt();
  assert.throws(() => far.label("far").finish(), /out of range/);
});
