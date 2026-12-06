// Stage 2, protected-mode part (spec/03). The real-mode code loads the GDT,
// sets CR0.PE and far-jumps here. This part copies the kernel payload from the
// real-mode read buffer to its final address at 1 MiB (only reachable with
// 32-bit addressing) and prints the 32-bit marker. It then hands over to the
// long-mode switch in long64.ts; pm32_halt is the fallback when that fails.
import { Asm32, R32, R8, SREG, M32 } from "../../tools/asm/prot32.ts";
import { COM1, COM1_LSR, KERNEL_BUFFER_ADDR, KERNEL_LOAD_ADDR, STACK_TOP } from "../layout.ts";
import { DAP_SECTORS_OFF } from "../dap.ts";
import { MARKER_HALT, MARKER_PM32, line } from "../markers.ts";
import { GDT_SELECTORS } from "./gdt.ts";

export function emitProtectedMode(a: Asm32): void {
  a.label("pm32_entry");
  a.movRI(R32.eax, GDT_SELECTORS.data32);
  a.movSR(SREG.ds, R32.eax);
  a.movSR(SREG.es, R32.eax);
  a.movSR(SREG.ss, R32.eax);
  a.movRI(R32.esp, STACK_TOP);

  // Copy the kernel: the DAP's sector count (a word at +2) * 128 dwords.
  a.movRM32(R32.eax, M32.abs("dap_kernel"));
  a.shrRI(R32.eax, DAP_SECTORS_OFF * 8);
  a.shlRI(R32.eax, 7);                    // 512 bytes / 4
  a.movRR(R32.ecx, R32.eax);
  a.movRI(R32.esi, KERNEL_BUFFER_ADDR);
  a.movRI(R32.edi, KERNEL_LOAD_ADDR);
  a.cld();
  a.rep().movsd();

  // Prove the copy: print the first dword of the kernel.
  a.movRL(R32.esi, "pm32_msg");
  a.call("pm32_print");
  a.movRM32(R32.eax, M32.abs(KERNEL_LOAD_ADDR));
  a.call("pm32_print_hex32");
  a.movRL(R32.esi, "pm32_msg_crlf");
  a.call("pm32_print");
  a.jmpNear("enter_long_mode");

  // Reached only when long mode is unavailable.
  a.label("pm32_halt");
  a.movRL(R32.esi, "pm32_msg_halt");
  a.call("pm32_print");
  a.label("pm32_halt_loop");
  a.cli();
  a.hlt();
  a.jmp("pm32_halt_loop");

  emitConsole32(a);

  a.label("pm32_msg").asciz(`${MARKER_PM32} kernel=0x`);
  a.label("pm32_msg_crlf").asciz("\r\n");
  a.label("pm32_msg_halt").asciz(line(MARKER_HALT));
}

/** COM1-only console for protected mode (the BIOS is gone). */
function emitConsole32(a: Asm32): void {
  // pm32_putc: AL -> COM1. Preserves EAX, EDX.
  a.label("pm32_putc");
  a.pushR(R32.eax);
  a.pushR(R32.edx);
  a.movR8R8(R8.ah, R8.al);               // keep the character while polling
  a.movRI(R32.edx, COM1_LSR);
  a.label("pm32_putc_wait");
  a.inAlDx();
  a.testR8I(R8.al, 0x20);                // transmit holding register empty?
  a.jz("pm32_putc_wait");
  a.movR8R8(R8.al, R8.ah);
  a.movRI(R32.edx, COM1);
  a.outDxAl();
  a.popR(R32.edx);
  a.popR(R32.eax);
  a.ret();

  // pm32_print: ESI -> NUL-terminated string. Clobbers EAX, ESI.
  a.label("pm32_print");
  a.lodsb();
  a.orR8R8(R8.al, R8.al);
  a.jz("pm32_print_done");
  a.call("pm32_putc");
  a.jmp("pm32_print");
  a.label("pm32_print_done");
  a.ret();

  // pm32_print_nibble: AL = 0..15 -> one hex digit (tail-calls putc32).
  a.label("pm32_print_nibble");
  a.addR8I(R8.al, 0x30);
  a.cmpR8I(R8.al, 0x3a);
  a.jb("pm32_putc");
  a.addR8I(R8.al, 0x27);
  a.jmp("pm32_putc");

  // pm32_print_hex32: EAX -> eight hex digits. Clobbers EAX, ECX.
  a.label("pm32_print_hex32");
  a.movRI(R32.ecx, 8);
  a.label("pm32_print_hex32_loop");
  a.rolRI(R32.eax, 4);
  a.pushR(R32.eax);
  a.andR8I(R8.al, 0x0f);
  a.call("pm32_print_nibble");
  a.popR(R32.eax);
  a.loop("pm32_print_hex32_loop");
  a.ret();
}
