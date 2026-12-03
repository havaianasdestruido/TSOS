// Virtual addresses the loader and the kernel agree on (spec/01 "Address space").
// Physical addresses of the boot-time layout live in boot/layout.ts.

/** Higher-half kernel: the kernel image is linked here. */
export const KERNEL_VIRTUAL_BASE = 0xffff_ffff_8000_0000n;
/** Direct map: physical address p is also at DIRECT_MAP_BASE + p. */
export const DIRECT_MAP_BASE = 0xffff_8000_0000_0000n;
/** User space ends below this address. */
export const USER_SPACE_LIMIT = 0x0000_8000_0000_0000n;
