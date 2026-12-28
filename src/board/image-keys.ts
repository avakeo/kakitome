/** R2 に置く画像のキー（design.md 6 章）。Worker と Board の両方で使う。 */
export function imageKey(id: string, version: "original" | "thumb"): string {
  return `images/${id}/${version}`;
}

export function imageKeys(id: string): string[] {
  return [imageKey(id, "original"), imageKey(id, "thumb")];
}
