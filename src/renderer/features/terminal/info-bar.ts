// What the info bar above a terminal shows of its shell's folder (InfoBar.tsx).

/** A long folder as its last three parts (`…\b\c\d`); the full one is in the tooltip. */
export function shortFolder(folder: string): string {
  const sep = folder.startsWith('/') ? '/' : '\\';
  const parts = folder.split(/[\\/]/).filter(Boolean);
  if (parts.length <= 3) return folder;
  return `…${sep}${parts.slice(-3).join(sep)}`;
}
