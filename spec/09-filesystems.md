# 09 — Filesystems

- **VFS:** `Inode`, `Dentry`, `File`, `SuperBlock`, mount table; path walk with
  symlink and `..` handling; page cache keyed by (inode, offset).
- **Filesystems, in order:** `ramfs/initrd` (tar-like, packed by `tools/image`),
  `devfs` (`/dev/null zero tty console`), `procfs` (minimal), `FAT32`,
  `ext2` (read/write), later `ext4` read-only.
- **Block layer:** request queue over drivers, simple elevator, buffer cache.
- **Images:** FAT32/ext2 *writers* live in `tools/image`, written in TS, and are
  shared with the kernel drivers' test suite (write with tool → read with kernel).
