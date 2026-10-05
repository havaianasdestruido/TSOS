# 08 — Drivers

## Model
```ts
interface DriverModule { name: string; probe(dev: Device): boolean; attach(dev: Device): void; }
```
Buses (`pci`, `acpi`, `platform`) enumerate `Device`s; the registry matches them to
modules. Early steps link everything statically; the interface is already
loadable-module shaped.

## Order of implementation (each is a step)
| Order | Driver | Notes |
|---|---|---|
| 1 | Serial 16550 (COM1) | first output, test oracle |
| 2 | VGA text / linear framebuffer | 8x16 bitmap font embedded as TS data |
| 3 | PIC/APIC/IOAPIC, PIT/HPET | see 04 |
| 4 | PS/2 keyboard (+ mouse later) | scancode set 2 → keymap tables in TS |
| 5 | PCI config + BAR mapping | ECAM via ACPI MCFG |
| 6 | virtio-blk, then AHCI, NVMe | virtio first: simplest, QEMU-native |
| 7 | virtio-net (e1000 optional) | feeds the network stack |
| 8 | RTC, ACPI power button/shutdown | |
| 9 | USB (xHCI) HID + mass storage | long-term |

## Rules
DMA buffers come from the DMA-zone allocator; MMIO is mapped uncached via the VMM;
every driver has a QEMU-based integration test.
