//! クリップボードを送る（T-111、design.md 14 章）。
//!
//! 送るキーかトレイのメニューで送る操作を受け付け、隠れた画面にイベントを送る。画面は
//! `take_clipboard_for_send` でクリップボードの中身を受け取り、送り終えたら
//! `finish_clipboard_send` で結果を返す。Rust は結果から決まった文の通知を出す（AC-14-18）。
//!
//! 画面にはクリップボードを読む権限を渡さない。送る操作を受け付けたあとの 1 回だけ、
//! Rust が読んで渡す。画面に入り込んだスクリプトが、いつでもクリップボードを読めないようにするため。

use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

/// 送る操作から、画面が中身を受け取るまでの上限。
pub const TAKE_TIMEOUT: Duration = Duration::from_secs(10);
/// 中身を渡してから、結果が返るまでの上限。過ぎたら次の送る操作を受け付ける。
pub const FINISH_TIMEOUT: Duration = Duration::from_secs(120);

/// 中身の種類（src/web/clipboard-send.ts と合わせる）。
const KIND_EMPTY: u8 = 0;
const KIND_TEXT: u8 = 1;
const KIND_IMAGE: u8 = 2;

/// クリップボードの中身。
#[derive(Debug, PartialEq, Eq)]
pub enum ClipboardContent {
    Empty,
    Text(String),
    Image {
        width: u32,
        height: u32,
        rgba: Vec<u8>,
    },
}

/// テキストがあればテキスト、なければ画像を送る（design.md 14 章）。
pub fn pick_content(text: Option<String>, image: Option<(u32, u32, Vec<u8>)>) -> ClipboardContent {
    if let Some(text) = text.filter(|text| !text.is_empty()) {
        return ClipboardContent::Text(text);
    }
    match image {
        Some((width, height, rgba))
            if width > 0
                && height > 0
                && Some(rgba.len()) == (width as usize).checked_mul(height as usize * 4) =>
        {
            ClipboardContent::Image {
                width,
                height,
                rgba,
            }
        }
        _ => ClipboardContent::Empty,
    }
}

/// 画面に渡すバイト列。1 バイト目が種類、2 バイト目が送る先のスロット。
/// テキストはそのあとに UTF-8、画像は幅と高さ（u32 LE）のあとに RGBA の画素が続く。
pub fn encode(content: &ClipboardContent, slot: u8) -> Vec<u8> {
    match content {
        ClipboardContent::Empty => vec![KIND_EMPTY, slot],
        ClipboardContent::Text(text) => {
            let mut out = Vec::with_capacity(2 + text.len());
            out.extend([KIND_TEXT, slot]);
            out.extend(text.as_bytes());
            out
        }
        ClipboardContent::Image {
            width,
            height,
            rgba,
        } => {
            let mut out = Vec::with_capacity(10 + rgba.len());
            out.extend([KIND_IMAGE, slot]);
            out.extend(width.to_le_bytes());
            out.extend(height.to_le_bytes());
            out.extend(rgba);
            out
        }
    }
}

/// 画面が返す結果。中身は入れない（AC-14-18）。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SendOutcome {
    Sent { slot: u8 },
    Empty,
    Unsupported,
    TooLarge,
    Offline,
    LoggedOut,
    Failed,
}

/// 通知の文。スロットの番号と結果だけを出し、項目の中身は出さない（AC-14-18）。
pub fn notification_text(outcome: &SendOutcome) -> String {
    let reason = match outcome {
        SendOutcome::Sent { slot } => {
            return format!("スロット {} に送りました", u16::from(*slot) + 1)
        }
        SendOutcome::Empty => "クリップボードに送れるものがありません",
        SendOutcome::Unsupported => "テキストと画像だけを送れます",
        SendOutcome::TooLarge => "上限を超えています",
        SendOutcome::Offline => "つながっていません",
        SendOutcome::LoggedOut => "ログインしていません。kakitome を開いてログインしてください",
        SendOutcome::Failed => "もう一度試してください",
    };
    format!("送れませんでした。{reason}")
}

#[derive(Debug, Clone, Copy)]
enum Stage {
    Idle,
    Requested(Instant),
    Taken(Instant),
}

/// 送る操作の進み具合。受け付けた操作 1 回につき、中身を 1 回だけ渡す。
pub struct SendGate(Mutex<Stage>);

impl Default for SendGate {
    fn default() -> Self {
        Self(Mutex::new(Stage::Idle))
    }
}

impl SendGate {
    /// 送る操作を受け付ける。送っている途中なら断る（キーを続けて押しても 1 回だけ送る）。
    pub fn request(&self, now: Instant) -> bool {
        let Ok(mut stage) = self.0.lock() else {
            return false;
        };
        let busy = match *stage {
            Stage::Idle => false,
            Stage::Requested(at) => now.saturating_duration_since(at) <= TAKE_TIMEOUT,
            Stage::Taken(at) => now.saturating_duration_since(at) <= FINISH_TIMEOUT,
        };
        if busy {
            return false;
        }
        *stage = Stage::Requested(now);
        true
    }

    /// 画面に中身を渡してよいか。受け付けた操作のあと 1 回だけ true を返す。
    pub fn take(&self, now: Instant) -> bool {
        let Ok(mut stage) = self.0.lock() else {
            return false;
        };
        match *stage {
            Stage::Requested(at) if now.saturating_duration_since(at) <= TAKE_TIMEOUT => {
                *stage = Stage::Taken(now);
                true
            }
            _ => false,
        }
    }

    /// 結果を受け取る。中身を渡したあと 1 回だけ true を返す。
    pub fn finish(&self) -> bool {
        let Ok(mut stage) = self.0.lock() else {
            return false;
        };
        match *stage {
            Stage::Taken(_) => {
                *stage = Stage::Idle;
                true
            }
            _ => false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ac_14_17_テキストがあればテキスト_なければ画像_どちらもなければ空() {
        let image = (1, 1, vec![1, 2, 3, 4]);
        assert_eq!(
            pick_content(Some("メモ".into()), Some(image.clone())),
            ClipboardContent::Text("メモ".into())
        );
        assert_eq!(
            pick_content(Some(String::new()), Some(image.clone())),
            ClipboardContent::Image {
                width: 1,
                height: 1,
                rgba: vec![1, 2, 3, 4]
            }
        );
        assert_eq!(pick_content(None, Some(image)), {
            ClipboardContent::Image {
                width: 1,
                height: 1,
                rgba: vec![1, 2, 3, 4],
            }
        });
        assert_eq!(pick_content(None, None), ClipboardContent::Empty);
        // 画素の数が幅と高さに合わない画像は送らない
        assert_eq!(
            pick_content(None, Some((2, 2, vec![0; 4]))),
            ClipboardContent::Empty
        );
    }

    #[test]
    fn ac_14_16_画面に渡すバイト列に_種類と送る先のスロットを入れる() {
        assert_eq!(encode(&ClipboardContent::Empty, 3), vec![KIND_EMPTY, 3]);
        assert_eq!(
            encode(&ClipboardContent::Text("あ".into()), 6),
            vec![KIND_TEXT, 6, 0xe3, 0x81, 0x82]
        );
        let image = ClipboardContent::Image {
            width: 2,
            height: 1,
            rgba: vec![9; 8],
        };
        let mut expected = vec![KIND_IMAGE, 0, 2, 0, 0, 0, 1, 0, 0, 0];
        expected.extend([9; 8]);
        assert_eq!(encode(&image, 0), expected);
    }

    #[test]
    fn ac_14_18_通知の文は結果とスロットの番号だけで_中身を出さない() {
        assert_eq!(
            notification_text(&SendOutcome::Sent { slot: 0 }),
            "スロット 1 に送りました"
        );
        assert_eq!(
            notification_text(&SendOutcome::Sent { slot: 6 }),
            "スロット 7 に送りました"
        );
        for (outcome, reason) in [
            (SendOutcome::Empty, "送れるものがありません"),
            (SendOutcome::Unsupported, "テキストと画像だけ"),
            (SendOutcome::TooLarge, "上限を超えています"),
            (SendOutcome::Offline, "つながっていません"),
            (SendOutcome::LoggedOut, "ログインしていません"),
            (SendOutcome::Failed, "もう一度"),
        ] {
            let text = notification_text(&outcome);
            assert!(text.starts_with("送れませんでした。"), "{text}");
            assert!(text.contains(reason), "{text}");
        }
    }

    #[test]
    fn ac_14_18_画面からの結果は_kind_の名前で読み_中身の欄は受け付けない() {
        let sent: SendOutcome = serde_json::from_str(r#"{"kind":"sent","slot":2}"#).unwrap();
        assert_eq!(sent, SendOutcome::Sent { slot: 2 });
        let too_large: SendOutcome = serde_json::from_str(r#"{"kind":"tooLarge"}"#).unwrap();
        assert_eq!(too_large, SendOutcome::TooLarge);
        let logged_out: SendOutcome = serde_json::from_str(r#"{"kind":"loggedOut"}"#).unwrap();
        assert_eq!(logged_out, SendOutcome::LoggedOut);
        assert!(serde_json::from_str::<SendOutcome>(r#"{"kind":"message"}"#).is_err());
    }

    #[test]
    fn ac_14_15_送る操作のあと_中身は1回だけ渡し_結果も1回だけ受け取る() {
        let gate = SendGate::default();
        let now = Instant::now();
        // 送る操作がなければ渡さない（画面から勝手に読めない）
        assert!(!gate.take(now));
        assert!(!gate.finish());

        assert!(gate.request(now));
        // 送っている途中は、続けて押しても受け付けない
        assert!(!gate.request(now));
        assert!(gate.take(now));
        assert!(!gate.take(now));
        assert!(!gate.request(now));
        assert!(gate.finish());
        assert!(!gate.finish());
        // 終わったら、また受け付ける
        assert!(gate.request(now));
    }

    #[test]
    fn ac_14_15_画面が受け取らないまま時間が過ぎたら_渡さずに次の操作を受け付ける() {
        let gate = SendGate::default();
        let start = Instant::now();
        assert!(gate.request(start));
        let late = start + TAKE_TIMEOUT + Duration::from_secs(1);
        assert!(!gate.take(late));
        assert!(gate.request(late));
        assert!(gate.take(late));
        // 結果が返らないまま時間が過ぎても、次の操作を受け付ける
        let later = late + FINISH_TIMEOUT + Duration::from_secs(1);
        assert!(gate.request(later));
    }
}
