const KIB = 1024;
const MIB = 1024 * KIB;

/** 大きさを 1024 単位で出す（AC-2-4、AC-12-4）。 */
export function formatBytes(bytes: number): string {
  const round = (n: number) => String(Math.round(n * 10) / 10);
  if (bytes >= MIB) return `${round(bytes / MIB)} MB`;
  if (bytes >= KIB) return `${round(bytes / KIB)} KB`;
  return `${bytes} B`;
}
