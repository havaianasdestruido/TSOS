// x86-64 4-level page tables (spec/01 "Address space", spec/03 stage 2).
//
// This is the reference model of the bootstrap tables stage 2 builds at run
// time: the first GiB of physical memory is identity mapped with 2 MiB pages,
// the same GiB is mapped again at the direct-map base, and the higher-half
// kernel window maps it a third time. Tests walk these tables and compare
// them with the physical memory a booted guest actually has.
import { PD_ADDR, PDPT_ADDR, PML4_ADDR } from "../../boot/layout.ts";
import { DIRECT_MAP_BASE, KERNEL_VIRTUAL_BASE } from "../../kernel/abi/address-space.ts";

export const PAGE_SIZE = 4096;
export const PAGE_TABLE_ENTRIES = 512;
/** Size of a 2 MiB page (the PS bit of a page-directory entry). */
export const HUGE_PAGE_SIZE = 0x20_0000n;
/** Physical address bits of a page-table entry. */
export const PTE_ADDR_MASK = 0x000f_ffff_ffff_f000n;

export const PTE_PRESENT = 0x01n;
export const PTE_WRITABLE = 0x02n;
export const PTE_USER = 0x04n;
export const PTE_PWT = 0x08n;
export const PTE_PCD = 0x10n;
export const PTE_ACCESSED = 0x20n;
export const PTE_DIRTY = 0x40n;
export const PTE_HUGE = 0x80n;
export const PTE_GLOBAL = 0x100n;
export const PTE_NX = 0x8000_0000_0000_0000n;

// Control-register and MSR bits needed to turn paging and long mode on.
export const CR0_PE = 0x0000_0001;
export const CR0_PG = 0x8000_0000;
export const CR4_PAE = 0x0000_0020;
export const MSR_EFER = 0xc000_0080;
export const EFER_LME = 0x0000_0100;
/** CPUID.80000001H:EDX bit 29: the CPU supports long mode. */
export const CPUID_EDX_LM = 1 << 29;
export const CPUID_EXTENDED_FEATURES = 0x8000_0001;

/** PML4 slots used by the bootstrap tables. */
export const PML4_IDENTITY_INDEX = 0;
export const PML4_DIRECT_MAP_INDEX = Number((DIRECT_MAP_BASE >> 39n) & 0x1ffn); // 256
export const PML4_HIGHER_HALF_INDEX = Number((KERNEL_VIRTUAL_BASE >> 39n) & 0x1ffn); // 511
/** PDPT slot of the higher-half window (0xFFFF_FFFF_8000_0000 >> 30). */
export const PDPT_HIGHER_HALF_INDEX = Number((KERNEL_VIRTUAL_BASE >> 30n) & 0x1ffn); // 510

export interface BootstrapPageTables {
  pml4: Uint8Array;
  pdpt: Uint8Array;
  pd: Uint8Array;
}

export function pml4Index(vaddr: bigint): number { return Number((vaddr >> 39n) & 0x1ffn); }
export function pdptIndex(vaddr: bigint): number { return Number((vaddr >> 30n) & 0x1ffn); }
export function pdIndex(vaddr: bigint): number { return Number((vaddr >> 21n) & 0x1ffn); }

function setEntry(page: Uint8Array, index: number, value: bigint): void {
  new DataView(page.buffer, page.byteOffset, page.byteLength).setBigUint64(index * 8, value, true);
}

export function readEntry(page: Uint8Array, index: number): bigint {
  return new DataView(page.buffer, page.byteOffset, page.byteLength).getBigUint64(index * 8, true);
}

/** The three 4 KiB pages stage 2 builds at PML4_ADDR, PDPT_ADDR and PD_ADDR. */
export function buildBootstrapPageTables(): BootstrapPageTables {
  const pml4 = new Uint8Array(PAGE_SIZE);
  const pdpt = new Uint8Array(PAGE_SIZE);
  const pd = new Uint8Array(PAGE_SIZE);
  const table = PTE_PRESENT | PTE_WRITABLE;

  for (let i = 0; i < PAGE_TABLE_ENTRIES; i++) {
    setEntry(pd, i, BigInt(i) * HUGE_PAGE_SIZE | table | PTE_HUGE);
  }
  setEntry(pdpt, 0, BigInt(PD_ADDR) | table); // identity map and direct map
  setEntry(pdpt, PDPT_HIGHER_HALF_INDEX, BigInt(PD_ADDR) | table); // higher half
  for (const i of [PML4_IDENTITY_INDEX, PML4_DIRECT_MAP_INDEX, PML4_HIGHER_HALF_INDEX]) {
    setEntry(pml4, i, BigInt(PDPT_ADDR) | table);
  }
  return { pml4, pdpt, pd };
}

/**
 * Walk the bootstrap tables. Returns the physical address `vaddr` maps to, or
 * null when it is not mapped.
 */
export function translate(tables: BootstrapPageTables, vaddr: bigint): bigint | null {
  const pml4e = readEntry(tables.pml4, pml4Index(vaddr));
  if ((pml4e & PTE_PRESENT) === 0n || pml4e !== (BigInt(PDPT_ADDR) | PTE_PRESENT | PTE_WRITABLE)) return null;
  const pdpte = readEntry(tables.pdpt, pdptIndex(vaddr));
  if ((pdpte & PTE_PRESENT) === 0n) return null;
  const pde = readEntry(tables.pd, pdIndex(vaddr));
  if ((pde & PTE_PRESENT) === 0n) return null;
  if ((pde & PTE_HUGE) === 0n) return null; // the bootstrap never maps 4 KiB pages
  return (pde & PTE_ADDR_MASK & ~(HUGE_PAGE_SIZE - 1n)) + (vaddr & (HUGE_PAGE_SIZE - 1n));
}
