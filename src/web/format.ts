const KIB = 1024;
const MIB = 1024 * KIB;

/** 大きさを 1024 単位で出す（AC-2-4、AC-12-4）。 */
export function formatBytes(bytes: number): string {
  const round = (n: number) => String(Math.round(n * 10) / 10);
  if (bytes >= MIB) return `${round(bytes / MIB)} MB`;
  if (bytes >= KIB) return `${round(bytes / KIB)} KB`;
  return `${bytes} B`;
}

/** 時刻を、端末の時刻で「年/月/日 時:分」にする（AC-13-1）。 */
export function formatDateTime(ms: number): string {
  const d = new Date(ms);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}/${two(d.getMonth() + 1)}/${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}
