use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, WindowEvent};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_positioner::{Position, WindowExt as PositionerWindowExt};

pub mod auth;
pub mod server;
pub mod setup;

/// アプリがつなぐサーバーと、そのログイン。サーバーは server.json から読む（design.md 15 章）。
struct Connection {
    file: server::ServerFile,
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

    fn set(&self, address: Option<String>) -> Result<(), String> {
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
/// 窓を開け閉めするショートカットキー（mac は Cmd、Windows は Ctrl。AC-14-3）。
const TOGGLE_SHORTCUT: &str = "CommandOrControl+Shift+K";
/// トレイメニューの「開く／閉じる」の項目 ID。
const MENU_TOGGLE: &str = "toggle";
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
fn open_in_browser(app: &AppHandle, url: &str) -> Result<(), String> {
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
    Ok(connection
        .current
        .lock()
        .map_err(|error| error.to_string())?
        .as_ref()
        .map(|(address, _)| address.clone()))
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

/// 更新の署名の公開鍵が設定にあるか（AC-14-14）。ないとき（開発のビルド）は、更新を確かめない。
fn updater_configured(plugins: &tauri::utils::config::PluginConfig) -> bool {
    plugins
        .0
        .get("updater")
        .and_then(|updater| updater.get("pubkey"))
        .and_then(|pubkey| pubkey.as_str())
        .is_some_and(|pubkey| !pubkey.is_empty())
}

/// 見つけた新しい版。押されたら、これを入れる。
#[derive(Default)]
struct PendingUpdate(Mutex<Option<tauri_plugin_updater::Update>>);

/// 新しい版があれば、その版を返す（AC-14-14）。
#[tauri::command]
async fn check_app_update(
    app: AppHandle,
    pending: tauri::State<'_, PendingUpdate>,
) -> Result<Option<String>, String> {
    use tauri_plugin_updater::UpdaterExt;

    if !updater_configured(&app.config().plugins) {
        return Ok(None);
    }
    let update = app
        .updater()
        .map_err(|error| error.to_string())?
        .check()
        .await
        .map_err(|error| error.to_string())?;
    let version = update.as_ref().map(|update| update.version.clone());
    *pending.0.lock().map_err(|error| error.to_string())? = update;
    Ok(version)
}

/// 見つけた新しい版を、署名を確かめてから入れ、開き直す（AC-14-14）。
#[tauri::command]
async fn install_app_update(
    app: AppHandle,
    pending: tauri::State<'_, PendingUpdate>,
) -> Result<(), String> {
    let update = pending
        .0
        .lock()
        .map_err(|error| error.to_string())?
        .take()
        .ok_or_else(|| "新しい版が見つかっていません".to_string())?;
    // 署名が公開鍵と合わなければ、ここで失敗して何も入れない
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|error| error.to_string())?;
    app.restart()
}

/// 公開の段階を画面に知らせるイベント（Publish.tsx と合わせる）。
const SETUP_STAGE_EVENT: &str = "kakitome://setup-stage";
/// アカウントを選ばせるイベント（AC-15-3）。
const SETUP_ACCOUNTS_EVENT: &str = "kakitome://setup-accounts";
/// アカウントを選ぶのを待つ上限。
const ACCOUNT_CHOICE_TIMEOUT: Duration = Duration::from_secs(600);

/// 画面が選んだアカウントを、公開の手順に渡す。
#[derive(Default)]
struct AccountChoice(Mutex<Option<std::sync::mpsc::Sender<Option<String>>>>);

/// 公開は 1 つずつ。
#[derive(Default)]
struct Publishing(std::sync::atomic::AtomicBool);

/// アプリに入れた公開の道具の置き場所（T-107 で入れる。design.md 15 章）。
pub fn selfhost_paths(resource_dir: &std::path::Path) -> (PathBuf, PathBuf, PathBuf) {
    let base = resource_dir.join("selfhost");
    let node = if cfg!(windows) {
        base.join("node").join("node.exe")
    } else {
        base.join("node").join("bin").join("node")
    };
    let wrangler_js = base
        .join("wrangler")
        .join("node_modules")
        .join("wrangler")
        .join("bin")
        .join("wrangler.js");
    let worker_config = base.join("worker").join("kakitome").join("wrangler.json");
    (node, wrangler_js, worker_config)
}

fn build_setup(app: &AppHandle) -> Result<setup::Setup, String> {
    let paths = app.path();
    let resource_dir = paths.resource_dir().map_err(|error| error.to_string())?;
    let (node, wrangler_js, worker_config) = selfhost_paths(&resource_dir);
    if !node.exists() || !wrangler_js.exists() || !worker_config.exists() {
        return Err("このアプリには、公開に使う道具が入っていません".to_string());
    }
    let work_dir = paths
        .app_local_data_dir()
        .map_err(|error| error.to_string())?
        .join("setup-work");
    let marker = paths
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join("setup.json");
    Ok(setup::Setup {
        wrangler: Box::new(setup::real::NodeWrangler {
            node,
            wrangler_js,
            config_home: work_dir.clone(),
        }),
        cloudflare: Box::new(setup::real::HttpCloudflare::new()),
        health: Box::new(server::HttpHealthCheck::new()),
        worker_config,
        work_dir,
        marker,
        // 新しいサブドメインは、つながるまで少しかかることがある
        health_attempts: 20,
        health_wait: Duration::from_secs(3),
    })
}

/// 公開か更新か。
#[derive(Clone, Copy)]
enum SetupMode {
    Publish,
    Update,
}

/// 公開の手順を動かし、終わったら、そのサーバーにつなぐ。
async fn run_setup(
    app: AppHandle,
    connection: tauri::State<'_, Connection>,
    publishing: tauri::State<'_, Publishing>,
    mode: SetupMode,
) -> Result<String, String> {
    use std::sync::atomic::Ordering;

    if publishing.0.swap(true, Ordering::SeqCst) {
        return Err("公開はすでに進んでいます".to_string());
    }
    let handle = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let setup = build_setup(&handle)?;
        let progress = |stage: setup::Stage| {
            let _ = handle.emit(SETUP_STAGE_EVENT, stage);
        };
        let choose = |accounts: &[setup::Account]| {
            let (sender, receiver) = std::sync::mpsc::channel();
            if let Ok(mut slot) = handle.state::<AccountChoice>().0.lock() {
                *slot = Some(sender);
            }
            let _ = handle.emit(SETUP_ACCOUNTS_EVENT, accounts);
            receiver.recv_timeout(ACCOUNT_CHOICE_TIMEOUT).ok().flatten()
        };
        let open = |url: &str| open_in_browser(&handle, url);
        let hooks = setup::Hooks {
            progress: &progress,
            choose_account: &choose,
            open_browser: &open,
        };
        match mode {
            SetupMode::Publish => setup.publish(&hooks),
            SetupMode::Update => setup.update(&hooks),
        }
        .map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())
    .and_then(|result| result);
    publishing.0.store(false, Ordering::SeqCst);
    let address = result?;
    connection
        .file
        .save(&address)
        .map_err(|error| error.to_string())?;
    connection.set(Some(address.clone()))?;
    Ok(address)
}

/// Cloudflare に公開する（AC-15-2〜AC-15-9）。終わったら、そのサーバーにつなぐ。
#[tauri::command]
async fn publish_server(
    app: AppHandle,
    connection: tauri::State<'_, Connection>,
    publishing: tauri::State<'_, Publishing>,
) -> Result<String, String> {
    run_setup(app, connection, publishing, SetupMode::Publish).await
}

/// 前にこのアプリが公開した Worker を、アプリと同じ版にする（T-108）。
#[tauri::command]
async fn update_server(
    app: AppHandle,
    connection: tauri::State<'_, Connection>,
    publishing: tauri::State<'_, Publishing>,
) -> Result<String, String> {
    run_setup(app, connection, publishing, SetupMode::Update).await
}

/// つないでいるサーバーの版がアプリと合うか（T-108）。つながらなければ None にする。
#[tauri::command]
async fn server_update_need(
    app: AppHandle,
    connection: tauri::State<'_, Connection>,
) -> Result<setup::UpdateNeed, String> {
    let Some(address) = connection
        .current
        .lock()
        .map_err(|error| error.to_string())?
        .as_ref()
        .map(|(address, _)| address.clone())
    else {
        return Ok(setup::UpdateNeed::None);
    };
    let marker = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join("setup.json");
    tauri::async_runtime::spawn_blocking(move || {
        use server::HealthCheck;
        match server::HttpHealthCheck::new().health(&address) {
            Ok(health) => setup::update_need(health.api, &marker, &address),
            // つながらないときは、ふだんの画面がオフラインを出す
            Err(_) => setup::UpdateNeed::None,
        }
    })
    .await
    .map_err(|error| error.to_string())
}

/// 画面で選んだアカウント。やめたら None（AC-15-3）。
#[tauri::command]
fn choose_account(
    choice: tauri::State<'_, AccountChoice>,
    id: Option<String>,
) -> Result<(), String> {
    if let Some(sender) = choice.0.lock().map_err(|error| error.to_string())?.take() {
        let _ = sender.send(id);
    }
    Ok(())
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
            app_login,
            app_reauth,
            server_address,
            connect_server,
            forget_server,
            publish_server,
            check_app_update,
            install_app_update,
            update_server,
            server_update_need,
            choose_account,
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
            let file = server::ServerFile::new(app.path().app_data_dir()?.join("server.json"));
            let saved = file.load();
            let connection = Connection {
                file,
                current: Mutex::new(None),
            };
            connection.set(saved)?;
            app.manage(connection);
            app.manage(AccountChoice::default());
            app.manage(Publishing::default());
            app.manage(PendingUpdate::default());
            if updater_configured(&app.config().plugins) {
                app.handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())?;
            }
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
    use super::{
        is_app_url, start_login, tray_menu_action, TrayMenuAction, MENU_QUIT, MENU_TOGGLE,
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
    fn t_107_公開の道具はアプリの_resources_の_selfhost_に置く() {
        let (node, wrangler, worker) = super::selfhost_paths(std::path::Path::new("/r"));
        assert!(node.starts_with("/r/selfhost/node"));
        assert!(wrangler.ends_with("node_modules/wrangler/bin/wrangler.js"));
        assert_eq!(
            worker,
            std::path::Path::new("/r/selfhost/worker/kakitome/wrangler.json")
        );
    }

    #[test]
    fn ac_14_14_更新の公開鍵があるときだけ_更新を確かめる() {
        use std::collections::HashMap;
        use tauri::utils::config::PluginConfig;
        let config = |updater: serde_json::Value| {
            PluginConfig(HashMap::from([("updater".to_string(), updater)]))
        };
        assert!(super::updater_configured(&config(
            serde_json::json!({ "pubkey": "KEY", "endpoints": ["https://e"] })
        )));
        assert!(!super::updater_configured(&config(
            serde_json::json!({ "endpoints": ["https://e"] })
        )));
        assert!(!super::updater_configured(&config(
            serde_json::json!({ "pubkey": "" })
        )));
        assert!(!super::updater_configured(&PluginConfig(HashMap::new())));
    }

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
