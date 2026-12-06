// Stage 2, long-mode part (spec/03): builds the bootstrap page tables, turns
// on PAE + EFER.LME + paging, far-jumps into 64-bit code, fills BootInfo and
// calls kmain. The tables and the switch are 32-bit code (they run before
// paging exists); everything after the far jump is assembled in long mode.
import { Asm32, R32, M32 } from "../../tools/asm/prot32.ts";
import { Asm64, R64, R32X, R8X, R16, SREG, M64 } from "../../tools/asm/long64.ts";
import {
  CPUID_EDX_LM, CPUID_EXTENDED_FEATURES, CR0_PG, CR4_PAE, EFER_LME, HUGE_PAGE_SIZE, MSR_EFER,
  PAGE_SIZE, PAGE_TABLE_ENTRIES, PDPT_HIGHER_HALF_INDEX, PML4_DIRECT_MAP_INDEX, PML4_HIGHER_HALF_INDEX,
  PML4_IDENTITY_INDEX, PTE_HUGE, PTE_PRESENT, PTE_WRITABLE,
} from "../../tools/cpu/paging.ts";
import {
  BOOTINFO_ADDR, COM1, COM1_LSR, KERNEL_LOAD_ADDR, MEMMAP_ADDR, PD_ADDR, PDPT_ADDR, PML4_ADDR, STACK_TOP,
} from "../layout.ts";
import {
  BOOTINFO_BOOT_DRIVE_OFF, BOOTINFO_CMDLINE_PTR_OFF, BOOTINFO_FB_ADDR_OFF, BOOTINFO_FB_BPP_OFF,
  BOOTINFO_FB_HEIGHT_OFF, BOOTINFO_FB_PITCH_OFF, BOOTINFO_FB_WIDTH_OFF, BOOTINFO_INITRD_BASE_OFF,
  BOOTINFO_INITRD_SIZE_OFF, BOOTINFO_MAGIC, BOOTINFO_MAGIC_OFF, BOOTINFO_MEMMAP_COUNT_OFF,
  BOOTINFO_MEMMAP_PTR_OFF, BOOTINFO_RSDP_OFF,
} from "../../kernel/abi/bootinfo.ts";
import { DIRECT_MAP_BASE, KERNEL_VIRTUAL_BASE } from "../../kernel/abi/address-space.ts";
import { MARKER_HALT, MARKER_LONG64, line } from "../markers.ts";
import { GDT_SELECTORS } from "./gdt.ts";

export const LONG_MODE_UNSUPPORTED = "TSOS:long64 unsupported";

/** The physical address the kernel entry is called through (higher half). */
export const KERNEL_ENTRY_VADDR = KERNEL_VIRTUAL_BASE + BigInt(KERNEL_LOAD_ADDR);

/**
 * 32-bit part: build the page tables, enable long mode and jump to it.
 * tools/cpu/paging.ts is the reference model of the tables built here.
 */
export function emitLongModeSwitch(a: Asm32): void {
  a.label("enter_long_mode");
  a.movRI(R32.eax, CPUID_EXTENDED_FEATURES);
  a.cpuid();
  a.testRI(R32.edx, CPUID_EDX_LM);
  a.jz("long_mode_unsupported");
  a.call("build_page_tables");

  a.movFromCR(4, R32.eax);
  a.orRI(R32.eax, CR4_PAE);
  a.movToCR(R32.eax, 4);
  a.movRI(R32.eax, PML4_ADDR);
  a.movToCR(R32.eax, 3);                  // CR3 = PML4
  a.movRI(R32.ecx, MSR_EFER);
  a.rdmsr();
  a.orRI(R32.eax, EFER_LME);
  a.wrmsr();
  a.movFromCR(0, R32.eax);
  a.orRI(R32.eax, CR0_PG);                 // PE is already set
  a.movToCR(R32.eax, 0);                   // paging on: we are in long mode
  a.jmpFar(GDT_SELECTORS.code64, "long64_entry"); // loads CS with the L bit

  a.label("long_mode_unsupported");
  a.movRL(R32.esi, "pm32_msg_no_long_mode");
  a.call("pm32_print");
  a.jmpNear("pm32_halt");
  a.label("pm32_msg_no_long_mode").asciz(line(LONG_MODE_UNSUPPORTED));

  // build_page_tables: PML4[0], PML4[256], PML4[511] -> PDPT; PDPT[0] and
  // PDPT[510] -> PD; PD = 512 x 2 MiB pages covering the first GiB.
  a.label("build_page_tables");
  a.movRI(R32.edi, PML4_ADDR);
  a.movRI(R32.ecx, (3 * PAGE_SIZE) / 4);
  a.xorRR(R32.eax, R32.eax);
  a.rep().stosd();                        // the three pages are contiguous
  a.movRI(R32.edi, PD_ADDR);
  a.movRI(R32.eax, Number(PTE_PRESENT | PTE_WRITABLE | PTE_HUGE));
  a.movRI(R32.ecx, PAGE_TABLE_ENTRIES);
  a.label("pd_fill");
  a.movMR32(M32.base(R32.edi), R32.eax);   // the high dword stays zero
  a.addRI(R32.eax, Number(HUGE_PAGE_SIZE));
  a.addRI(R32.edi, 8);
  a.loop("pd_fill");
  a.movRI(R32.eax, PD_ADDR | Number(PTE_PRESENT | PTE_WRITABLE));
  a.movMR32(M32.abs(PDPT_ADDR), R32.eax);
  a.movMR32(M32.abs(PDPT_ADDR + PDPT_HIGHER_HALF_INDEX * 8), R32.eax);
  a.movRI(R32.eax, PDPT_ADDR | Number(PTE_PRESENT | PTE_WRITABLE));
  for (const i of [PML4_IDENTITY_INDEX, PML4_DIRECT_MAP_INDEX, PML4_HIGHER_HALF_INDEX]) {
    a.movMR32(M32.abs(PML4_ADDR + i * 8), R32.eax);
  }
  a.ret();
}

/** 64-bit part: print the marker, fill BootInfo and call kmain. */
export function emitLongModeEntry(a: Asm64): void {
  a.label("long64_entry");
  a.movR32I(R32X.eax, GDT_SELECTORS.data32);
  a.movSR(SREG.ds, R16.ax);
  a.movSR(SREG.es, R16.ax);
  a.movSR(SREG.ss, R16.ax);
  a.movR64I32(R64.rsp, STACK_TOP);

  // Prove the three mappings: the kernel through the higher half, and PML4[0]
  // through the direct map.
  a.movRL(R64.rsi, "long64_msg");
  a.call("long64_print");
  a.movRI(R64.rax, KERNEL_ENTRY_VADDR);
  a.movRM64(R64.rax, M64.base(R64.rax));
  a.call("long64_print_hex64");
  a.movRL(R64.rsi, "long64_msg_dm");
  a.call("long64_print");
  a.movRI(R64.rax, DIRECT_MAP_BASE + BigInt(PML4_ADDR));
  a.movRM64(R64.rax, M64.base(R64.rax));
  a.call("long64_print_hex64");
  a.movRL(R64.rsi, "long64_msg_crlf");
  a.call("long64_print");

  // BootInfo (kernel/abi/bootinfo.ts). No framebuffer, RSDP or initrd yet.
  a.movRI(R64.rdi, BigInt(BOOTINFO_ADDR));
  a.movRI(R64.rax, BOOTINFO_MAGIC);
  a.movMR64(M64.base(R64.rdi, BOOTINFO_MAGIC_OFF), R64.rax);
  a.movRI(R64.rax, BigInt(MEMMAP_ADDR));
  a.movMR64(M64.base(R64.rdi, BOOTINFO_MEMMAP_PTR_OFF), R64.rax);
  a.movzxR64M16(R64.rax, M64.rip("memmap_count"));
  a.movMR64(M64.base(R64.rdi, BOOTINFO_MEMMAP_COUNT_OFF), R64.rax);
  a.xorRR(R64.rax, R64.rax);
  a.movMR64(M64.base(R64.rdi, BOOTINFO_FB_ADDR_OFF), R64.rax);
  a.movMR32(M64.base(R64.rdi, BOOTINFO_FB_WIDTH_OFF), R32X.eax);
  a.movMR32(M64.base(R64.rdi, BOOTINFO_FB_HEIGHT_OFF), R32X.eax);
  a.movMR32(M64.base(R64.rdi, BOOTINFO_FB_PITCH_OFF), R32X.eax);
  a.movMR32(M64.base(R64.rdi, BOOTINFO_FB_BPP_OFF), R32X.eax);
  a.movMR64(M64.base(R64.rdi, BOOTINFO_RSDP_OFF), R64.rax);
  a.movMR64(M64.base(R64.rdi, BOOTINFO_INITRD_BASE_OFF), R64.rax);
  a.movMR64(M64.base(R64.rdi, BOOTINFO_INITRD_SIZE_OFF), R64.rax);
  a.leaR64(R64.rax, M64.rip("long64_cmdline"));
  a.movMR64(M64.base(R64.rdi, BOOTINFO_CMDLINE_PTR_OFF), R64.rax);
  a.movRM8(R8X.al, M64.rip("boot_drive"));
  a.movzxR64R8(R64.rax, R8X.al);
  a.movMR64(M64.base(R64.rdi, BOOTINFO_BOOT_DRIVE_OFF), R64.rax);

  // kmain(BootInfo*): called through the higher-half alias of the kernel.
  a.movRI(R64.rdi, BigInt(BOOTINFO_ADDR));
  a.movRI(R64.rax, KERNEL_ENTRY_VADDR);
  a.callR(R64.rax);

  a.movRL(R64.rsi, "long64_msg_halt");
  a.call("long64_print");
  a.label("long64_halt_loop");
  a.cli();
  a.hlt();
  a.jmp("long64_halt_loop");

  emitConsole64(a);

  a.label("long64_msg").asciz(`${MARKER_LONG64} hi=0x`);
  a.label("long64_msg_dm").asciz(" dm=0x");
  a.label("long64_msg_crlf").asciz("\r\n");
  a.label("long64_msg_halt").asciz(line(MARKER_HALT));
  a.label("long64_cmdline").db(0);        // an empty command line
}

/** COM1 console for long mode. */
function emitConsole64(a: Asm64): void {
  // long64_putc: AL -> COM1. Preserves RAX, RCX, RDX.
  a.label("long64_putc");
  a.pushR(R64.rax);
  a.pushR(R64.rcx);
  a.pushR(R64.rdx);
  a.movRR32(R32X.ecx, R32X.eax);          // keep the character while polling
  a.movR32I(R32X.edx, COM1_LSR);
  a.label("long64_putc_wait");
  a.inAlDx();
  a.testR8I(R8X.al, 0x20);                 // transmit holding register empty?
  a.jz("long64_putc_wait");
  a.movRR32(R32X.eax, R32X.ecx);
  a.movR32I(R32X.edx, COM1);
  a.outDxAl();
  a.popR(R64.rdx);
  a.popR(R64.rcx);
  a.popR(R64.rax);
  a.ret();

  // long64_print: RSI -> NUL-terminated string. Clobbers RAX, RSI.
  a.label("long64_print");
  a.lodsb();
  a.orR8R8(R8X.al, R8X.al);
  a.jz("long64_print_done");
  a.call("long64_putc");
  a.jmp("long64_print");
  a.label("long64_print_done");
  a.ret();

  // long64_print_nibble: AL = 0..15 -> one hex digit (tail-calls long64_putc).
  a.label("long64_print_nibble");
  a.addR8I(R8X.al, 0x30);
  a.cmpR8I(R8X.al, 0x3a);
  a.jb("long64_putc");
  a.addR8I(R8X.al, 0x27);
  a.jmp("long64_putc");

  // long64_print_hex64: RAX -> sixteen hex digits. Clobbers RAX, RCX.
  a.label("long64_print_hex64");
  a.movR32I(R32X.ecx, 16);
  a.label("long64_print_hex64_loop");
  a.rolRI(R64.rax, 4);
  a.pushR(R64.rax);
  a.andR8I(R8X.al, 0x0f);
  a.call("long64_print_nibble");
  a.popR(R64.rax);
  a.loop("long64_print_hex64_loop");
  a.ret();
}
