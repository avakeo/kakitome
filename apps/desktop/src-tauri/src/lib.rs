use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, WindowEvent};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_positioner::{Position, WindowExt as PositionerWindowExt};
use tauri_plugin_store::StoreExt;

pub mod auth;
pub mod clipboard_send;
mod dock;
mod selfhost;
pub mod server;
pub mod settings;
pub mod setup;
mod updates;

/// アプリがつなぐサーバーと、そのログイン。サーバーは server.json から読む（design.md 15 章）。
pub(crate) struct Connection {
    pub(crate) file: server::ServerFile,
    current: Mutex<Option<(String, Arc<auth::AppAuth>)>>,
}

impl Connection {
    fn auth(&self) -> Result<Arc<auth::AppAuth>, String> {
        self.current
            .lock()
            .map_err(|error| error.to_string())?
            .as_ref()
            .map(|(_, auth)| Arc::clone(auth))
            .ok_or_else(|| "つなぐサーバーが決まっていません".to_string())
    }

    /// つないでいるサーバーのアドレス。
    pub(crate) fn address(&self) -> Result<Option<String>, String> {
        Ok(self
            .current
            .lock()
            .map_err(|error| error.to_string())?
            .as_ref()
            .map(|(address, _)| address.clone()))
    }

    pub(crate) fn set(&self, address: Option<String>) -> Result<(), String> {
        let next = match address {
            Some(address) => {
                let auth = auth::AppAuth::new(&address).map_err(|error| error.to_string())?;
                Some((address, Arc::new(auth)))
            }
            None => None,
        };
        *self.current.lock().map_err(|error| error.to_string())? = next;
        Ok(())
    }
}

/// 窓のラベル（tauri.conf.json と合わせる）。
const MAIN_WINDOW: &str = "main";
/// トレイのアイコンの ID。
const TRAY_ID: &str = "main";
/// 窓の表示と非表示を画面に知らせるイベント（desktop-tauri.ts と合わせる）。
const VISIBILITY_EVENT: &str = "kakitome://visibility";
/// 端末の設定を置くファイル（アプリのデータの場所に作られる。design.md 14 章）。
const SETTINGS_FILE: &str = "settings.json";
/// トレイメニューの「開く／閉じる」の項目 ID。
const MENU_TOGGLE: &str = "toggle";
/// トレイメニューの「クリップボードを送る」の項目 ID（AC-14-15）。
const MENU_SEND: &str = "send";
/// クリップボードを送るよう画面に知らせるイベント（desktop-tauri.ts と合わせる）。
const SEND_CLIPBOARD_EVENT: &str = "kakitome://send-clipboard";
/// トレイメニューの「終了」の項目 ID。
const MENU_QUIT: &str = "quit";
/// ログインの待ち受けの上限（5 分。design.md 14 章）。
const LOGIN_TIMEOUT: Duration = Duration::from_secs(300);

/// 画面に渡すアクセストークン。画面にはリフレッシュトークンを渡さない（design.md 14 章）。
/// `refresh` が true なら、保存したリフレッシュトークンで作り直す。
#[tauri::command]
fn app_access_token(
    connection: tauri::State<'_, Connection>,
    refresh: bool,
) -> Result<String, String> {
    let auth = connection.auth()?;
    let result = if refresh {
        auth.refresh_now()
    } else {
        auth.access_token()
    };
    result.map_err(|error| error.to_string())
}

/// ログインか確かめ直しを始める。ブラウザを開く方法は差し替える（テスト用）。
fn start_login<F>(
    auth: &auth::AppAuth,
    purpose: auth::LoginPurpose,
    open_browser: F,
) -> Result<(), String>
where
    F: FnOnce(&str) -> Result<(), String>,
{
    let result = match &purpose {
        auth::LoginPurpose::Login => {
            auth.login(auth::Device::current(), LOGIN_TIMEOUT, open_browser)
        }
        auth::LoginPurpose::Reauth { session_id } => auth.reauth(
            session_id,
            auth::Device::current(),
            LOGIN_TIMEOUT,
            open_browser,
        ),
    };
    result.map_err(|error| error.to_string())
}

/// ログインの URL を、システムのブラウザで開く（AC-14-7）。
pub(crate) fn open_in_browser(app: &AppHandle, url: &str) -> Result<(), String> {
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|error| error.to_string())
}

/// 別のスレッドでログインの流れを待つ。待っている間も窓は止めない（AC-14-7）。
async fn run_login_blocking(
    auth: Arc<auth::AppAuth>,
    app: AppHandle,
    purpose: auth::LoginPurpose,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        start_login(&auth, purpose, |url| open_in_browser(&app, url))
    })
    .await
    .map_err(|error| error.to_string())?
}

/// ブラウザでログインを始める（AC-14-7）。終わるまで待つ。
#[tauri::command]
async fn app_login(connection: tauri::State<'_, Connection>, app: AppHandle) -> Result<(), String> {
    run_login_blocking(connection.auth()?, app, auth::LoginPurpose::Login).await
}

/// ブラウザで確かめ直す（AC-14-10）。終わるまで待つ。
#[tauri::command]
async fn app_reauth(
    connection: tauri::State<'_, Connection>,
    app: AppHandle,
    session_id: String,
) -> Result<(), String> {
    run_login_blocking(
        connection.auth()?,
        app,
        auth::LoginPurpose::Reauth { session_id },
    )
    .await
}

/// 保存したサーバーのアドレス。決まっていなければ None（AC-15-1）。
#[tauri::command]
fn server_address(connection: tauri::State<'_, Connection>) -> Result<Option<String>, String> {
    connection.address()
}

/// 公開済みのサーバーにつなぐ。形と /api/health を確かめてから保存する（AC-15-10）。
#[tauri::command]
async fn connect_server(
    connection: tauri::State<'_, Connection>,
    address: String,
) -> Result<String, String> {
    let file = server::ServerFile::new(connection.file.path().to_path_buf());
    let address = tauri::async_runtime::spawn_blocking(move || {
        server::connect(&address, &server::HttpHealthCheck::new(), &file)
    })
    .await
    .map_err(|error| error.to_string())?
    .map_err(|error| error.to_string())?;
    connection.set(Some(address.clone()))?;
    Ok(address)
}

/// つなぐサーバーを忘れる。保存したログインの情報も消す（AC-15-12）。
#[tauri::command]
fn forget_server(connection: tauri::State<'_, Connection>) -> Result<(), String> {
    if let Ok(auth) = connection.auth() {
        auth.logout().map_err(|error| error.to_string())?;
    }
    connection
        .file
        .delete()
        .map_err(|error| error.to_string())?;
    connection.set(None)
}

/// 保管したリフレッシュトークンと、メモリのアクセストークンを消す（ログアウト。AC-14-8）。
#[tauri::command]
fn app_logout(connection: tauri::State<'_, Connection>) -> Result<(), String> {
    connection
        .auth()?
        .logout()
        .map_err(|error| error.to_string())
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

/// いまの端末の設定。キーが押されたとき、どちらのキーかをこれで見分ける（AC-14-19）。
struct SettingsState(Mutex<settings::DesktopSettings>);

/// OS へのキーの登録を、tauri-plugin-global-shortcut で行う。
struct AppShortcutRegistry<'a>(&'a AppHandle);

impl settings::ShortcutRegistry for AppShortcutRegistry<'_> {
    fn register(&self, shortcut: Shortcut) -> Result<(), String> {
        self.0
            .global_shortcut()
            .register(shortcut)
            .map_err(|error| error.to_string())
    }

    fn unregister(&self, shortcut: Shortcut) -> Result<(), String> {
        self.0
            .global_shortcut()
            .unregister(shortcut)
            .map_err(|error| error.to_string())
    }
}

/// `settings.json` から端末の設定を読む。読めない値は初期値にする（AC-14-16）。
fn load_settings(app: &AppHandle) -> settings::DesktopSettings {
    let stored = app
        .store(SETTINGS_FILE)
        .ok()
        .and_then(|store| store.get(settings::STORE_KEY));
    settings::from_stored(stored.as_ref())
}

/// 端末の設定を `settings.json` に書く。
fn save_settings(app: &AppHandle, value: &settings::DesktopSettings) -> Result<(), String> {
    let store = app
        .store(SETTINGS_FILE)
        .map_err(|error| error.to_string())?;
    let json = serde_json::to_value(value).map_err(|error| error.to_string())?;
    store.set(settings::STORE_KEY, json);
    store.save().map_err(|error| error.to_string())
}

/// 端末の設定を返す（AC-14-16、AC-14-19）。
#[tauri::command]
fn get_desktop_settings(state: tauri::State<'_, SettingsState>) -> settings::DesktopSettings {
    state
        .0
        .lock()
        .map(|current| current.clone())
        .unwrap_or_default()
}

/// 端末の設定を変える。キーを登録できなければ、前の設定のままにする（AC-14-19）。
#[tauri::command]
fn set_desktop_settings(
    app: AppHandle,
    state: tauri::State<'_, SettingsState>,
    settings: settings::DesktopSettings,
) -> Result<settings::DesktopSettings, String> {
    settings::validate(&settings).map_err(|error| error.to_string())?;
    let mut current = state.0.lock().map_err(|error| error.to_string())?;
    let registry = AppShortcutRegistry(&app);
    settings::switch_shortcuts(&registry, &current, &settings)
        .map_err(|error| error.to_string())?;
    if let Err(reason) = save_settings(&app, &settings) {
        // 保存できなければ、キーも前に戻す
        let _ = settings::switch_shortcuts(&registry, &settings, &current);
        return Err(settings::SettingsError::Save(reason).to_string());
    }
    *current = settings.clone();
    Ok(settings)
}

/// 押されたキーに合わせて動く（AC-14-3、AC-14-15）。
fn on_shortcut_pressed(app: &AppHandle, pressed: &Shortcut) {
    let action = match app.try_state::<SettingsState>() {
        Some(state) => match state.0.lock() {
            Ok(current) => settings::shortcut_action(&current, pressed),
            Err(_) => return,
        },
        None => return,
    };
    match action {
        settings::ShortcutAction::Toggle => toggle_main_window(app),
        settings::ShortcutAction::Send => request_clipboard_send(app),
        settings::ShortcutAction::Ignore => {}
    }
}

/// クリップボードを送る操作を受け付け、隠れたままの画面に知らせる。窓は開かない（AC-14-15）。
/// 送っている途中なら、続けて押しても受け付けない。
fn request_clipboard_send(app: &AppHandle) {
    let Some(gate) = app.try_state::<clipboard_send::SendGate>() else {
        return;
    };
    if gate.request(Instant::now()) {
        let _ = app.emit_to(MAIN_WINDOW, SEND_CLIPBOARD_EVENT, ());
    }
}

/// 送る操作のあと 1 回だけ、クリップボードの中身と送る先のスロットを画面に渡す（AC-14-16、AC-14-17）。
/// 画面にはクリップボードを読む権限を渡さず、ここでだけ読む。
#[tauri::command]
fn take_clipboard_for_send(
    app: AppHandle,
    gate: tauri::State<'_, clipboard_send::SendGate>,
    state: tauri::State<'_, SettingsState>,
) -> Result<tauri::ipc::Response, String> {
    if !gate.take(Instant::now()) {
        return Err("送る操作がされていません".to_string());
    }
    let slot = state
        .0
        .lock()
        .map(|current| current.send_slot)
        .unwrap_or_default();
    let clipboard = app.clipboard();
    let text = clipboard.read_text().ok();
    let image = if text.as_deref().is_some_and(|text| !text.is_empty()) {
        None
    } else {
        clipboard
            .read_image()
            .ok()
            .map(|image| (image.width(), image.height(), image.rgba().to_vec()))
    };
    let content = clipboard_send::pick_content(text, image);
    Ok(tauri::ipc::Response::new(clipboard_send::encode(
        &content, slot,
    )))
}

/// 送った結果を受け取り、通知で知らせる。通知の文は結果から決め、中身は出さない（AC-14-18）。
#[tauri::command]
fn finish_clipboard_send(
    app: AppHandle,
    gate: tauri::State<'_, clipboard_send::SendGate>,
    outcome: clipboard_send::SendOutcome,
) -> Result<(), String> {
    if !gate.finish() {
        return Err("送る操作がされていません".to_string());
    }
    app.notification()
        .builder()
        .title("kakitome")
        .body(clipboard_send::notification_text(&outcome))
        .show()
        .map_err(|error| error.to_string())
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
        // Windows は、タスクバーのすぐ上に付ける（AC-14-20）
        let docked = cfg!(windows) && dock::move_to_bottom(app, &window, TRAY_ID);
        if !docked
            && window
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
    Send,
    Quit,
    Ignore,
}

fn tray_menu_action(id: &str) -> TrayMenuAction {
    match id {
        MENU_TOGGLE => TrayMenuAction::Toggle,
        MENU_SEND => TrayMenuAction::Send,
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
    let send_item = MenuItem::with_id(app, MENU_SEND, "クリップボードを送る", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, MENU_QUIT, "終了", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&toggle_item, &send_item, &quit_item])?;

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .tooltip("kakitome")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match tray_menu_action(event.id().as_ref()) {
            TrayMenuAction::Toggle => toggle_main_window(app),
            TrayMenuAction::Send => request_clipboard_send(app),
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
                // キーごとの handler は付けず、ここだけで見分ける（2 回動かないように）
                .with_handler(|app, shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        on_shortcut_pressed(app, shortcut);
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
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(navigation_guard_plugin())
        .invoke_handler(tauri::generate_handler![
            app_access_token,
            app_logout,
            app_login,
            app_reauth,
            server_address,
            connect_server,
            forget_server,
            selfhost::publish_server,
            updates::check_app_update,
            updates::install_app_update,
            selfhost::update_server,
            selfhost::server_update_need,
            selfhost::choose_account,
            autostart_enabled,
            set_autostart,
            get_desktop_settings,
            set_desktop_settings,
            take_clipboard_for_send,
            finish_clipboard_send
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
            let file = server::ServerFile::new(app.path().app_data_dir()?.join("server.json"));
            let saved = file.load();
            let connection = Connection {
                file,
                current: Mutex::new(None),
            };
            connection.set(saved)?;
            app.manage(connection);
            app.manage(selfhost::AccountChoice::default());
            app.manage(selfhost::Publishing::default());
            app.manage(updates::PendingUpdate::default());
            if updates::updater_configured(&app.config().plugins) {
                app.handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            // mac では Dock に出さず、メニューバーだけで動かす（AC-14-1）
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            build_tray(app)?;
            // ショートカットキーは、ほかのアプリと取り合えたら失敗する。そのときも、
            // トレイからは開け閉めできるように、起動は止めない（AC-14-3）
            let current = load_settings(app.handle());
            let _ = settings::register_initial(&AppShortcutRegistry(app.handle()), &current);
            app.manage(SettingsState(Mutex::new(current)));
            app.manage(clipboard_send::SendGate::default());
            // 起動直後は窓を隠してある。画面にも知らせておく（AC-14-13）
            emit_visibility(app.handle(), false);
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running kakitome");
}

#[cfg(test)]
mod tests {
    use super::{
        is_app_url, start_login, tray_menu_action, TrayMenuAction, MENU_QUIT, MENU_SEND,
        MENU_TOGGLE,
    };
    use crate::auth::{
        ApiError, AppAuth, ExchangeOutcome, MemoryTokenStore, TokenApi, TokenStore, Tokens,
    };
    use std::io::{Read, Write};
    use std::net::TcpStream;
    use std::thread;

    /** トークンの API の偽物。認可コードを、決まったトークンに換える。 */
    struct FakeTokenApi;

    impl TokenApi for FakeTokenApi {
        fn exchange_code(&self, _code: &str, _verifier: &str) -> Result<ExchangeOutcome, ApiError> {
            Ok(ExchangeOutcome::Tokens(Tokens {
                access_token: "A1".to_string(),
                refresh_token: "R1".to_string(),
                expires_in: 900,
            }))
        }

        fn refresh(&self, _refresh_token: &str) -> Result<ExchangeOutcome, ApiError> {
            Ok(ExchangeOutcome::Tokens(Tokens {
                access_token: "A2".to_string(),
                refresh_token: "R2".to_string(),
                expires_in: 900,
            }))
        }
    }

    #[test]
    fn ac_14_7_ログインの_url_には_port_state_code_challenge_device_が入り戻り先は_127_0_0_1() {
        let store = MemoryTokenStore::default();
        let auth = AppAuth::with_parts(
            Box::new(store.clone()),
            Box::new(FakeTokenApi),
            "https://kakitome.example",
        );

        start_login(&auth, crate::auth::LoginPurpose::Login, |url| {
            let url = url::Url::parse(url).map_err(|error| error.to_string())?;
            assert_eq!(url.path(), "/app-login");
            let query: std::collections::HashMap<_, _> = url.query_pairs().into_owned().collect();
            let port: u16 = query["port"].parse().unwrap();
            assert!((1024..=65535).contains(&port));
            assert_eq!(query["state"].len(), 43);
            assert_eq!(query["code_challenge"].len(), 43);
            assert!(!query["device"].is_empty());
            let state = query["state"].clone();
            thread::spawn(move || {
                let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
                write!(
                    stream,
                    "GET /callback?code=CODE&state={state} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"
                )
                .unwrap();
                let mut response = String::new();
                stream.read_to_string(&mut response).unwrap();
                assert!(response.starts_with("HTTP/1.1 200"), "{response}");
            });
            Ok(())
        })
        .unwrap();

        assert_eq!(store.load_refresh_token().unwrap().as_deref(), Some("R1"));
    }

    #[test]
    fn tray_menu_ids_map_to_actions() {
        assert_eq!(tray_menu_action(MENU_TOGGLE), TrayMenuAction::Toggle);
        assert_eq!(tray_menu_action(MENU_SEND), TrayMenuAction::Send);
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
