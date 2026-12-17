//! 端末の設定（T-110、design.md 14 章）。
//!
//! 送る先のスロットと 2 つのショートカットキーを、アプリのデータの場所の `settings.json` に置く。
//! サーバーには置かない（AC-14-16）。キーを変えるときは、新しいキーを登録してから古いキーを外し、
//! 登録できなければ前のキーのままにする（AC-14-19）。

use std::fmt;
use std::str::FromStr;

use serde::{Deserialize, Serialize};
use tauri_plugin_global_shortcut::{Modifiers, Shortcut};

/// スロットの数（src/web/slots.ts の SLOT_COUNT と合わせる）。
pub const SLOT_COUNT: u8 = 7;
/// 窓を開け閉めするキーの初期値（mac は Cmd、Windows は Ctrl。AC-14-3）。
pub const DEFAULT_TOGGLE_SHORTCUT: &str = "CommandOrControl+Shift+K";
/// クリップボードを送るキーの初期値（AC-14-15）。
pub const DEFAULT_SEND_SHORTCUT: &str = "CommandOrControl+Shift+J";
/// `settings.json` の中で、この設定を置く鍵。
pub const STORE_KEY: &str = "desktop";

/// 端末ごとの設定。画面とは camelCase の JSON でやりとりする。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopSettings {
    /// 送る先のスロット（0〜6）。初期値は 1 つ目（AC-14-16）
    pub send_slot: u8,
    /// 窓を開け閉めするキー（AC-14-3）
    pub toggle_shortcut: String,
    /// クリップボードを送るキー（AC-14-15）
    pub send_shortcut: String,
}

impl Default for DesktopSettings {
    fn default() -> Self {
        Self {
            send_slot: 0,
            toggle_shortcut: DEFAULT_TOGGLE_SHORTCUT.to_string(),
            send_shortcut: DEFAULT_SEND_SHORTCUT.to_string(),
        }
    }
}

/// どちらのキーか。エラーの文言に使う。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ShortcutKind {
    Toggle,
    Send,
}

impl ShortcutKind {
    fn label(self) -> &'static str {
        match self {
            ShortcutKind::Toggle => "窓を開け閉めするキー",
            ShortcutKind::Send => "クリップボードを送るキー",
        }
    }
}

/// 設定を保存できなかった理由。画面にそのまま出す。
#[derive(Debug, PartialEq, Eq)]
pub enum SettingsError {
    SlotOutOfRange,
    InvalidShortcut(ShortcutKind),
    SameShortcut,
    ShortcutUnavailable(ShortcutKind),
    ReservedShortcut(ShortcutKind),
    Save(String),
}

impl fmt::Display for SettingsError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            SettingsError::SlotOutOfRange => write!(f, "送る先のスロットを選んでください"),
            SettingsError::InvalidShortcut(kind) => write!(
                f,
                "{}には、Ctrl、Cmd、Alt のどれかと、ほかのキーを組み合わせてください",
                kind.label()
            ),
            SettingsError::SameShortcut => {
                write!(f, "2 つのショートカットキーに、同じキーは選べません")
            }
            SettingsError::ShortcutUnavailable(kind) => write!(
                f,
                "{}を登録できませんでした。ほかのアプリが使っているかもしれません。前のキーのままにします",
                kind.label()
            ),
            SettingsError::ReservedShortcut(kind) => write!(
                f,
                "{}に、コピー・切り取り・貼り付けのキー（C、V、X、Insert）は選べません",
                kind.label()
            ),
            SettingsError::Save(reason) => write!(f, "設定を保存できませんでした（{reason}）"),
        }
    }
}

/// キーの文字列を読む。Shift だけ、または修飾キーなしのキーは、ふつうの入力を奪うので断る。
/// コピー・切り取り・貼り付けのキーも断る（is_reserved）。
pub fn parse_shortcut(raw: &str) -> Option<Shortcut> {
    let shortcut = read_shortcut(raw)?;
    if is_reserved(&shortcut) {
        None
    } else {
        Some(shortcut)
    }
}

fn read_shortcut(raw: &str) -> Option<Shortcut> {
    let shortcut = Shortcut::from_str(raw).ok()?;
    let required = Modifiers::CONTROL | Modifiers::SUPER | Modifiers::ALT;
    if shortcut.mods.intersects(required) {
        Some(shortcut)
    } else {
        None
    }
}

/// C、V、X、Insert は、修飾キーが何でも断る。送るキーを貼り付けのキーにされると、
/// 貼り付けるたびにクリップボードがボードに送られ、画面にも渡ってしまう
/// （docs/review/security-review-m8.md の指摘 1）。ほかのアプリのコピーと貼り付けも奪う。
fn is_reserved(shortcut: &Shortcut) -> bool {
    use tauri_plugin_global_shortcut::Code;
    matches!(
        shortcut.key,
        Code::KeyC | Code::KeyV | Code::KeyX | Code::Insert
    )
}

/// キーの文字列を確かめる。断る理由も返す。
fn check_shortcut(raw: &str, kind: ShortcutKind) -> Result<Shortcut, SettingsError> {
    let shortcut = read_shortcut(raw).ok_or(SettingsError::InvalidShortcut(kind))?;
    if is_reserved(&shortcut) {
        return Err(SettingsError::ReservedShortcut(kind));
    }
    Ok(shortcut)
}

/// 画面から来た設定を確かめる。範囲の外、読めないキー、同じキーを断る（AC-14-19）。
pub fn validate(settings: &DesktopSettings) -> Result<(), SettingsError> {
    if settings.send_slot >= SLOT_COUNT {
        return Err(SettingsError::SlotOutOfRange);
    }
    let toggle = check_shortcut(&settings.toggle_shortcut, ShortcutKind::Toggle)?;
    let send = check_shortcut(&settings.send_shortcut, ShortcutKind::Send)?;
    if toggle.id() == send.id() {
        return Err(SettingsError::SameShortcut);
    }
    Ok(())
}

/// `settings.json` から読んだ値を、使える設定にする。欄ごとに、おかしな値は初期値に戻す
/// （ほかのアプリに書き換えられても、変なキーを登録しない。design.md 14 章）。
pub fn from_stored(value: Option<&serde_json::Value>) -> DesktopSettings {
    let defaults = DesktopSettings::default();
    let Some(object) = value.and_then(|value| value.as_object()) else {
        return defaults;
    };
    let send_slot = object
        .get("sendSlot")
        .and_then(|slot| slot.as_u64())
        .filter(|slot| *slot < u64::from(SLOT_COUNT))
        .map(|slot| slot as u8)
        .unwrap_or(defaults.send_slot);
    let read_shortcut = |key: &str, fallback: String| {
        object
            .get(key)
            .and_then(|raw| raw.as_str())
            .filter(|raw| parse_shortcut(raw).is_some())
            .map(str::to_string)
            .unwrap_or(fallback)
    };
    let toggle_shortcut = read_shortcut("toggleShortcut", defaults.toggle_shortcut.clone());
    let send_shortcut = read_shortcut("sendShortcut", defaults.send_shortcut.clone());
    let settings = DesktopSettings {
        send_slot,
        toggle_shortcut,
        send_shortcut,
    };
    // 2 つが同じキーになっていたら、キーだけ初期値に戻す
    if validate(&settings).is_err() {
        return DesktopSettings {
            send_slot,
            ..defaults
        };
    }
    settings
}

/// 押されたキーで何をするか（AC-14-3、AC-14-15）。
#[derive(Debug, PartialEq, Eq)]
pub enum ShortcutAction {
    Toggle,
    Send,
    Ignore,
}

pub fn shortcut_action(settings: &DesktopSettings, pressed: &Shortcut) -> ShortcutAction {
    let is = |raw: &str| parse_shortcut(raw).is_some_and(|shortcut| shortcut.id() == pressed.id());
    if is(&settings.toggle_shortcut) {
        ShortcutAction::Toggle
    } else if is(&settings.send_shortcut) {
        ShortcutAction::Send
    } else {
        ShortcutAction::Ignore
    }
}

/// OS へのキーの登録。テストでは差し替える。
pub trait ShortcutRegistry {
    fn register(&self, shortcut: Shortcut) -> Result<(), String>;
    fn unregister(&self, shortcut: Shortcut) -> Result<(), String>;
}

fn shortcuts_of(settings: &DesktopSettings) -> [(ShortcutKind, Option<Shortcut>); 2] {
    [
        (
            ShortcutKind::Toggle,
            parse_shortcut(&settings.toggle_shortcut),
        ),
        (ShortcutKind::Send, parse_shortcut(&settings.send_shortcut)),
    ]
}

fn contains(list: &[(ShortcutKind, Option<Shortcut>); 2], shortcut: Shortcut) -> bool {
    list.iter()
        .any(|(_, other)| other.is_some_and(|other| other.id() == shortcut.id()))
}

/// 起動したときに、2 つのキーを登録する。ほかのアプリと取り合えたら、そのキーだけ飛ばす。
/// トレイからは開け閉めできるので、起動は止めない（AC-14-3）。登録できなかったキーを返す。
pub fn register_initial(
    registry: &dyn ShortcutRegistry,
    settings: &DesktopSettings,
) -> Vec<ShortcutKind> {
    shortcuts_of(settings)
        .into_iter()
        .filter_map(|(kind, shortcut)| match shortcut {
            Some(shortcut) if registry.register(shortcut).is_ok() => None,
            _ => Some(kind),
        })
        .collect()
}

/// キーを古い設定から新しい設定へ切り替える。新しいキーを先に登録し、1 つでも登録できなければ
/// それまでに登録したものを外して、古いキーのままにする（AC-14-19）。
pub fn switch_shortcuts(
    registry: &dyn ShortcutRegistry,
    old: &DesktopSettings,
    new: &DesktopSettings,
) -> Result<(), SettingsError> {
    let old_list = shortcuts_of(old);
    let new_list = shortcuts_of(new);
    let mut added: Vec<Shortcut> = Vec::new();
    for (kind, shortcut) in new_list {
        let Some(shortcut) = shortcut else {
            return Err(SettingsError::InvalidShortcut(kind));
        };
        // 2 つを入れ替えたときなど、すでに登録してあるキーは登録し直さない
        if contains(&old_list, shortcut) {
            continue;
        }
        if registry.register(shortcut).is_err() {
            for shortcut in added {
                let _ = registry.unregister(shortcut);
            }
            return Err(SettingsError::ShortcutUnavailable(kind));
        }
        added.push(shortcut);
    }
    for (_, shortcut) in old_list {
        if let Some(shortcut) = shortcut {
            if !contains(&new_list, shortcut) {
                let _ = registry.unregister(shortcut);
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::cell::RefCell;
    use std::collections::HashSet;

    /// OS の登録の偽物。`taken` のキーは、ほかのアプリが使っているとして断る。
    #[derive(Default)]
    struct FakeRegistry {
        registered: RefCell<HashSet<u32>>,
        taken: HashSet<u32>,
    }

    impl FakeRegistry {
        fn taking(keys: &[&str]) -> Self {
            Self {
                taken: keys.iter().map(|key| id(key)).collect(),
                ..Self::default()
            }
        }

        fn has(&self, key: &str) -> bool {
            self.registered.borrow().contains(&id(key))
        }

        fn count(&self) -> usize {
            self.registered.borrow().len()
        }
    }

    impl ShortcutRegistry for FakeRegistry {
        fn register(&self, shortcut: Shortcut) -> Result<(), String> {
            if self.taken.contains(&shortcut.id())
                || !self.registered.borrow_mut().insert(shortcut.id())
            {
                return Err("taken".to_string());
            }
            Ok(())
        }

        fn unregister(&self, shortcut: Shortcut) -> Result<(), String> {
            self.registered.borrow_mut().remove(&shortcut.id());
            Ok(())
        }
    }

    fn id(key: &str) -> u32 {
        Shortcut::from_str(key).unwrap().id()
    }

    fn settings(slot: u8, toggle: &str, send: &str) -> DesktopSettings {
        DesktopSettings {
            send_slot: slot,
            toggle_shortcut: toggle.to_string(),
            send_shortcut: send.to_string(),
        }
    }

    #[test]
    fn ac_14_16_初期値は_1_つ目のスロットと_cmd_ctrl_shift_k_と_j() {
        let defaults = DesktopSettings::default();
        assert_eq!(defaults.send_slot, 0);
        assert_eq!(defaults.toggle_shortcut, "CommandOrControl+Shift+K");
        assert_eq!(defaults.send_shortcut, "CommandOrControl+Shift+J");
        assert_eq!(from_stored(None), defaults);
    }

    #[test]
    fn ac_14_16_保存した設定を読み戻せる() {
        let saved = settings(3, "Alt+Shift+M", "CommandOrControl+Alt+P");
        let value = serde_json::to_value(&saved).unwrap();
        assert_eq!(value["sendSlot"], 3);
        assert_eq!(from_stored(Some(&value)), saved);
    }

    #[test]
    fn ac_14_16_範囲の外や読めない値は_欄ごとに初期値に戻す() {
        let value =
            json!({ "sendSlot": 7, "toggleShortcut": "Alt+Shift+M", "sendShortcut": "nonsense" });
        assert_eq!(
            from_stored(Some(&value)),
            settings(0, "Alt+Shift+M", DEFAULT_SEND_SHORTCUT)
        );
        let value = json!({ "sendSlot": -1, "toggleShortcut": 5 });
        assert_eq!(from_stored(Some(&value)), DesktopSettings::default());
        assert_eq!(
            from_stored(Some(&json!("broken"))),
            DesktopSettings::default()
        );
    }

    #[test]
    fn ac_14_16_保存した_2_つのキーが同じなら_キーだけ初期値に戻す() {
        let value = json!({ "sendSlot": 4, "toggleShortcut": "Alt+Shift+M", "sendShortcut": "Alt+Shift+M" });
        assert_eq!(
            from_stored(Some(&value)),
            settings(4, DEFAULT_TOGGLE_SHORTCUT, DEFAULT_SEND_SHORTCUT)
        );
    }

    #[test]
    fn ac_14_19_同じキーや修飾キーのないキーは断る() {
        assert_eq!(
            validate(&settings(
                0,
                "CommandOrControl+Shift+K",
                "CmdOrCtrl+Shift+K"
            )),
            Err(SettingsError::SameShortcut)
        );
        assert_eq!(
            validate(&settings(0, "K", DEFAULT_SEND_SHORTCUT)),
            Err(SettingsError::InvalidShortcut(ShortcutKind::Toggle))
        );
        assert_eq!(
            validate(&settings(0, DEFAULT_TOGGLE_SHORTCUT, "Shift+J")),
            Err(SettingsError::InvalidShortcut(ShortcutKind::Send))
        );
        assert_eq!(
            validate(&settings(7, DEFAULT_TOGGLE_SHORTCUT, DEFAULT_SEND_SHORTCUT)),
            Err(SettingsError::SlotOutOfRange)
        );
        assert_eq!(
            validate(&settings(6, "Alt+Shift+M", "Control+Shift+P")),
            Ok(())
        );
    }

    #[test]
    fn ac_14_19_コピー_切り取り_貼り付けのキーは選べない() {
        for reserved in [
            "CommandOrControl+V",
            "CommandOrControl+Shift+V",
            "Alt+Shift+V",
            "CommandOrControl+C",
            "Control+Shift+C",
            "CommandOrControl+X",
            "Shift+Control+Insert",
        ] {
            assert_eq!(
                validate(&settings(0, DEFAULT_TOGGLE_SHORTCUT, reserved)),
                Err(SettingsError::ReservedShortcut(ShortcutKind::Send)),
                "{reserved}"
            );
            assert_eq!(
                validate(&settings(0, reserved, DEFAULT_SEND_SHORTCUT)),
                Err(SettingsError::ReservedShortcut(ShortcutKind::Toggle)),
                "{reserved}"
            );
        }
        // 保存した値がこのキーなら、初期値に戻す（ほかのアプリが settings.json を書き換えた場合）
        let stored = serde_json::json!({
            "sendSlot": 2,
            "toggleShortcut": DEFAULT_TOGGLE_SHORTCUT,
            "sendShortcut": "CommandOrControl+V",
        });
        assert_eq!(
            from_stored(Some(&stored)).send_shortcut,
            DEFAULT_SEND_SHORTCUT
        );
        assert!(SettingsError::ReservedShortcut(ShortcutKind::Send)
            .to_string()
            .contains("C、V、X"));
    }

    #[test]
    fn ac_14_19_キーを変えると_新しいキーを登録して古いキーを外す() {
        let registry = FakeRegistry::default();
        let old = DesktopSettings::default();
        assert!(register_initial(&registry, &old).is_empty());

        let new = settings(0, "Alt+Shift+M", DEFAULT_SEND_SHORTCUT);
        switch_shortcuts(&registry, &old, &new).unwrap();
        assert!(registry.has("Alt+Shift+M"));
        assert!(!registry.has(DEFAULT_TOGGLE_SHORTCUT));
        assert!(registry.has(DEFAULT_SEND_SHORTCUT));
        assert_eq!(registry.count(), 2);
    }

    #[test]
    fn ac_14_19_2_つのキーを入れ替えても登録し直しで失敗しない() {
        let registry = FakeRegistry::default();
        let old = DesktopSettings::default();
        register_initial(&registry, &old);

        let swapped = settings(0, DEFAULT_SEND_SHORTCUT, DEFAULT_TOGGLE_SHORTCUT);
        switch_shortcuts(&registry, &old, &swapped).unwrap();
        assert!(registry.has(DEFAULT_TOGGLE_SHORTCUT));
        assert!(registry.has(DEFAULT_SEND_SHORTCUT));
    }

    #[test]
    fn ac_14_19_ほかのアプリが使うキーなら_前のキーのままにする() {
        let registry = FakeRegistry::taking(&["Alt+Shift+P"]);
        let old = DesktopSettings::default();
        register_initial(&registry, &old);

        let new = settings(0, "Alt+Shift+M", "Alt+Shift+P");
        assert_eq!(
            switch_shortcuts(&registry, &old, &new),
            Err(SettingsError::ShortcutUnavailable(ShortcutKind::Send))
        );
        // 先に登録できた窓のキーも外し、前の 2 つだけが残る
        assert!(!registry.has("Alt+Shift+M"));
        assert!(registry.has(DEFAULT_TOGGLE_SHORTCUT));
        assert!(registry.has(DEFAULT_SEND_SHORTCUT));
        assert_eq!(registry.count(), 2);
    }

    #[test]
    fn ac_14_3_起動時に取り合えたキーは飛ばし_ほかのキーは登録する() {
        let registry = FakeRegistry::taking(&[DEFAULT_TOGGLE_SHORTCUT]);
        let failed = register_initial(&registry, &DesktopSettings::default());
        assert_eq!(failed, vec![ShortcutKind::Toggle]);
        assert!(registry.has(DEFAULT_SEND_SHORTCUT));
    }

    #[test]
    fn ac_14_15_押されたキーを_設定のキーで見分ける() {
        let current = settings(0, "Alt+Shift+M", "Alt+Shift+P");
        let pressed = |key: &str| Shortcut::from_str(key).unwrap();
        assert_eq!(
            shortcut_action(&current, &pressed("Alt+Shift+M")),
            ShortcutAction::Toggle
        );
        assert_eq!(
            shortcut_action(&current, &pressed("Alt+Shift+P")),
            ShortcutAction::Send
        );
        assert_eq!(
            shortcut_action(&current, &pressed(DEFAULT_TOGGLE_SHORTCUT)),
            ShortcutAction::Ignore
        );
    }
}
