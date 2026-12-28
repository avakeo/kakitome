type Props = { codes: readonly string[]; onDone: () => void };

/** 回復コードを 1 回だけ見せる（AC-8-10）。最初の登録のあとと、作り直したあとに使う。 */
export function RecoveryCodes({ codes, onDone }: Props) {
  return (
    <section class="login">
      <h2>回復コード</h2>
      <p>
        パスキーを使えなくなったときに、1 つにつき 1
        回だけ使えます。二度と表示されないので、パスワードマネージャーなどに書き留めてください。
      </p>
      <ul class="codes" aria-label="回復コード">
        {codes.map((code) => (
          <li key={code}>
            <code>{code}</code>
          </li>
        ))}
      </ul>
      <button type="button" onClick={onDone}>
        書き留めました
      </button>
    </section>
  );
}
