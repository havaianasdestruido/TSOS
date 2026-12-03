// The kernel entry (spec/01 "Boot contract", spec/03): `kmain(info)` is what
// every boot path ends by calling. Until tsk-cc and the linker exist (steps
// 07-09) the kernel is a flat binary assembled by tools/asm/long64.ts, loaded
// at 1 MiB and called through the higher-half alias.
import { AsmImage } from "../tools/asm/core.ts";
import { Asm64, R64, R32X, R8X, M64 } from "../tools/asm/long64.ts";
import { COM1, COM1_LSR, KERNEL_LOAD_ADDR } from "../boot/layout.ts";
import {
  BOOTINFO_BOOT_DRIVE_OFF, BOOTINFO_MAGIC, BOOTINFO_MAGIC_OFF, BOOTINFO_MEMMAP_COUNT_OFF,
  BOOTINFO_MEMMAP_PTR_OFF, E820_USABLE, MEMMAP_ENTRY_SIZE, MEMMAP_LENGTH_OFF, MEMMAP_TYPE_OFF,
} from "./abi/bootinfo.ts";
import { MARKER_KMAIN, line } from "../boot/markers.ts";

export interface KernelImage {
  /** Machine code, entry point first. */
  bytes: Uint8Array;
  /** Label -> absolute (physical) address. */
  symbols: ReadonlyMap<string, number>;
}

/** Assemble the flat kernel image. */
export function buildKernel(): KernelImage {
  const image = new AsmImage(KERNEL_LOAD_ADDR);
  emitKmain(new Asm64({ image }));
  return { bytes: image.finish(), symbols: image.symbols() };
}

function emitKmain(a: Asm64): void {
  // kmain(info: BootInfo*): RDI = info. Returns 0 on success, 1 on a bad magic.
  a.label("kmain");
  a.pushR(R64.r12);
  a.pushR(R64.r13);
  a.pushR(R64.r14);
  a.pushR(R64.rbx);
  a.movRR(R64.r12, R64.rdi);              // r12 = info
  a.movRM64(R64.rax, M64.base(R64.r12, BOOTINFO_MAGIC_OFF));
  a.movRI(R64.rcx, BOOTINFO_MAGIC);
  a.cmpRR(R64.rax, R64.rcx);
  a.jnz("kmain_bad_magic");

  a.leaR64(R64.rsi, M64.rip("kmain_msg"));
  a.call("k_print");
  a.movRM64(R64.rax, M64.base(R64.r12, BOOTINFO_MEMMAP_COUNT_OFF));
  a.call("k_print_hex64");
  a.leaR64(R64.rsi, M64.rip("kmain_msg_usable"));
  a.call("k_print");

  // Sum the length of every usable region: this is the memory map the kernel
  // will hand to the frame allocator in step 15.
  a.movRM64(R64.r13, M64.base(R64.r12, BOOTINFO_MEMMAP_PTR_OFF)); // r13 = entry
  a.movRM64(R64.rbx, M64.base(R64.r12, BOOTINFO_MEMMAP_COUNT_OFF)); // rbx = entries left
  a.xorRR(R64.r14, R64.r14);              // r14 = usable bytes
  a.label("kmain_sum_loop");
  a.testRR(R64.rbx, R64.rbx);
  a.jz("kmain_sum_done");
  a.movRM32(R32X.edx, M64.base(R64.r13, MEMMAP_TYPE_OFF));
  a.cmpRI32(R32X.edx, E820_USABLE);
  a.jnz("kmain_sum_next");
  a.movRM64(R64.rdx, M64.base(R64.r13, MEMMAP_LENGTH_OFF));
  a.addRR(R64.r14, R64.rdx);
  a.label("kmain_sum_next");
  a.addRI(R64.r13, MEMMAP_ENTRY_SIZE);
  a.decR(R64.rbx);
  a.jmp("kmain_sum_loop");
  a.label("kmain_sum_done");
  a.movRR(R64.rax, R64.r14);
  a.call("k_print_hex64");
  a.leaR64(R64.rsi, M64.rip("kmain_msg_drive"));
  a.call("k_print");
  a.movRM64(R64.rax, M64.base(R64.r12, BOOTINFO_BOOT_DRIVE_OFF));
  a.call("k_print_hex64");
  a.leaR64(R64.rsi, M64.rip("kmain_msg_crlf"));
  a.call("k_print");
  a.xorRR(R32X.eax, R32X.eax);
  a.jmp("kmain_done");

  a.label("kmain_bad_magic");
  a.leaR64(R64.rsi, M64.rip("kmain_msg_bad"));
  a.call("k_print");
  a.movR32I(R32X.eax, 1);

  a.label("kmain_done");
  a.popR(R64.rbx);
  a.popR(R64.r14);
  a.popR(R64.r13);
  a.popR(R64.r12);
  a.ret();

  emitConsole(a);

  a.label("kmain_msg").asciz(`${MARKER_KMAIN} memmap=0x`);
  a.label("kmain_msg_usable").asciz(" usable=0x");
  a.label("kmain_msg_drive").asciz(" drive=0x");
  a.label("kmain_msg_crlf").asciz("\r\n");
  a.label("kmain_msg_bad").asciz(line(`${MARKER_KMAIN} bad-magic`));
}

/** The kernel's own COM1 console; step 11 replaces it with a serial driver. */
function emitConsole(a: Asm64): void {
  // k_putc: AL -> COM1. Preserves RAX, RCX, RDX.
  a.label("k_putc");
  a.pushR(R64.rax);
  a.pushR(R64.rcx);
  a.pushR(R64.rdx);
  a.movRR32(R32X.ecx, R32X.eax);
  a.movR32I(R32X.edx, COM1_LSR);
  a.label("k_putc_wait");
  a.inAlDx();
  a.testR8I(R8X.al, 0x20);
  a.jz("k_putc_wait");
  a.movRR32(R32X.eax, R32X.ecx);
  a.movR32I(R32X.edx, COM1);
  a.outDxAl();
  a.popR(R64.rdx);
  a.popR(R64.rcx);
  a.popR(R64.rax);
  a.ret();

  // k_print: RSI -> NUL-terminated string. Clobbers RAX, RSI.
  a.label("k_print");
  a.lodsb();
  a.orR8R8(R8X.al, R8X.al);
  a.jz("k_print_done");
  a.call("k_putc");
  a.jmp("k_print");
  a.label("k_print_done");
  a.ret();

  // k_print_nibble: AL = 0..15 -> one hex digit (tail-calls k_putc).
  a.label("k_print_nibble");
  a.addR8I(R8X.al, 0x30);
  a.cmpR8I(R8X.al, 0x3a);
  a.jb("k_putc");
  a.addR8I(R8X.al, 0x27);
  a.jmp("k_putc");

  // k_print_hex64: RAX -> sixteen hex digits. Clobbers RAX, RCX.
  a.label("k_print_hex64");
  a.movR32I(R32X.ecx, 16);
  a.label("k_print_hex64_loop");
  a.rolRI(R64.rax, 4);
  a.pushR(R64.rax);
  a.andR8I(R8X.al, 0x0f);
  a.call("k_print_nibble");
  a.popR(R64.rax);
  a.loop("k_print_hex64_loop");
  a.ret();
}
