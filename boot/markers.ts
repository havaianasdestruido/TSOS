// Boot markers (spec/03 "Verification"): fixed strings the loader prints over
// COM1, in order. The QEMU integration tests assert on exactly these.
export const MARKER_STAGE1 = "TSOS:stage1";
export const MARKER_STAGE2 = "TSOS:stage2";
export const MARKER_A20 = "TSOS:a20";
export const MARKER_E820 = "TSOS:e820";
export const MARKER_KERNEL = "TSOS:kernel";
export const MARKER_PM32 = "TSOS:pm32";
export const MARKER_LONG64 = "TSOS:long64";
export const MARKER_KMAIN = "TSOS:kmain";
export const MARKER_HALT = "TSOS:halt";

/** The marker sequence every boot path must produce (spec/03). */
export const BOOT_MARKERS = [MARKER_STAGE1, MARKER_STAGE2, MARKER_KMAIN] as const;

/** One output line. */
export const line = (marker: string): string => `${marker}\r\n`;
