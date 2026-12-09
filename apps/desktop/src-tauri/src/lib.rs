pub mod auth;

/// デスクトップアプリを起動する。トレイ、ショートカットキー、自動起動は T-96 で足す。
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            // mac では Dock に出さず、メニューバーだけで動かす（AC-14-1）
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running kakitome");
}
