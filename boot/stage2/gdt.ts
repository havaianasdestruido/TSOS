// The loader's GDT (spec/04): null, 32-bit code/data for protected mode and a
// 64-bit code segment for the long-mode entry of step 06. The kernel builds
// its own table with the same GdtBuilder.
import type { AsmBase } from "../../tools/asm/core.ts";
import { GdtBuilder, type Gdt } from "../../tools/cpu/gdt.ts";

/** Selectors of the loader GDT (byte offsets in the table, RPL 0). */
export const GDT_SELECTORS = { null: 0x00, code32: 0x08, data32: 0x10, code64: 0x18 } as const;

export function buildLoaderGdt(): Gdt {
  return new GdtBuilder()
    .null()
    .code32(GDT_SELECTORS.code32)
    .data(GDT_SELECTORS.data32)
    .code64(GDT_SELECTORS.code64)
    .build();
}

/** Emit the table and its 6-byte GDTR pseudo-descriptor (limit, base). */
export function emitGdt(a: AsmBase, gdt: Gdt): void {
  a.label("gdt");
  for (const byte of gdt.bytes) a.db(byte);
  a.label("gdt_ptr").dw(gdt.limit).ddLabel("gdt");
}
