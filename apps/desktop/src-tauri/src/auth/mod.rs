//! アプリのログイン（T-94、design.md 14 章）。
//!
//! 127.0.0.1 で 1 回だけ戻りを受ける待ち受け、PKCE、トークンの保管と作り直しを持つ。

mod api;
mod callback;
mod pkce;
mod store;
#[cfg(test)]
mod tests;

pub use api::{ApiError, ExchangeOutcome, HttpTokenApi, TokenApi, Tokens};
pub use callback::{LoginCallback, LoginSession};
pub use pkce::{authorize_url, new_pkce_verifier, new_state, pkce_challenge, random_urlsafe};
pub use store::{KeyringTokenStore, MemoryTokenStore, TokenStore};

use std::fmt;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

/** アプリのログインに出す端末の名前（AC-14-8）。 */
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Device {
    Mac,
    Windows,
}

impl Device {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Mac => "mac",
            Self::Windows => "windows",
        }
    }

    pub fn current() -> Self {
        if cfg!(target_os = "windows") {
            Self::Windows
        } else {
            Self::Mac
        }
    }
}

/** ログインか、確かめ直しか（T-93）。 */
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum LoginPurpose {
    Login,
    Reauth { session_id: String },
}

#[derive(Debug, PartialEq, Eq)]
pub enum AuthError {
    NotLoggedIn,
    /** リフレッシュトークンが断られた。ログインし直す。 */
    SessionRejected,
    Network(String),
    Store(String),
    Login(String),
    /** 待っている間に、新しいログインが始まった。前の待ち受けは止める（AC-14-7）。 */
    Superseded,
}

impl fmt::Display for AuthError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotLoggedIn => write!(formatter, "ログインしていません"),
            Self::SessionRejected => write!(formatter, "ログインの期限が切れました"),
            Self::Network(message) => {
                write!(formatter, "サーバーにつながりませんでした（{message}）")
            }
            Self::Store(message) => {
                write!(
                    formatter,
                    "ログインの情報を保管できませんでした（{message}）"
                )
            }
            Self::Login(message) => write!(formatter, "ログインできませんでした（{message}）"),
            Self::Superseded => write!(formatter, "新しいログインに切り替えました"),
        }
    }
}

impl std::error::Error for AuthError {}

pub struct AppAuth {
    store: Box<dyn TokenStore>,
    api: Box<dyn TokenApi>,
    authorize_base: String,
    access: Mutex<Option<String>>,
    /**
     * 鍵の保管場所に保存できなかったリフレッシュトークン。サーバーは前のトークンを
     * 使い終わりにしているので、次の作り直しではこちらを使う（使い回しと見なされないため）。
     * 保存できたら空にする。`access` のロックの中でだけ触る。
     */
    unsaved_refresh: Mutex<Option<String>>,
    /** 何回目のログインか。押し直したら増え、前の待ち受けは止まる（AC-14-7）。 */
    login_attempt: AtomicU64,
}

impl AppAuth {
    /** 本番用。リフレッシュトークンは OS の鍵の保管場所に置く。 */
    pub fn new(api_base: &str) -> Result<Self, AuthError> {
        Ok(Self::with_parts(
            Box::new(KeyringTokenStore::new()),
            Box::new(HttpTokenApi::new(api_base)?),
            api_base,
        ))
    }

    pub fn with_parts(
        store: Box<dyn TokenStore>,
        api: Box<dyn TokenApi>,
        authorize_base: &str,
    ) -> Self {
        Self {
            store,
            api,
            authorize_base: authorize_base.trim_end_matches('/').to_string(),
            access: Mutex::new(None),
            unsaved_refresh: Mutex::new(None),
            login_attempt: AtomicU64::new(0),
        }
    }

    /** アクセストークン。メモリになければ、保存したリフレッシュトークンで作り直す（AC-14-9）。 */
    pub fn access_token(&self) -> Result<String, AuthError> {
        let mut access = self.access.lock().map_err(store_error)?;
        if let Some(token) = access.as_ref() {
            return Ok(token.clone());
        }
        self.refresh_locked(&mut access)
    }

    /** いまのアクセストークンを使わず、必ず作り直す。 */
    pub fn refresh_now(&self) -> Result<String, AuthError> {
        let mut access = self.access.lock().map_err(store_error)?;
        self.refresh_locked(&mut access)
    }

    fn refresh_locked(&self, access: &mut Option<String>) -> Result<String, AuthError> {
        let mut unsaved = self.unsaved_refresh.lock().map_err(store_error)?;
        let refresh_token = match unsaved.clone() {
            Some(token) => token,
            None => self
                .store
                .load_refresh_token()
                .map_err(AuthError::Store)?
                .ok_or(AuthError::NotLoggedIn)?,
        };
        match self.api.refresh(&refresh_token) {
            Ok(ExchangeOutcome::Tokens(tokens)) => {
                // 保存できなくても、新しいトークンはメモリに残して使い続ける。
                // 次に作り直したときに、もう一度保存を試す
                *unsaved = match self.store.save_refresh_token(&tokens.refresh_token) {
                    Ok(()) => None,
                    Err(_) => Some(tokens.refresh_token),
                };
                *access = Some(tokens.access_token.clone());
                Ok(tokens.access_token)
            }
            Ok(ExchangeOutcome::Reauthenticated) => Err(AuthError::Login(
                "トークンを作り直せませんでした".to_string(),
            )),
            Err(ApiError::Unauthorized) => {
                // セッションごと無効になった。保存したトークンも捨てる（AC-14-8）
                let _ = self.store.delete_refresh_token();
                *unsaved = None;
                *access = None;
                Err(AuthError::SessionRejected)
            }
            Err(ApiError::Other(message)) => Err(AuthError::Network(message)),
        }
    }

    /** ブラウザでパスキーを使ってログインし、トークンを保管する（AC-14-7）。 */
    pub fn login<F>(
        &self,
        device: Device,
        timeout: Duration,
        open_browser: F,
    ) -> Result<(), AuthError>
    where
        F: FnOnce(&str) -> Result<(), String>,
    {
        self.login_with_purpose(device, LoginPurpose::Login, timeout, open_browser)
    }

    /** 確かめ直しが要る操作の前に、ブラウザでパスキーを使って確かめ直す（AC-14-10）。 */
    pub fn reauth<F>(
        &self,
        session_id: &str,
        device: Device,
        timeout: Duration,
        open_browser: F,
    ) -> Result<(), AuthError>
    where
        F: FnOnce(&str) -> Result<(), String>,
    {
        self.login_with_purpose(
            device,
            LoginPurpose::Reauth {
                session_id: session_id.to_string(),
            },
            timeout,
            open_browser,
        )
    }

    fn login_with_purpose<F>(
        &self,
        device: Device,
        purpose: LoginPurpose,
        timeout: Duration,
        open_browser: F,
    ) -> Result<(), AuthError>
    where
        F: FnOnce(&str) -> Result<(), String>,
    {
        let reauth = matches!(purpose, LoginPurpose::Reauth { .. });
        // 新しいログインを始めたら、待っている前のログインは止める（AC-14-7）
        let attempt = self.login_attempt.fetch_add(1, Ordering::SeqCst) + 1;
        let session = LoginSession::start(device, purpose)?;
        let url = session.authorize_url(&self.authorize_base)?;
        open_browser(&url).map_err(AuthError::Login)?;
        let callback = session.wait_for_callback_while(timeout, || {
            self.login_attempt.load(Ordering::SeqCst) == attempt
        })?;
        let outcome = self
            .api
            .exchange_code(&callback.code, &callback.verifier)
            .map_err(login_error)?;

        match (reauth, outcome) {
            (false, ExchangeOutcome::Tokens(tokens)) => {
                let mut access = self.access.lock().map_err(store_error)?;
                self.store
                    .save_refresh_token(&tokens.refresh_token)
                    .map_err(AuthError::Store)?;
                *self.unsaved_refresh.lock().map_err(store_error)? = None;
                *access = Some(tokens.access_token);
                Ok(())
            }
            (true, ExchangeOutcome::Reauthenticated) => Ok(()),
            _ => Err(AuthError::Login(
                "サーバーの応答が想定と違います".to_string(),
            )),
        }
    }

    /** 保存したログインの情報を消す。 */
    pub fn logout(&self) -> Result<(), AuthError> {
        let mut access = self.access.lock().map_err(store_error)?;
        *access = None;
        *self.unsaved_refresh.lock().map_err(store_error)? = None;
        self.store
            .delete_refresh_token()
            .map_err(AuthError::Store)?;
        Ok(())
    }
}

fn login_error(error: ApiError) -> AuthError {
    match error {
        ApiError::Unauthorized => AuthError::Login("認可コードが使えませんでした".to_string()),
        ApiError::Other(message) => AuthError::Network(message),
    }
}

fn store_error<T>(error: T) -> AuthError
where
    T: std::fmt::Display,
{
    AuthError::Store(error.to_string())
}
