/**
 * 項目のボタンのアイコン。色は文字の色（currentColor）に合わせ、暗い画面でも見えるようにする。
 * CopyIcon と SaveIcon は「イラストレーション・アイコン素材」（デジタル庁）
 * https://www.digital.go.jp/policies/servicedesign/designsystem/Illustration_Icons/ の
 * copy_line と download_line を元に、色を currentColor に変えて使っている。
 * DeleteIcon は Material Symbols（Google、Apache License 2.0）の delete（outlined）。
 */

type Props = { size?: number };

export function CopyIcon({ size = 20 }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        fill-rule="evenodd"
        clip-rule="evenodd"
        d="M7.5 18H20V2.5H7.5V18ZM18.5 16.5H9V4H18.5V16.5ZM4 21.5002H15.8V20.0002H5.5V6.7002H4V21.5002Z"
      />
    </svg>
  );
}

export function SaveIcon({ size = 20 }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        fill-rule="evenodd"
        clip-rule="evenodd"
        d="M18 9L19 10L12 17.1L5 10L6 9L11.2 14.2V3H12.7V14.2L18 9ZM3 21V19.5H21V21H3Z"
      />
    </svg>
  );
}

export function DeleteIcon({ size = 20 }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 -960 960 960" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        d="M280-120q-33 0-56.5-23.5T200-200v-520h-40v-80h200v-40h240v40h200v80h-40v520q0 33-23.5 56.5T680-120H280Zm400-600H280v520h400v-520ZM360-280h80v-360h-80v360Zm160 0h80v-360h-80v360ZM280-720v520-520Z"
      />
    </svg>
  );
}
