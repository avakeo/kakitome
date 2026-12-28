use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use sha2::{Digest, Sha256};
use url::Url;

use super::{AuthError, Device, LoginPurpose};

/** PKCE の検証値と state は、32 バイトの乱数を base64url にした 43 文字。 */
pub fn random_urlsafe(bytes: usize) -> String {
    let mut buffer = vec![0u8; bytes];
    rand::fill(&mut buffer[..]);
    URL_SAFE_NO_PAD.encode(buffer)
}

pub fn new_pkce_verifier() -> String {
    random_urlsafe(32)
}

pub fn new_state() -> String {
    random_urlsafe(32)
}

/** RFC 7636 の S256。検証値の SHA-256 を base64url にする。 */
pub fn pkce_challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

/** システムのブラウザで開く、`/app-login` の URL を作る（design.md 14 章）。 */
pub fn authorize_url(
    base: &str,
    port: u16,
    state: &str,
    code_challenge: &str,
    device: Device,
    purpose: &LoginPurpose,
) -> Result<String, AuthError> {
    let base = base.trim_end_matches('/');
    let mut url = Url::parse(&format!("{base}/app-login"))
        .map_err(|error| AuthError::Login(error.to_string()))?;
    {
        let mut query = url.query_pairs_mut();
        query.append_pair("port", &port.to_string());
        query.append_pair("state", state);
        query.append_pair("code_challenge", code_challenge);
        query.append_pair("device", device.as_str());
        if let LoginPurpose::Reauth { session_id } = purpose {
            query.append_pair("purpose", "reauth");
            query.append_pair("session", session_id);
        }
    }
    Ok(url.into())
}
