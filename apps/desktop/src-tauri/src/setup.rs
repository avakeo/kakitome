//! アプリからの公開（design.md 15 章、AC-15-2〜AC-15-9）。
//! アプリに入れた wrangler を順に動かし、その人の Cloudflare のアカウントに kakitome を公開する。

use std::fmt;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::server::HealthCheck;

pub mod real;

/// 公開する Worker の名前。アドレスは `kakitome.<サブドメイン>.workers.dev` になる（AC-15-4）。
pub const WORKER_NAME: &str = "kakitome";
/// 画像を置く R2 のバケット（wrangler.jsonc と合わせる）。
pub const BUCKET_NAME: &str = "kakitome-images";
/// wrangler login で求める権限。公開に要るものだけにする（design.md 15 章）。
pub const LOGIN_SCOPES: &[&str] = &[
    "account:read",
    "user:read",
    "workers:write",
    "workers_scripts:write",
    "offline_access",
];

/// いまどの段階か。画面に出す（AC-15-2）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Stage {
    Login,
    Account,
    Subdomain,
    Bucket,
    Deploy,
    Register,
    Cleanup,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Account {
    pub id: String,
    pub name: String,
}

#[derive(Debug, PartialEq, Eq)]
pub enum SetupError {
    Login(String),
    NoAccount,
    Cancelled,
    NoSubdomain,
    WorkerExists,
    R2NotEnabled,
    Command(String),
    Network(String),
    NotReady,
    File(String),
}

impl fmt::Display for SetupError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Login(message) => write!(f, "Cloudflare にログインできませんでした（{message}）"),
            Self::NoAccount => write!(f, "公開できる Cloudflare のアカウントがありません"),
            Self::Cancelled => write!(f, "公開をやめました"),
            Self::NoSubdomain => write!(
                f,
                "workers.dev のサブドメインがありません。Cloudflare のダッシュボードで「Workers & Pages」を開き、右側の「Subdomain」で作ってから「続ける」を押してください"
            ),
            Self::WorkerExists => write!(
                f,
                "このアカウントには、すでに kakitome という名前の Worker があります。上書きしないように止めました。公開済みのサーバーなら「公開済みのサーバーにつなぐ」を使ってください"
            ),
            Self::R2NotEnabled => write!(
                f,
                "R2 が有効になっていません。Cloudflare のダッシュボードで「R2 Object Storage」を開いて有効にしてから「続ける」を押してください。無料の範囲で使う場合も、支払い方法の登録を求められます"
            ),
            Self::Command(message) => write!(f, "公開に失敗しました（{message}）"),
            Self::Network(message) => write!(f, "Cloudflare につながりませんでした（{message}）"),
            Self::NotReady => write!(
                f,
                "公開したサーバーが応答しません。少し待ってから「続ける」を押してください"
            ),
            Self::File(message) => write!(f, "一時ファイルを扱えませんでした（{message}）"),
        }
    }
}

impl std::error::Error for SetupError {}

/// wrangler を 1 回動かした結果。
#[derive(Debug, Clone, Default)]
pub struct Output {
    pub ok: bool,
    pub stdout: String,
    pub stderr: String,
}

/// アプリに入れた wrangler。テストでは偽物に差し替える。
/// `account` があれば、そのアカウントで動かす（CLOUDFLARE_ACCOUNT_ID）。
pub trait Wrangler: Send + Sync {
    fn run(&self, args: &[String], account: Option<&str>) -> Output;
}

/// wrangler にないことを、Cloudflare の API で確かめる。テストでは偽物に差し替える。
pub trait Cloudflare: Send + Sync {
    /// アカウントの workers.dev のサブドメイン。なければ None。
    fn subdomain(&self, token: &str, account: &str) -> Result<Option<String>, SetupError>;
    /// 同じ名前の Worker があるか（AC-15-7）。
    fn worker_exists(&self, token: &str, account: &str, name: &str) -> Result<bool, SetupError>;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Mode {
    Publish,
    Update,
}

/// 前にこのアプリが公開した印。同じ名前の Worker でも、自分が公開したものなら続ける（design.md 15 章）。
#[derive(Debug, Serialize, Deserialize)]
struct Marker {
    account_id: String,
    address: String,
}

/// サーバーとアプリの API の版を比べた結果（T-108、design.md 15 章「Worker の更新」）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum UpdateNeed {
    /// 版が同じ
    None,
    /// サーバーが古い。前にこのアプリが公開したので、アプリから更新できる
    Update,
    /// サーバーが古い。手で公開したので、`pnpm run deploy` で更新してもらう
    Manual,
    /// サーバーのほうが新しい。アプリを更新してもらう
    App,
}

/// `/api/health` が返した版と、このアプリが公開した印から、更新が要るかを決める。
pub fn update_need(server_api: u32, marker: &Path, address: &str) -> UpdateNeed {
    use std::cmp::Ordering;
    match server_api.cmp(&crate::server::API_VERSION) {
        Ordering::Equal => UpdateNeed::None,
        Ordering::Greater => UpdateNeed::App,
        Ordering::Less => {
            let ours = fs::read_to_string(marker)
                .ok()
                .and_then(|text| serde_json::from_str::<Marker>(&text).ok())
                .is_some_and(|marker| marker.address == address);
            if ours {
                UpdateNeed::Update
            } else {
                UpdateNeed::Manual
            }
        }
    }
}

pub struct Setup {
    pub wrangler: Box<dyn Wrangler>,
    pub cloudflare: Box<dyn Cloudflare>,
    pub health: Box<dyn HealthCheck>,
    /// アプリに入れた Worker のビルドの wrangler.json（pnpm run build:selfhost で作る）。
    pub worker_config: PathBuf,
    /// wrangler の設定と秘密の値のファイルを置く、アプリ専用の一時フォルダー。終わったら消す。
    pub work_dir: PathBuf,
    /// 前に公開した印（アプリのデータのフォルダーの setup.json）。
    pub marker: PathBuf,
    /// 公開のあと、サーバーが応答するまで待つ回数と間隔。
    pub health_attempts: u32,
    pub health_wait: Duration,
}

/// 画面とのやりとり。
pub struct Hooks<'a> {
    pub progress: &'a dyn Fn(Stage),
    /// アカウントが 2 つ以上のときに選ばせる。やめたら None（AC-15-3）。
    pub choose_account: &'a dyn Fn(&[Account]) -> Option<String>,
    pub open_browser: &'a dyn Fn(&str) -> Result<(), String>,
}

#[derive(Deserialize)]
struct WhoAmI {
    #[serde(default)]
    accounts: Vec<Account>,
}

#[derive(Deserialize)]
struct AuthToken {
    token: String,
}

fn args(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| s.to_string()).collect()
}

/// 設定トークン。32 バイトの乱数を Base64url で（AC-15-5）。
fn new_setup_token() -> String {
    crate::auth::random_urlsafe(32)
}

/// 持ち主だけが読めるファイルとして書く。
fn write_private(path: &Path, text: &str) -> Result<(), SetupError> {
    let file_error = |error: std::io::Error| SetupError::File(error.to_string());
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path).map_err(file_error)?;
    std::io::Write::write_all(&mut file, text.as_bytes()).map_err(file_error)
}

fn is_r2_not_enabled(output: &Output) -> bool {
    let text = format!("{}\n{}", output.stdout, output.stderr);
    text.contains("10042") || text.to_ascii_lowercase().contains("enable r2")
}

/// wrangler の出力のうち、画面に出す短い理由。
fn reason(output: &Output) -> String {
    let text = if output.stderr.trim().is_empty() {
        &output.stdout
    } else {
        &output.stderr
    };
    text.lines()
        .map(str::trim)
        .rfind(|line| !line.is_empty())
        .unwrap_or("wrangler が失敗しました")
        .chars()
        .take(300)
        .collect()
}

impl Setup {
    /// 公開する。成功したら公開したアドレスを返す。成功しても失敗しても後片付けをする（AC-15-9）。
    pub fn publish(&self, hooks: &Hooks<'_>) -> Result<String, SetupError> {
        self.run(hooks, Mode::Publish)
    }

    /// 前にこのアプリが公開した Worker を、アプリと同じ版にする（T-108）。
    /// 設定トークンは入れ直さない。前の秘密の値が残る。
    pub fn update(&self, hooks: &Hooks<'_>) -> Result<String, SetupError> {
        self.run(hooks, Mode::Update)
    }

    fn run(&self, hooks: &Hooks<'_>, mode: Mode) -> Result<String, SetupError> {
        let _ = fs::remove_dir_all(&self.work_dir);
        let result = fs::create_dir_all(&self.work_dir)
            .map_err(|error| SetupError::File(error.to_string()))
            .and_then(|()| self.steps(hooks, mode));
        (hooks.progress)(Stage::Cleanup);
        let _ = self.wrangler.run(&args(&["logout"]), None);
        let _ = fs::remove_dir_all(&self.work_dir);
        result
    }

    fn steps(&self, hooks: &Hooks<'_>, mode: Mode) -> Result<String, SetupError> {
        // 1. ログイン（ブラウザが開く）
        (hooks.progress)(Stage::Login);
        let mut login = args(&["login", "--scopes"]);
        login.extend(LOGIN_SCOPES.iter().map(|s| s.to_string()));
        let output = self.wrangler.run(&login, None);
        if !output.ok {
            return Err(SetupError::Login(reason(&output)));
        }

        // 2. アカウント（AC-15-3）
        (hooks.progress)(Stage::Account);
        let output = self.wrangler.run(&args(&["whoami", "--json"]), None);
        if !output.ok {
            return Err(SetupError::Login(reason(&output)));
        }
        let whoami: WhoAmI = serde_json::from_str(output.stdout.trim())
            .map_err(|error| SetupError::Login(error.to_string()))?;
        let account = match whoami.accounts.as_slice() {
            [] => return Err(SetupError::NoAccount),
            [only] => only.id.clone(),
            many => {
                let chosen = (hooks.choose_account)(many).ok_or(SetupError::Cancelled)?;
                if !many.iter().any(|a| a.id == chosen) {
                    return Err(SetupError::Cancelled);
                }
                chosen
            }
        };
        let account = account.as_str();

        // 3. サブドメイン（AC-15-4、AC-15-8）
        (hooks.progress)(Stage::Subdomain);
        let output = self
            .wrangler
            .run(&args(&["auth", "token", "--json"]), Some(account));
        if !output.ok {
            return Err(SetupError::Login(reason(&output)));
        }
        let token: AuthToken = serde_json::from_str(output.stdout.trim())
            .map_err(|error| SetupError::Login(error.to_string()))?;
        let subdomain = self
            .cloudflare
            .subdomain(&token.token, account)?
            .ok_or(SetupError::NoSubdomain)?;
        let host = format!("{WORKER_NAME}.{subdomain}.workers.dev");
        let address = format!("https://{host}");

        // 4. 同じ名前の Worker（AC-15-7）
        if self
            .cloudflare
            .worker_exists(&token.token, account, WORKER_NAME)?
            && !self.published_before(account, &address)
        {
            return Err(SetupError::WorkerExists);
        }
        drop(token);

        // 5. バケット（AC-15-8）
        (hooks.progress)(Stage::Bucket);
        let info = self
            .wrangler
            .run(&args(&["r2", "bucket", "info", BUCKET_NAME]), Some(account));
        if !info.ok {
            if is_r2_not_enabled(&info) {
                return Err(SetupError::R2NotEnabled);
            }
            let created = self.wrangler.run(
                &args(&["r2", "bucket", "create", BUCKET_NAME]),
                Some(account),
            );
            if !created.ok {
                return Err(if is_r2_not_enabled(&created) {
                    SetupError::R2NotEnabled
                } else {
                    SetupError::Command(reason(&created))
                });
            }
        }

        // 6、7. 設定トークンを作り、公開する（AC-15-5）
        (hooks.progress)(Stage::Deploy);
        self.save_marker(account, &address)?;
        let mut deploy = vec![
            "deploy".to_string(),
            "--config".to_string(),
            self.worker_config.to_string_lossy().into_owned(),
            "--name".to_string(),
            WORKER_NAME.to_string(),
            "--var".to_string(),
            format!("RP_ID:{host}"),
            "--var".to_string(),
            format!("ORIGINS:{address}"),
        ];
        // 更新では入れ直さない。新しい設定トークンがあると、登録し直してパスキーを消せてしまう（AC-8-7）
        let secrets = self.work_dir.join("secrets.json");
        let setup_token = match mode {
            Mode::Publish => {
                let token = new_setup_token();
                write_private(
                    &secrets,
                    &serde_json::json!({ "SETUP_TOKEN": token }).to_string(),
                )?;
                deploy.push("--secrets-file".to_string());
                deploy.push(secrets.to_string_lossy().into_owned());
                Some(token)
            }
            Mode::Update => None,
        };
        let output = self.wrangler.run(&deploy, Some(account));
        let _ = fs::remove_file(&secrets);
        if !output.ok {
            return Err(SetupError::Command(reason(&output)));
        }
        self.wait_until_ready(&address)?;
        let Some(setup_token) = setup_token else {
            return Ok(address);
        };

        // 8. 最初の登録（AC-15-6）。トークンはアドレスの # より後ろで渡す
        (hooks.progress)(Stage::Register);
        (hooks.open_browser)(&format!("{address}/#setup-token={setup_token}"))
            .map_err(SetupError::Command)?;
        Ok(address)
    }

    fn wait_until_ready(&self, address: &str) -> Result<(), SetupError> {
        for attempt in 0..self.health_attempts.max(1) {
            if attempt > 0 {
                std::thread::sleep(self.health_wait);
            }
            if matches!(self.health.health(address), Ok(health) if health.app == "kakitome") {
                return Ok(());
            }
        }
        Err(SetupError::NotReady)
    }

    fn published_before(&self, account: &str, address: &str) -> bool {
        fs::read_to_string(&self.marker)
            .ok()
            .and_then(|text| serde_json::from_str::<Marker>(&text).ok())
            .is_some_and(|marker| marker.account_id == account && marker.address == address)
    }

    fn save_marker(&self, account: &str, address: &str) -> Result<(), SetupError> {
        if let Some(dir) = self.marker.parent() {
            fs::create_dir_all(dir).map_err(|error| SetupError::File(error.to_string()))?;
        }
        let text = serde_json::to_string(&Marker {
            account_id: account.to_string(),
            address: address.to_string(),
        })
        .map_err(|error| SetupError::File(error.to_string()))?;
        fs::write(&self.marker, text).map_err(|error| SetupError::File(error.to_string()))
    }
}

#[cfg(test)]
mod tests;
