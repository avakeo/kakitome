/** ただ 1 つの Board を返す（design.md ADR-2）。 */
export function boardStub(env: Env) {
  return env.BOARD.get(env.BOARD.idFromName("board"));
}
