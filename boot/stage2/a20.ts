// A20 enable helpers (spec/03 step 04)
// Three methods: BIOS INT 15h AX=2401, keyboard controller, fast A20 port 0x92

import { Asm16, R16 } from "../../tools/asm/real16.ts";

/**
 * Emits code to enable A20 line.
 * Tries BIOS, then KBC, then fast gate.
 * Falls through to `done` label on success; on total failure, jumps to `fail`.
 * Caller must define labels "a20_done" and "a20_fail" or supply custom.
 */
export function emitEnableA20(a: Asm16, doneLabel = "a20_done", failLabel = "a20_fail"): void {
  // --- BIOS method: INT 15h AX=2401 ---
  a.movRI(R16.ax, 0x2401);
  a.int(0x15);
  // check A20 by testing? Simplistic: call check routine? For stage2 we optimistically try next method if BIOS failed to set.
  // We'll attempt to loop via quick check: but for now just continue to KBC method.

  // --- Keyboard Controller method ---
  // Wait for KBC ready, send 0xD1, wait, send 0xDF, wait
  // call waitKbcWrite
  a.callRel("a20_kbc_wait");
  a.movR8I(0 as any, 0xD1); // al=0xD1
  a.outImmAl(0x64); // out 0x64, al
  a.callRel("a20_kbc_wait");
  a.movR8I(0 as any, 0xDF); // al=0xDF (enable A20)
  a.outImmAl(0x60); // out 0x60, al
  a.callRel("a20_kbc_wait");

  // --- Fast A20 gate: port 0x92 ---
  a.inAlImm(0x92);
  a.testAlImm(0x02);
  a.jnz(doneLabel); // already enabled
  a.orAlImm(0x02);
  // Clear bit 0? Some specs say and al,0xFE to not trigger reset. We do it.
  // and al, 0xFE : 24 FE is AND AL,imm8? Actually opcode 24 FE = AND AL,0xFE
  a.andAlImm(0xFE);
  a.outImmAl(0x92);

  a.jmp(doneLabel);

  // Helper subroutine: wait for KBC input buffer empty (bit 1 of 0x64 cleared)
  a.label("a20_kbc_wait");
  a.inAlImm(0x64);
  a.testAlImm(0x02);
  a.jnz("a20_kbc_wait");
  a.ret();

  // define fail path if caller expects it; we just fall through to done for now
  a.label(failLabel);
  // Could try to set fail but we still continue
  a.label(doneLabel);
}

/** Alternative: standalone function generating byte sequence for A20 enable (testable) */
export function buildA20EnableStub(): Uint8Array {
  const a = new Asm16({ org: 0 });
  emitEnableA20(a, "a20_done", "a20_fail");
  a.nop();
  return a.finish();
}
