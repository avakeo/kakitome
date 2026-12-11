//! アプリがつなぐサーバー（design.md 15 章）。
//! アドレスはアプリのデータのフォルダーの server.json に置く。入れられるのは workers.dev のアドレスだけ。

use std::fmt;
use std::fs;
use std::path::PathBuf;
use std::time::Duration;

use serde::{Deserialize, Serialize};

/// アプリと Worker で合わせる API の版（src/domain/version.ts と合わせる）。
pub const API_VERSION: u32 = 1;

#[derive(Debug, PartialEq, Eq)]
pub enum ServerError {
    /// `https://<名前>.<サブドメイン>.workers.dev` の形でない（AC-15-10）。
    Address,
    /// `/api/health` が kakitome の応答を返さない（AC-15-10）。
    NotKakitome,
    /// つながらない。
    Network(String),
    /// server.json を読み書きできない。
    File(String),
}

impl fmt::Display for ServerError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Address => write!(
                f,
                "アドレスは https://kakitome.<サブドメイン>.workers.dev の形で入れてください"
            ),
            Self::NotKakitome => write!(f, "このアドレスは kakitome のサーバーではありません"),
            Self::Network(message) => write!(f, "サーバーにつながりませんでした（{message}）"),
            Self::File(message) => write!(f, "設定を保存できませんでした（{message}）"),
        }
    }
}

impl std::error::Error for ServerError {}

/// workers.dev のラベル（英小文字、数字、ハイフン。先頭と末尾はハイフンでない）。
fn is_label(label: &str) -> bool {
    !label.is_empty()
        && label.len() <= 63
        && label
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        && !label.starts_with('-')
        && !label.ends_with('-')
}

/// アドレスを確かめ、`https://<ホスト>` の形にそろえる（AC-15-10）。
pub fn normalize_address(raw: &str) -> Result<String, ServerError> {
    let url = url::Url::parse(raw.trim()).map_err(|_| ServerError::Address)?;
    if url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || !matches!(url.path(), "" | "/")
    {
        return Err(ServerError::Address);
    }
    let host = url
        .host_str()
        .ok_or(ServerError::Address)?
        .to_ascii_lowercase();
    let labels: Vec<&str> = host.split('.').collect();
    match labels.as_slice() {
        [name, subdomain, "workers", "dev"] if is_label(name) && is_label(subdomain) => {
            Ok(format!("https://{host}"))
        }
        _ => Err(ServerError::Address),
    }
}

/// `/api/health` の応答（src/server/index.ts）。
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Health {
    #[serde(default)]
    pub app: String,
    #[serde(default)]
    pub api: u32,
}

/// サーバーの `/api/health` を読む。テストでは偽物に差し替える。
pub trait HealthCheck: Send + Sync {
    fn health(&self, base: &str) -> Result<Health, ServerError>;
}

/// 本物の `/api/health` を、OS の TLS で読む。
pub struct HttpHealthCheck {
    agent: ureq::Agent,
}

impl HttpHealthCheck {
    pub fn new() -> Self {
        let tls = ureq::tls::TlsConfig::builder()
            .provider(ureq::tls::TlsProvider::NativeTls)
            .build();
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .timeout_global(Some(Duration::from_secs(20)))
            .tls_config(tls)
            .build()
            .into();
        Self { agent }
    }
}

impl Default for HttpHealthCheck {
    fn default() -> Self {
        Self::new()
    }
}

impl HealthCheck for HttpHealthCheck {
    fn health(&self, base: &str) -> Result<Health, ServerError> {
        let url = format!("{}/api/health", base.trim_end_matches('/'));
        match self.agent.get(&url).call() {
            Ok(mut response) => response
                .body_mut()
                .read_json::<Health>()
                .map_err(|_| ServerError::NotKakitome),
            Err(ureq::Error::StatusCode(_)) => Err(ServerError::NotKakitome),
            Err(error) => Err(ServerError::Network(error.to_string())),
        }
    }
}

#[derive(Debug, Serialize, Deserialize)]
struct ServerJson {
    address: String,
}

/// server.json。アドレスだけを置く。トークンは OS の鍵の保管場所に置く（design.md 14 章）。
pub struct ServerFile {
    path: PathBuf,
}

impl ServerFile {
    pub fn new(path: PathBuf) -> Self {
        Self { path }
    }

    pub fn path(&self) -> &std::path::Path {
        &self.path
    }

    /// 保存したアドレス。なければ、または形がおかしければ None。
    pub fn load(&self) -> Option<String> {
        let text = fs::read_to_string(&self.path).ok()?;
        let json: ServerJson = serde_json::from_str(&text).ok()?;
        normalize_address(&json.address).ok()
    }

    pub fn save(&self, address: &str) -> Result<(), ServerError> {
        if let Some(dir) = self.path.parent() {
            fs::create_dir_all(dir).map_err(|error| ServerError::File(error.to_string()))?;
        }
        let text = serde_json::to_string(&ServerJson {
            address: address.to_string(),
        })
        .map_err(|error| ServerError::File(error.to_string()))?;
        fs::write(&self.path, text).map_err(|error| ServerError::File(error.to_string()))
    }

    pub fn delete(&self) -> Result<(), ServerError> {
        match fs::remove_file(&self.path) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(ServerError::File(error.to_string())),
        }
    }
}

/// 公開済みのサーバーにつなぐ。形と `/api/health` を確かめてから保存する（AC-15-10）。
pub fn connect(
    raw: &str,
    health: &dyn HealthCheck,
    file: &ServerFile,
) -> Result<String, ServerError> {
    let address = normalize_address(raw)?;
    if health.health(&address)?.app != "kakitome" {
        return Err(ServerError::NotKakitome);
    }
    file.save(&address)?;
    Ok(address)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    struct FakeHealth(Result<Health, ServerError>, Mutex<Vec<String>>);

    impl FakeHealth {
        fn ok(app: &str) -> Self {
            Self(
                Ok(Health {
                    app: app.to_string(),
                    api: API_VERSION,
                }),
                Mutex::new(Vec::new()),
            )
        }
    }

    impl HealthCheck for FakeHealth {
        fn health(&self, base: &str) -> Result<Health, ServerError> {
            self.1.lock().unwrap().push(base.to_string());
            match &self.0 {
                Ok(health) => Ok(health.clone()),
                Err(ServerError::Network(message)) => Err(ServerError::Network(message.clone())),
                Err(_) => Err(ServerError::NotKakitome),
            }
        }
    }

    fn temp_file(name: &str) -> ServerFile {
        let dir = std::env::temp_dir().join(format!(
            "kakitome-server-test-{name}-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        ServerFile::new(dir.join("server.json"))
    }

    #[test]
    fn ac_15_10_workers_dev_のアドレスだけを受け付けてそろえる() {
        assert_eq!(
            normalize_address("https://kakitome.me.workers.dev").unwrap(),
            "https://kakitome.me.workers.dev"
        );
        assert_eq!(
            normalize_address(" https://Kakitome.Me-2.workers.dev/ ").unwrap(),
            "https://kakitome.me-2.workers.dev"
        );
    }

    #[test]
    fn ac_15_10_ほかの形のアドレスは断る() {
        for raw in [
            "http://kakitome.me.workers.dev",
            "https://kakitome.example.com",
            "https://me.workers.dev",
            "https://a.b.me.workers.dev",
            "https://kakitome.me.workers.dev.evil.example",
            "https://kakitome.me.workers.dev:8443",
            "https://kakitome.me.workers.dev/path",
            "https://kakitome.me.workers.dev/?q=1",
            "https://user@kakitome.me.workers.dev",
            "https://-bad.me.workers.dev",
            "kakitome.me.workers.dev",
            "",
        ] {
            assert_eq!(normalize_address(raw), Err(ServerError::Address), "{raw}");
        }
    }

    #[test]
    fn ac_15_10_kakitome_の応答を返すときだけ保存する() {
        let file = temp_file("ok");
        let health = FakeHealth::ok("kakitome");
        assert_eq!(
            connect("https://kakitome.me.workers.dev/", &health, &file).unwrap(),
            "https://kakitome.me.workers.dev"
        );
        assert_eq!(
            health.1.lock().unwrap().as_slice(),
            ["https://kakitome.me.workers.dev"]
        );
        assert_eq!(
            file.load().as_deref(),
            Some("https://kakitome.me.workers.dev")
        );
    }

    #[test]
    fn ac_15_10_kakitome_でなければ保存しない() {
        let file = temp_file("other");
        assert_eq!(
            connect(
                "https://other.me.workers.dev",
                &FakeHealth::ok("something"),
                &file
            ),
            Err(ServerError::NotKakitome)
        );
        assert_eq!(file.load(), None);

        let unreachable = FakeHealth(
            Err(ServerError::Network("timeout".to_string())),
            Mutex::new(Vec::new()),
        );
        assert!(matches!(
            connect("https://kakitome.me.workers.dev", &unreachable, &file),
            Err(ServerError::Network(_))
        ));
        assert_eq!(file.load(), None);
    }

    #[test]
    fn ac_15_10_形のおかしいアドレスは_health_を呼ばずに断る() {
        let file = temp_file("bad");
        let health = FakeHealth::ok("kakitome");
        assert_eq!(
            connect("https://evil.example", &health, &file),
            Err(ServerError::Address)
        );
        assert!(health.1.lock().unwrap().is_empty());
    }

    #[test]
    fn ac_15_12_消すと読めなくなり_もう一度消しても失敗しない() {
        let file = temp_file("delete");
        file.save("https://kakitome.me.workers.dev").unwrap();
        file.delete().unwrap();
        assert_eq!(file.load(), None);
        file.delete().unwrap();
    }
}
