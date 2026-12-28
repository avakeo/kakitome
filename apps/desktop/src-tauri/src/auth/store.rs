use std::sync::{Arc, Mutex};

use keyring::Entry;

const KEYRING_SERVICE: &str = "kakitome";
const KEYRING_USER: &str = "refresh-token";

/** リフレッシュトークンの置き場所（AC-14-9）。テストではメモリに差し替える。 */
pub trait TokenStore: Send + Sync {
    fn load_refresh_token(&self) -> Result<Option<String>, String>;
    fn save_refresh_token(&self, token: &str) -> Result<(), String>;
    fn delete_refresh_token(&self) -> Result<(), String>;
}

/** mac はキーチェーン、Windows は資格情報マネージャーに置く。 */
pub struct KeyringTokenStore;

impl KeyringTokenStore {
    pub fn new() -> Self {
        Self
    }

    fn entry() -> Result<Entry, String> {
        Entry::new(KEYRING_SERVICE, KEYRING_USER).map_err(|error| error.to_string())
    }
}

impl Default for KeyringTokenStore {
    fn default() -> Self {
        Self::new()
    }
}

impl TokenStore for KeyringTokenStore {
    fn load_refresh_token(&self) -> Result<Option<String>, String> {
        match Self::entry()?.get_password() {
            Ok(token) => Ok(Some(token)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(error.to_string()),
        }
    }

    fn save_refresh_token(&self, token: &str) -> Result<(), String> {
        Self::entry()?
            .set_password(token)
            .map_err(|error| error.to_string())
    }

    fn delete_refresh_token(&self) -> Result<(), String> {
        match Self::entry()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(error.to_string()),
        }
    }
}

/** テストと、鍵の保管場所を使えないときのための、メモリだけの置き場所。 */
#[derive(Clone, Default)]
pub struct MemoryTokenStore {
    token: Arc<Mutex<Option<String>>>,
}

impl TokenStore for MemoryTokenStore {
    fn load_refresh_token(&self) -> Result<Option<String>, String> {
        Ok(self
            .token
            .lock()
            .map_err(|error| error.to_string())?
            .clone())
    }

    fn save_refresh_token(&self, token: &str) -> Result<(), String> {
        *self.token.lock().map_err(|error| error.to_string())? = Some(token.to_string());
        Ok(())
    }

    fn delete_refresh_token(&self) -> Result<(), String> {
        *self.token.lock().map_err(|error| error.to_string())? = None;
        Ok(())
    }
}
