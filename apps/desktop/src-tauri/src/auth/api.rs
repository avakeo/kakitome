use std::time::Duration;

use serde::{de::DeserializeOwned, Serialize};
use url::Url;

use super::AuthError;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Tokens {
    pub access_token: String,
    pub refresh_token: String,
    pub expires_in: u64,
}

/** 認可コードをトークンに換えた結果。確かめ直しではトークンを作らない（T-93）。 */
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ExchangeOutcome {
    Tokens(Tokens),
    Reauthenticated,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ApiError {
    Unauthorized,
    Other(String),
}

/** トークンの API。テストでは偽物に差し替える。 */
pub trait TokenApi: Send + Sync {
    fn exchange_code(&self, code: &str, verifier: &str) -> Result<ExchangeOutcome, ApiError>;
    fn refresh(&self, refresh_token: &str) -> Result<ExchangeOutcome, ApiError>;
}

pub struct HttpTokenApi {
    base: String,
    agent: ureq::Agent,
}

impl HttpTokenApi {
    pub fn new(base: &str) -> Result<Self, AuthError> {
        let base = base.trim_end_matches('/').to_string();
        Url::parse(&base).map_err(|error| AuthError::Login(error.to_string()))?;
        // 入れている TLS は native-tls（OS の TLS）だけ。ureq の既定は Rustls なので、明示する
        let tls = ureq::tls::TlsConfig::builder()
            .provider(ureq::tls::TlsProvider::NativeTls)
            .build();
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .timeout_global(Some(Duration::from_secs(20)))
            .tls_config(tls)
            .build()
            .into();
        Ok(Self { base, agent })
    }

    /** https でつなぐときに使う TLS の実装。 */
    pub fn tls_provider(&self) -> ureq::tls::TlsProvider {
        self.agent.config().tls_config().provider()
    }

    fn post<T: DeserializeOwned>(&self, path: &str, body: &impl Serialize) -> Result<T, ApiError> {
        let url = format!("{}{path}", self.base);
        match self.agent.post(&url).send_json(body) {
            Ok(mut response) => response
                .body_mut()
                .read_json::<T>()
                .map_err(|error| ApiError::Other(error.to_string())),
            Err(ureq::Error::StatusCode(401)) => Err(ApiError::Unauthorized),
            Err(error) => Err(ApiError::Other(error.to_string())),
        }
    }
}

impl TokenApi for HttpTokenApi {
    fn exchange_code(&self, code: &str, verifier: &str) -> Result<ExchangeOutcome, ApiError> {
        let response: ExchangeResponse = self.post(
            "/api/app/token",
            &ExchangeRequest {
                code,
                code_verifier: verifier,
            },
        )?;
        response.into_outcome()
    }

    fn refresh(&self, refresh_token: &str) -> Result<ExchangeOutcome, ApiError> {
        let response: ExchangeResponse =
            self.post("/api/app/refresh", &RefreshRequest { refresh_token })?;
        response.into_outcome()
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ExchangeRequest<'a> {
    code: &'a str,
    code_verifier: &'a str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RefreshRequest<'a> {
    refresh_token: &'a str,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExchangeResponse {
    access_token: Option<String>,
    refresh_token: Option<String>,
    expires_in: Option<u64>,
    reauthenticated: Option<bool>,
}

impl ExchangeResponse {
    fn into_outcome(self) -> Result<ExchangeOutcome, ApiError> {
        if self.reauthenticated == Some(true) {
            return Ok(ExchangeOutcome::Reauthenticated);
        }
        match (self.access_token, self.refresh_token, self.expires_in) {
            (Some(access_token), Some(refresh_token), Some(expires_in)) => {
                Ok(ExchangeOutcome::Tokens(Tokens {
                    access_token,
                    refresh_token,
                    expires_in,
                }))
            }
            _ => Err(ApiError::Other(
                "サーバーの応答にトークンがありません".to_string(),
            )),
        }
    }
}
