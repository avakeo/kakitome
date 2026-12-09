use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, WindowEvent};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_positioner::{Position, WindowExt as PositionerWindowExt};

pub mod auth;

/// アプリがつなぐサーバー（design.md 14 章）。
pub const API_BASE: &str = "https://kakitome.avakeo.workers.dev";

/// 窓のラベル（tauri.conf.json と合わせる）。
const MAIN_WINDOW: &str = "main";
/// トレイのアイコンの ID。
const TRAY_ID: &str = "main";
/// 窓の表示と非表示を画面に知らせるイベント（desktop-tauri.ts と合わせる）。
const VISIBILITY_EVENT: &str = "kakitome://visibility";
/// 窓を開け閉めするショートカットキー（mac は Cmd、Windows は Ctrl。AC-14-3）。
const TOGGLE_SHORTCUT: &str = "CommandOrControl+Shift+K";
/// トレイメニューの「開く／閉じる」の項目 ID。
const MENU_TOGGLE: &str = "toggle";
/// トレイメニューの「終了」の項目 ID。
const MENU_QUIT: &str = "quit";

/// 画面に渡すアクセストークン。画面にはリフレッシュトークンを渡さない（design.md 14 章）。
/// `refresh` が true なら、保存したリフレッシュトークンで作り直す。
#[tauri::command]
fn app_access_token(
    auth: tauri::State<'_, auth::AppAuth>,
    refresh: bool,
) -> Result<String, String> {
    let result = if refresh {
        auth.refresh_now()
    } else {
        auth.access_token()
    };
    result.map_err(|error| error.to_string())
}

/// 自動起動が入っているか（AC-14-12）。
#[tauri::command]
fn autostart_enabled(app: AppHandle) -> Result<bool, String> {
    use tauri_plugin_autostart::ManagerExt;

    app.autolaunch()
        .is_enabled()
        .map_err(|error| error.to_string())
}

/// 自動起動を入れる・切る（AC-14-12）。
#[tauri::command]
fn set_autostart(app: AppHandle, enabled: bool) -> Result<(), String> {
    use tauri_plugin_autostart::ManagerExt;

    let manager = app.autolaunch();
    let result = if enabled {
        manager.enable()
    } else {
        manager.disable()
    };
    result.map_err(|error| error.to_string())
}

/// 窓の表示を画面に知らせる。画面は、隠れているあいだ通信しない（AC-14-13）。
fn emit_visibility(app: &AppHandle, visible: bool) {
    let _ = app.emit(VISIBILITY_EVENT, visible);
}

fn main_window_visible(app: &AppHandle) -> bool {
    app.get_webview_window(MAIN_WINDOW)
        .and_then(|window| window.is_visible().ok())
        .unwrap_or(false)
}

/// 窓をアイコンのそばに出す（AC-14-2）。トレイの位置がまだ分からなければ画面の真ん中。
fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        if window
            .move_window_constrained(Position::TrayCenter)
            .is_err()
        {
            let _ = window.move_window(Position::Center);
        }
        let _ = window.show();
        let _ = window.set_focus();
        emit_visibility(app, true);
    }
}

/// 窓を隠す。閉じずに隠すだけなので、トレイからすぐ出せる（AC-14-2）。
fn hide_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        let _ = window.hide();
    }
    emit_visibility(app, false);
}

/// 窓の開け閉めを切り替える（AC-14-2、AC-14-3）。
fn toggle_main_window(app: &AppHandle) {
    if main_window_visible(app) {
        hide_main_window(app);
    } else {
        show_main_window(app);
    }
}

/// トレイメニューで選ばれた項目（押せるものだけを、先に決める）。
#[derive(Debug, PartialEq, Eq)]
enum TrayMenuAction {
    Toggle,
    Quit,
    Ignore,
}

fn tray_menu_action(id: &str) -> TrayMenuAction {
    match id {
        MENU_TOGGLE => TrayMenuAction::Toggle,
        MENU_QUIT => TrayMenuAction::Quit,
        _ => TrayMenuAction::Ignore,
    }
}

/// 窓の中で移動できる宛先か。アプリの画面だけに絞る（AC-14-11、design.md 14 章）。
fn is_app_url(raw: &str) -> bool {
    let Ok(url) = url::Url::parse(raw) else {
        return false;
    };
    match url.scheme() {
        // mac は tauri://localhost、Windows は http://tauri.localhost で画面を出す
        "tauri" => url.host_str() == Some("localhost"),
        "http" => {
            url.host_str() == Some("tauri.localhost")
                // 開発中は、vite の dev サーバーからも読めるようにする
                || (cfg!(debug_assertions)
                    && matches!(url.host_str(), Some("localhost" | "127.0.0.1")))
        }
        "about" => url.path() == "blank",
        _ => false,
    }
}

/// 窓の中の移動を、アプリの画面だけに絞るプラグイン（AC-14-11）。
fn navigation_guard_plugin<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("kakitome-navigation")
        .on_navigation(|_webview, url| is_app_url(url.as_str()))
        .build()
}

/// トレイのアイコンを作る。左クリックで窓を開け閉めし、メニューからも開け閉め・終了できる。
fn build_tray(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let toggle_item = MenuItem::with_id(
        app,
        MENU_TOGGLE,
        "kakitome を開く／閉じる",
        true,
        None::<&str>,
    )?;
    let quit_item = MenuItem::with_id(app, MENU_QUIT, "終了", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&toggle_item, &quit_item])?;

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .tooltip("kakitome")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match tray_menu_action(event.id().as_ref()) {
            TrayMenuAction::Toggle => toggle_main_window(app),
            TrayMenuAction::Quit => app.exit(0),
            TrayMenuAction::Ignore => {}
        })
        .on_tray_icon_event(|tray, event| {
            // アイコンの位置を覚えてからでないと、そばに窓を出せない
            tauri_plugin_positioner::on_tray_event(tray.app_handle(), &event);
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_main_window(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

/// デスクトップアプリを起動する（design.md 14 章）。
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_positioner::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        toggle_main_window(app);
                    }
                })
                .build(),
        )
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(navigation_guard_plugin())
        .invoke_handler(tauri::generate_handler![
            app_access_token,
            autostart_enabled,
            set_autostart
        ])
        .on_window_event(|window, event| match event {
            // 窓の外を押し、ほかのアプリに移ったら隠す（AC-14-2）
            WindowEvent::Focused(false) => hide_main_window(window.app_handle()),
            // 窓の閉じるボタンでは落とさず、隠すだけにする（トレイから出せる）
            WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                hide_main_window(window.app_handle());
            }
            _ => {}
        })
        .on_page_load(|webview, payload| {
            // 画面が読み終わった時点で、窓の表示をもう一度知らせる（取りこぼし対策）
            if payload.event() == tauri::webview::PageLoadEvent::Finished {
                let app = webview.app_handle();
                emit_visibility(app, main_window_visible(app));
            }
        })
        .setup(|app| {
            app.manage(auth::AppAuth::new(API_BASE)?);
            // mac では Dock に出さず、メニューバーだけで動かす（AC-14-1）
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            build_tray(app)?;
            // ショートカットキーは、ほかのアプリと取り合えたら失敗する。そのときも、
            // トレイからは開け閉めできるように、起動は止めない（AC-14-3）
            let _ = app.handle().global_shortcut().on_shortcut(
                TOGGLE_SHORTCUT,
                |app, _shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        toggle_main_window(app);
                    }
                },
            );
            // 起動直後は窓を隠してある。画面にも知らせておく（AC-14-13）
            emit_visibility(app.handle(), false);
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running kakitome");
}

#[cfg(test)]
mod tests {
    use super::{is_app_url, tray_menu_action, TrayMenuAction, MENU_QUIT, MENU_TOGGLE};

    #[test]
    fn tray_menu_ids_map_to_actions() {
        assert_eq!(tray_menu_action(MENU_TOGGLE), TrayMenuAction::Toggle);
        assert_eq!(tray_menu_action(MENU_QUIT), TrayMenuAction::Quit);
        assert_eq!(tray_menu_action("unknown"), TrayMenuAction::Ignore);
    }

    #[test]
    fn ac_14_11_窓の中の移動はアプリの画面だけに絞る() {
        // mac の tauri://、Windows の http://tauri.localhost だけを許す
        assert!(is_app_url("tauri://localhost/index.html"));
        assert!(is_app_url("http://tauri.localhost/index.html"));
        assert!(is_app_url("about:blank"));
        // 外のページへは、窓の中では移れない（システムのブラウザで開く）
        assert!(!is_app_url("https://example.com/"));
        assert!(!is_app_url("http://example.com/"));
        assert!(!is_app_url("https://tauri.localhost.evil.example/"));
        assert!(!is_app_url("tauri://evil.example/index.html"));
        assert!(!is_app_url("data:text/html,hi"));
        assert!(!is_app_url("file:///etc/passwd"));
    }
}
