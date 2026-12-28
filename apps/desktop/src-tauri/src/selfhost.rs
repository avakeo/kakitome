//! 画面から公開と更新を動かす命令（design.md 15 章）。手順そのものは setup モジュールにある。

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager};

use crate::{open_in_browser, server, setup, Connection};

/// 公開の段階を画面に知らせるイベント（Publish.tsx と合わせる）。
const SETUP_STAGE_EVENT: &str = "kakitome://setup-stage";
/// アカウントを選ばせるイベント（AC-15-3）。
const SETUP_ACCOUNTS_EVENT: &str = "kakitome://setup-accounts";
/// アカウントを選ぶのを待つ上限。
const ACCOUNT_CHOICE_TIMEOUT: Duration = Duration::from_secs(600);

/// 画面が選んだアカウントを、公開の手順に渡す。
#[derive(Default)]
pub(crate) struct AccountChoice(Mutex<Option<std::sync::mpsc::Sender<Option<String>>>>);

/// 公開は 1 つずつ。
#[derive(Default)]
pub(crate) struct Publishing(std::sync::atomic::AtomicBool);

/// アプリに入れた公開の道具の置き場所（T-107。scripts/selfhost.ts の selfhostLayout と合わせる）。
pub(crate) struct SelfhostPaths {
    pub node: PathBuf,
    pub wrangler_js: PathBuf,
    pub worker_config: PathBuf,
}

impl SelfhostPaths {
    fn all_exist(&self) -> bool {
        self.node.exists() && self.wrangler_js.exists() && self.worker_config.exists()
    }
}

pub(crate) fn selfhost_paths(resource_dir: &Path) -> SelfhostPaths {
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
    SelfhostPaths {
        node,
        wrangler_js,
        worker_config,
    }
}

/// このアプリが公開した印（setup.json）の置き場所。
fn marker_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join("setup.json"))
}

fn build_setup(app: &AppHandle) -> Result<setup::Setup, String> {
    let paths = app.path();
    let resource_dir = paths.resource_dir().map_err(|error| error.to_string())?;
    let tools = selfhost_paths(&resource_dir);
    if !tools.all_exist() {
        return Err("このアプリには、公開に使う道具が入っていません".to_string());
    }
    let work_dir = paths
        .app_local_data_dir()
        .map_err(|error| error.to_string())?
        .join("setup-work");
    Ok(setup::Setup {
        wrangler: Box::new(setup::real::NodeWrangler {
            node: tools.node,
            wrangler_js: tools.wrangler_js,
            config_home: work_dir.clone(),
        }),
        cloudflare: Box::new(setup::real::HttpCloudflare::new()),
        health: Box::new(server::HttpHealthCheck::new()),
        worker_config: tools.worker_config,
        work_dir,
        marker: marker_path(app)?,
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
pub(crate) async fn publish_server(
    app: AppHandle,
    connection: tauri::State<'_, Connection>,
    publishing: tauri::State<'_, Publishing>,
) -> Result<String, String> {
    run_setup(app, connection, publishing, SetupMode::Publish).await
}

/// 前にこのアプリが公開した Worker を、アプリと同じ版にする（T-108）。
#[tauri::command]
pub(crate) async fn update_server(
    app: AppHandle,
    connection: tauri::State<'_, Connection>,
    publishing: tauri::State<'_, Publishing>,
) -> Result<String, String> {
    run_setup(app, connection, publishing, SetupMode::Update).await
}

/// つないでいるサーバーの版がアプリと合うか（T-108）。つながらなければ None にする。
#[tauri::command]
pub(crate) async fn server_update_need(
    app: AppHandle,
    connection: tauri::State<'_, Connection>,
) -> Result<setup::UpdateNeed, String> {
    let Some(address) = connection.address()? else {
        return Ok(setup::UpdateNeed::None);
    };
    let marker = marker_path(&app)?;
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
pub(crate) fn choose_account(
    choice: tauri::State<'_, AccountChoice>,
    id: Option<String>,
) -> Result<(), String> {
    if let Some(sender) = choice.0.lock().map_err(|error| error.to_string())?.take() {
        let _ = sender.send(id);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn t_107_公開の道具はアプリの_resources_の_selfhost_に置く() {
        let paths = super::selfhost_paths(std::path::Path::new("/r"));
        assert!(paths.node.starts_with("/r/selfhost/node"));
        assert!(paths
            .wrangler_js
            .ends_with("node_modules/wrangler/bin/wrangler.js"));
        assert_eq!(
            paths.worker_config,
            std::path::Path::new("/r/selfhost/worker/kakitome/wrangler.json")
        );
    }
}
