use tauri::Manager;

pub mod auth;

/// アプリがつなぐサーバー（design.md 14 章）。
pub const API_BASE: &str = "https://kakitome.avakeo.workers.dev";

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

/// デスクトップアプリを起動する。トレイ、ショートカットキー、自動起動は T-96 で足す。
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![app_access_token])
        .setup(|app| {
            app.manage(auth::AppAuth::new(API_BASE)?);
            // mac では Dock に出さず、メニューバーだけで動かす（AC-14-1）
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running kakitome");
}
