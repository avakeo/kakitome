type Props = { codes: readonly string[]; onDone: () => void };

/** 回復コードを 1 回だけ見せる画面（AC-8-10）。 */
export function RecoveryCodes({ codes, onDone }: Props) {
  return (
    <main class="login">
      <h1>回復コード</h1>
      <p>
        パスキーを使えなくなったときに、1 つにつき 1
        回だけ使えます。この画面は二度と表示されないので、パスワードマネージャーなどに書き留めてください。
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
    </main>
  );
}
