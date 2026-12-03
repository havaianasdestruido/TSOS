// QEMU runner (spec/02 §2.6): boots a raw disk image headless and returns
// everything the guest wrote to COM1.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type Arch = "i386" | "x86_64";

export interface RunOptions {
  /** Emulator flavour (default "i386"; a 64-bit QEMU runs 32-bit boot code too). */
  arch?: Arch;
  /** Give up after this many milliseconds (default 4000). */
  timeoutMs?: number;
  /** Stop as soon as this text has been received. */
  untilSerial?: string;
  /** Guest memory in MiB (default 64). */
  memoryMb?: number;
}

/** Candidate binaries, most specific first. `TSOS_QEMU` overrides the lookup. */
function candidates(arch: Arch): string[] {
  const names = arch === "i386" ? ["qemu-system-i386", "qemu-system-x86_64"] : ["qemu-system-x86_64", "qemu-system-i386"];
  return process.env.TSOS_QEMU ? [process.env.TSOS_QEMU, ...names] : names;
}

function onPath(bin: string): string | null {
  if (bin.includes("/")) return existsSync(bin) ? bin : null;
  const r = spawnSync("sh", ["-c", `command -v ${bin}`], { encoding: "utf8" });
  const found = r.stdout?.trim();
  return found ? found : null;
}

/** Absolute path of the QEMU binary for `arch`, or null when none is installed. */
export function qemuBinary(arch: Arch = "i386"): string | null {
  for (const c of candidates(arch)) {
    const p = onPath(c);
    if (p) return p;
  }
  return null;
}

export function qemuAvailable(arch: Arch = "i386"): boolean {
  return qemuBinary(arch) !== null;
}

export function bootImage(image: Uint8Array, opts: RunOptions = {}): Promise<string> {
  const bin = qemuBinary(opts.arch ?? "i386");
  if (!bin) return Promise.reject(new Error("QEMU is not installed (set TSOS_QEMU or put qemu-system-* on PATH)"));
  const dir = mkdtempSync(join(tmpdir(), "tsos-"));
  const path = join(dir, "disk.img");
  writeFileSync(path, image);
  const args = [
    "-machine", "pc",
    "-drive", `format=raw,file=${path}`,
    "-display", "none", "-serial", "stdio", "-monitor", "none",
    "-no-reboot", "-m", String(opts.memoryMb ?? 64),
  ];
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      p.kill("SIGKILL");
      rmSync(dir, { recursive: true, force: true });
      resolve(out);
    };
    const timer = setTimeout(finish, opts.timeoutMs ?? 4000);
    p.stdout.on("data", (d: Buffer) => {
      out += d.toString("latin1");
      if (opts.untilSerial && out.includes(opts.untilSerial)) finish();
    });
    p.on("error", (e) => { clearTimeout(timer); reject(e); });
    p.on("close", finish); // the guest may exit on its own (e.g. -no-reboot after a triple fault)
  });
}

/**
 * Boot `image` and check that `markers` appear on COM1 in this order.
 * Returns everything the guest printed; throws when a marker is missing or
 * out of order.
 */
export async function expectSerial(image: Uint8Array, markers: readonly string[], opts: RunOptions = {}): Promise<string> {
  if (markers.length === 0) throw new Error("expectSerial needs at least one marker");
  const serial = await bootImage(image, { ...opts, untilSerial: markers[markers.length - 1] });
  let at = 0;
  for (const m of markers) {
    const i = serial.indexOf(m, at);
    if (i < 0) throw new Error(`COM1 is missing ${JSON.stringify(m)} after offset ${at}; got ${JSON.stringify(serial)}`);
    at = i + m.length;
  }
  return serial;
}

export interface MemoryRange {
  /** Guest physical address. */
  addr: number;
  /** Number of bytes. */
  length: number;
}

export interface DumpResult {
  serial: string;
  /** The saved bytes, one array per requested range. */
  dumps: Uint8Array[];
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(what: string, ready: () => boolean, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!ready()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(20);
  }
}

/**
 * Boot `image`, wait until `untilSerial` has arrived on COM1, then ask the
 * QEMU monitor (HMP `pmemsave`) to save ranges of guest physical memory.
 * Used to check structures the guest built, such as page tables and BootInfo.
 */
export async function dumpPhysical(
  image: Uint8Array,
  ranges: readonly MemoryRange[],
  opts: RunOptions & { untilSerial: string },
): Promise<DumpResult> {
  const bin = qemuBinary(opts.arch ?? "i386");
  if (!bin) throw new Error("QEMU is not installed (set TSOS_QEMU or put qemu-system-* on PATH)");
  if (ranges.length === 0) throw new Error("dumpPhysical needs at least one range");
  for (const r of ranges) {
    if (!Number.isInteger(r.addr) || r.addr < 0 || !Number.isInteger(r.length) || r.length <= 0) {
      throw new Error(`bad memory range ${r.addr}+${r.length}`);
    }
  }
  const dir = mkdtempSync(join(tmpdir(), "tsos-"));
  const disk = join(dir, "disk.img");
  const serialPath = join(dir, "serial.txt");
  writeFileSync(disk, image);
  const args = [
    "-machine", "pc",
    "-drive", `format=raw,file=${disk}`,
    "-display", "none", "-serial", `file:${serialPath}`, "-monitor", "stdio",
    "-no-reboot", "-m", String(opts.memoryMb ?? 64),
  ];
  const p = spawn(bin, args, { stdio: ["pipe", "ignore", "ignore"] });
  const timer = setTimeout(() => p.kill("SIGKILL"), opts.timeoutMs ?? 10000);
  try {
    await waitFor(`${JSON.stringify(opts.untilSerial)} on COM1`, () => {
      try { return readFileSync(serialPath, "latin1").includes(opts.untilSerial); } catch { return false; }
    }, opts.timeoutMs ?? 10000);
    const paths: string[] = [];
    for (const [i, r] of ranges.entries()) {
      const path = join(dir, `mem${i}.bin`);
      paths.push(path);
      p.stdin.write(`pmemsave ${r.addr} ${r.length} "${path}"\n`); // HMP needs the path quoted
    }
    await waitFor("the memory dumps", () => paths.every((path) => {
      try { return statSync(path).size === ranges[paths.indexOf(path)].length; } catch { return false; }
    }), 3000);
    return { serial: readFileSync(serialPath, "latin1"), dumps: paths.map((path) => new Uint8Array(readFileSync(path))) };
  } finally {
    clearTimeout(timer);
    p.kill("SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  }
}
