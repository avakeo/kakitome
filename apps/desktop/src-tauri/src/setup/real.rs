//! 本物の wrangler と Cloudflare の API（design.md 15 章）。

use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::Duration;

use serde::Deserialize;

use super::{Cloudflare, Output, SetupError, Wrangler};

/// wrangler が読む、Cloudflare のログインを決める環境変数。ふだんの設定は使わない（design.md 15 章）。
const CLEARED_ENV: &[&str] = &[
    "CLOUDFLARE_API_TOKEN",
    "CLOUDFLARE_API_KEY",
    "CLOUDFLARE_EMAIL",
    "CLOUDFLARE_ACCOUNT_ID",
    "CF_API_TOKEN",
    "CF_API_KEY",
    "CF_EMAIL",
    "CF_ACCOUNT_ID",
    "WRANGLER_HOME",
];

/// アプリに入れた Node で、アプリに入れた wrangler を動かす。
pub struct NodeWrangler {
    pub node: PathBuf,
    pub wrangler_js: PathBuf,
    /// wrangler の設定（ログインの情報を含む）を置く、アプリ専用の一時フォルダー。
    pub config_home: PathBuf,
}

impl NodeWrangler {
    pub fn command(&self, args: &[String], account: Option<&str>) -> Command {
        let mut command = Command::new(&self.node);
        command.arg(&self.wrangler_js).args(args);
        for name in CLEARED_ENV {
            command.env_remove(name);
        }
        command
            .env("XDG_CONFIG_HOME", &self.config_home)
            .env("WRANGLER_SEND_METRICS", "false")
            .env("NO_COLOR", "1")
            .current_dir(&self.config_home)
            .stdin(Stdio::null());
        if let Some(account) = account {
            command.env("CLOUDFLARE_ACCOUNT_ID", account);
        }
        command
    }
}

impl Wrangler for NodeWrangler {
    fn run(&self, args: &[String], account: Option<&str>) -> Output {
        let _ = std::fs::create_dir_all(&self.config_home);
        match self.command(args, account).output() {
            Ok(output) => Output {
                ok: output.status.success(),
                stdout: String::from_utf8_lossy(&output.stdout).into_owned(),
                stderr: String::from_utf8_lossy(&output.stderr).into_owned(),
            },
            Err(error) => Output {
                ok: false,
                stdout: String::new(),
                stderr: format!("wrangler を動かせませんでした: {error}"),
            },
        }
    }
}

/// Cloudflare の API。wrangler のログインのトークンで呼ぶ。
pub struct HttpCloudflare {
    agent: ureq::Agent,
    base: String,
}

impl HttpCloudflare {
    pub fn new() -> Self {
        Self::with_base("https://api.cloudflare.com/client/v4")
    }

    pub fn with_base(base: &str) -> Self {
        let tls = ureq::tls::TlsConfig::builder()
            .provider(ureq::tls::TlsProvider::NativeTls)
            .build();
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .timeout_global(Some(Duration::from_secs(20)))
            .http_status_as_error(false)
            .tls_config(tls)
            .build()
            .into();
        Self {
            agent,
            base: base.trim_end_matches('/').to_string(),
        }
    }

    fn get(&self, token: &str, path: &str) -> Result<(u16, String), SetupError> {
        let mut response = self
            .agent
            .get(&format!("{}{path}", self.base))
            .header("Authorization", &format!("Bearer {token}"))
            .call()
            .map_err(|error| SetupError::Network(error.to_string()))?;
        let status = response.status().as_u16();
        let body = response.body_mut().read_to_string().unwrap_or_default();
        Ok((status, body))
    }
}

impl Default for HttpCloudflare {
    fn default() -> Self {
        Self::new()
    }
}

#[derive(Deserialize)]
struct Envelope<T> {
    #[serde(default)]
    success: bool,
    result: Option<T>,
}

#[derive(Deserialize)]
struct Subdomain {
    subdomain: Option<String>,
}

fn segment(value: &str) -> Result<&str, SetupError> {
    if !value.is_empty() && value.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        Ok(value)
    } else {
        Err(SetupError::Command(
            "アカウントの ID の形が違います".to_string(),
        ))
    }
}

impl Cloudflare for HttpCloudflare {
    fn subdomain(&self, token: &str, account: &str) -> Result<Option<String>, SetupError> {
        let (status, body) = self.get(
            token,
            &format!("/accounts/{}/workers/subdomain", segment(account)?),
        )?;
        if status == 404 {
            return Ok(None);
        }
        if status != 200 {
            return Err(SetupError::Network(format!(
                "サブドメインを取れませんでした（{status}）"
            )));
        }
        let envelope: Envelope<Subdomain> =
            serde_json::from_str(&body).map_err(|error| SetupError::Network(error.to_string()))?;
        Ok(envelope
            .result
            .filter(|_| envelope.success)
            .and_then(|result| result.subdomain)
            .filter(|subdomain| !subdomain.is_empty()))
    }

    fn worker_exists(&self, token: &str, account: &str, name: &str) -> Result<bool, SetupError> {
        let (status, _) = self.get(
            token,
            &format!(
                "/accounts/{}/workers/scripts/{}/settings",
                segment(account)?,
                segment(name)?
            ),
        )?;
        match status {
            200 => Ok(true),
            404 => Ok(false),
            other => Err(SetupError::Network(format!(
                "Worker があるかを確かめられませんでした（{other}）"
            ))),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::ffi::OsStr;
    use std::thread;

    fn env_of(command: &Command, name: &str) -> Option<Option<String>> {
        command
            .get_envs()
            .find(|(key, _)| *key == OsStr::new(name))
            .map(|(_, value)| value.map(|v| v.to_string_lossy().into_owned()))
    }

    #[test]
    fn ac_15_9_wrangler_はアプリ専用のフォルダーで動かし_ふだんのログインを使わない() {
        let wrangler = NodeWrangler {
            node: PathBuf::from("/app/node"),
            wrangler_js: PathBuf::from("/app/wrangler/bin/wrangler.js"),
            config_home: PathBuf::from("/tmp/kakitome-work"),
        };
        let command = wrangler.command(&["whoami".to_string()], Some("acc1"));
        assert_eq!(command.get_program(), "/app/node");
        let args: Vec<_> = command.get_args().collect();
        assert_eq!(args, ["/app/wrangler/bin/wrangler.js", "whoami"]);
        assert_eq!(
            env_of(&command, "XDG_CONFIG_HOME"),
            Some(Some("/tmp/kakitome-work".to_string()))
        );
        assert_eq!(
            env_of(&command, "CLOUDFLARE_ACCOUNT_ID"),
            Some(Some("acc1".to_string()))
        );
        // ふだんの API トークンは渡さない（消す）
        assert_eq!(env_of(&command, "CLOUDFLARE_API_TOKEN"), Some(None));
        assert_eq!(env_of(&command, "CF_API_TOKEN"), Some(None));

        let without = wrangler.command(&["login".to_string()], None);
        assert_eq!(env_of(&without, "CLOUDFLARE_ACCOUNT_ID"), Some(None));
    }

    /// 1 回だけ応答する HTTP サーバー。受け取ったリクエストの先頭行と Authorization を返す。
    fn serve_once(status: u16, body: &'static str) -> (String, thread::JoinHandle<String>) {
        let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let base = format!("http://{}", server.server_addr().to_ip().unwrap());
        let handle = thread::spawn(move || {
            let mut request = server.recv().unwrap();
            let auth = request
                .headers()
                .iter()
                .find(|h| h.field.equiv("Authorization"))
                .map(|h| h.value.to_string())
                .unwrap_or_default();
            let mut ignored = String::new();
            let _ = request.as_reader().read_to_string(&mut ignored);
            let line = format!("{} {} {auth}", request.method(), request.url());
            request
                .respond(tiny_http::Response::from_string(body).with_status_code(status))
                .unwrap();
            line
        });
        (base, handle)
    }

    #[test]
    fn ac_15_4_サブドメインを_api_で取る() {
        let (base, handle) = serve_once(200, r#"{"success":true,"result":{"subdomain":"me"}}"#);
        let api = HttpCloudflare::with_base(&base);
        assert_eq!(api.subdomain("T", "acc1").unwrap().as_deref(), Some("me"));
        assert_eq!(
            handle.join().unwrap(),
            "GET /accounts/acc1/workers/subdomain Bearer T"
        );
    }

    #[test]
    fn ac_15_8_サブドメインがなければ_none() {
        let (base, handle) = serve_once(404, r#"{"success":false,"errors":[{"code":10007}]}"#);
        assert_eq!(
            HttpCloudflare::with_base(&base).subdomain("T", "acc1"),
            Ok(None)
        );
        handle.join().unwrap();
    }

    #[test]
    fn ac_15_7_同じ名前の_worker_があるかを確かめる() {
        let (base, handle) = serve_once(200, r#"{"success":true,"result":{}}"#);
        assert_eq!(
            HttpCloudflare::with_base(&base).worker_exists("T", "acc1", "kakitome"),
            Ok(true)
        );
        assert_eq!(
            handle.join().unwrap(),
            "GET /accounts/acc1/workers/scripts/kakitome/settings Bearer T"
        );
        let (base, handle) = serve_once(404, r#"{"success":false}"#);
        assert_eq!(
            HttpCloudflare::with_base(&base).worker_exists("T", "acc1", "kakitome"),
            Ok(false)
        );
        handle.join().unwrap();
    }

    #[test]
    fn アカウントの_id_に記号が入っていたら呼ばない() {
        let api = HttpCloudflare::with_base("http://127.0.0.1:9");
        assert!(matches!(
            api.subdomain("T", "../x"),
            Err(SetupError::Command(_))
        ));
    }
}
