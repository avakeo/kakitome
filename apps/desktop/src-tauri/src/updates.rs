//! アプリの更新（tauri-plugin-updater。AC-14-14、design.md 14 章）。

use std::sync::Mutex;

use tauri::AppHandle;

/// 更新の署名の公開鍵が設定にあるか（AC-14-14）。ないとき（開発のビルド）は、更新を確かめない。
pub(crate) fn updater_configured(plugins: &tauri::utils::config::PluginConfig) -> bool {
    plugins
        .0
        .get("updater")
        .and_then(|updater| updater.get("pubkey"))
        .and_then(|pubkey| pubkey.as_str())
        .is_some_and(|pubkey| !pubkey.is_empty())
}

/// 見つけた新しい版。押されたら、これを入れる。
#[derive(Default)]
pub(crate) struct PendingUpdate(Mutex<Option<tauri_plugin_updater::Update>>);

/// 新しい版があれば、その版を返す（AC-14-14）。
#[tauri::command]
pub(crate) async fn check_app_update(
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
pub(crate) async fn install_app_update(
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

#[cfg(test)]
mod tests {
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
}
