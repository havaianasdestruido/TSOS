// Stage 2 (spec/03): one image, three CPU modes. Real-mode code runs first;
// steps 05 and 06 append the protected-mode and long-mode parts to the same
// image, so all three share labels and the boot chain stays in one blob.
import { AsmImage } from "../../tools/asm/core.ts";
import { Asm16 } from "../../tools/asm/real16.ts";
import { Asm32 } from "../../tools/asm/prot32.ts";
import { SECTOR_SIZE, STAGE2_LOAD_ADDR, STAGE2_MAX_SECTORS } from "../layout.ts";
import { emitRealMode } from "./real16.ts";
import { buildLoaderGdt, emitGdt } from "./gdt.ts";
import { emitProtectedMode } from "./prot32.ts";

export interface Stage2Options {
  /** Size of the kernel payload on disk, in sectors. */
  kernelSectors: number;
}

export interface Stage2Image {
  /** Machine code, not padded to a sector boundary. */
  bytes: Uint8Array;
  /** Size on disk in sectors. */
  sectors: number;
  /** Label -> absolute address. */
  symbols: ReadonlyMap<string, number>;
}

export function buildStage2(opts: Stage2Options): Stage2Image {
  if (!Number.isInteger(opts.kernelSectors) || opts.kernelSectors < 0) {
    throw new Error(`bad kernel sector count: ${opts.kernelSectors}`);
  }
  const image = new AsmImage(STAGE2_LOAD_ADDR);
  const real = new Asm16({ image });
  emitRealMode(real, opts);
  emitGdt(real, buildLoaderGdt());
  emitProtectedMode(new Asm32({ image }));
  const bytes = image.finish();
  const sectors = Math.ceil(bytes.length / SECTOR_SIZE);
  if (sectors > STAGE2_MAX_SECTORS) {
    throw new Error(`stage 2 is ${sectors} sectors, the limit is ${STAGE2_MAX_SECTORS}`);
  }
  return { bytes, sectors, symbols: image.symbols() };
}
