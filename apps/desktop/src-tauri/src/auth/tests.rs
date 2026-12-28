use std::collections::VecDeque;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use super::api::{ApiError, ExchangeOutcome, HttpTokenApi, TokenApi, Tokens};
use super::callback::LoginSession;
use super::store::{MemoryTokenStore, TokenStore};
use super::{AppAuth, AuthError, Device, LoginPurpose};

/** テストで使う、呼ばれた回数と返す値を決めておける API。 */
#[derive(Clone, Default)]
struct FakeApi {
    exchange_calls: Arc<Mutex<Vec<(String, String)>>>,
    refresh_calls: Arc<Mutex<Vec<String>>>,
    exchange_results: Arc<Mutex<VecDeque<Result<ExchangeOutcome, ApiError>>>>,
    refresh_results: Arc<Mutex<VecDeque<Result<ExchangeOutcome, ApiError>>>>,
}

impl FakeApi {
    fn tokens(access: &str, refresh: &str) -> ExchangeOutcome {
        ExchangeOutcome::Tokens(Tokens {
            access_token: access.to_string(),
            refresh_token: refresh.to_string(),
            expires_in: 900,
        })
    }

    fn exchange(&self, result: Result<ExchangeOutcome, ApiError>) {
        self.exchange_results.lock().unwrap().push_back(result);
    }

    fn refresh(&self, result: Result<ExchangeOutcome, ApiError>) {
        self.refresh_results.lock().unwrap().push_back(result);
    }
}

impl TokenApi for FakeApi {
    fn exchange_code(&self, code: &str, verifier: &str) -> Result<ExchangeOutcome, ApiError> {
        self.exchange_calls
            .lock()
            .unwrap()
            .push((code.to_string(), verifier.to_string()));
        self.exchange_results
            .lock()
            .unwrap()
            .pop_front()
            .unwrap_or_else(|| Err(ApiError::Other("返す値がない".to_string())))
    }

    fn refresh(&self, refresh_token: &str) -> Result<ExchangeOutcome, ApiError> {
        self.refresh_calls
            .lock()
            .unwrap()
            .push(refresh_token.to_string());
        self.refresh_results
            .lock()
            .unwrap()
            .pop_front()
            .unwrap_or_else(|| Err(ApiError::Other("返す値がない".to_string())))
    }
}

fn call_callback(port: u16, target: &str) -> String {
    let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
    write!(
        stream,
        "GET {target} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"
    )
    .unwrap();
    let mut response = String::new();
    stream.read_to_string(&mut response).unwrap();
    response
}

#[test]
fn ac_14_9_再起動しても保存したリフレッシュトークンでアクセストークンを作り直す() {
    let store = MemoryTokenStore::default();
    store.save_refresh_token("R1").unwrap();
    let api = FakeApi::default();
    api.refresh(Ok(FakeApi::tokens("A2", "R2")));

    // アプリを開き直したときと同じく、メモリにはアクセストークンがない
    let auth = AppAuth::with_parts(
        Box::new(store.clone()),
        Box::new(api.clone()),
        "https://kakitome.example",
    );
    assert_eq!(auth.access_token().unwrap(), "A2");
    // 作り直したリフレッシュトークンを、鍵の保管場所に置き直す
    assert_eq!(store.load_refresh_token().unwrap().as_deref(), Some("R2"));
    assert_eq!(api.refresh_calls.lock().unwrap().as_slice(), ["R1"]);

    // 2 回目はメモリのアクセストークンを使い、むだに作り直さない
    assert_eq!(auth.access_token().unwrap(), "A2");
    assert_eq!(api.refresh_calls.lock().unwrap().as_slice(), ["R1"]);
}

#[test]
fn ac_14_9_断られたリフレッシュトークンは消してログインし直させる() {
    let store = MemoryTokenStore::default();
    store.save_refresh_token("OLD").unwrap();
    let api = FakeApi::default();
    api.refresh(Err(ApiError::Unauthorized));

    let auth = AppAuth::with_parts(
        Box::new(store.clone()),
        Box::new(api),
        "https://kakitome.example",
    );
    assert_eq!(auth.access_token(), Err(AuthError::SessionRejected));
    assert_eq!(store.load_refresh_token().unwrap(), None);
}

/** 保存が失敗するように切り替えられる置き場所。 */
#[derive(Clone, Default)]
struct FlakyStore {
    inner: MemoryTokenStore,
    fail_save: Arc<Mutex<bool>>,
}

impl TokenStore for FlakyStore {
    fn load_refresh_token(&self) -> Result<Option<String>, String> {
        self.inner.load_refresh_token()
    }
    fn save_refresh_token(&self, token: &str) -> Result<(), String> {
        if *self.fail_save.lock().unwrap() {
            return Err("キーチェーンに書けない".to_string());
        }
        self.inner.save_refresh_token(token)
    }
    fn delete_refresh_token(&self) -> Result<(), String> {
        self.inner.delete_refresh_token()
    }
}

#[test]
fn ac_14_9_作り直したトークンを保存できなくても_次の作り直しは新しいトークンで行う() {
    let store = FlakyStore::default();
    store.inner.save_refresh_token("R1").unwrap();
    *store.fail_save.lock().unwrap() = true;
    let api = FakeApi::default();
    api.refresh(Ok(FakeApi::tokens("A2", "R2")));
    api.refresh(Ok(FakeApi::tokens("A3", "R3")));

    let auth = AppAuth::with_parts(
        Box::new(store.clone()),
        Box::new(api.clone()),
        "https://kakitome.example",
    );
    // 保存に失敗しても、サーバーはもう R1 を使い終わりにしている。A2 は使える
    assert_eq!(auth.access_token().unwrap(), "A2");

    // 次の作り直しでは、保存できなかった R2 を使う（R1 を送ると使い回しと見なされる）
    *store.fail_save.lock().unwrap() = false;
    assert_eq!(auth.refresh_now().unwrap(), "A3");
    assert_eq!(api.refresh_calls.lock().unwrap().as_slice(), ["R1", "R2"]);
    assert_eq!(store.load_refresh_token().unwrap().as_deref(), Some("R3"));
}

#[test]
fn ac_14_8_ログアウトしたら_保管したリフレッシュトークンとメモリのトークンを消す() {
    let store = MemoryTokenStore::default();
    store.save_refresh_token("R1").unwrap();
    let api = FakeApi::default();
    api.refresh(Ok(FakeApi::tokens("A2", "R2")));
    let auth = AppAuth::with_parts(
        Box::new(store.clone()),
        Box::new(api),
        "https://kakitome.example",
    );
    assert_eq!(auth.access_token().unwrap(), "A2");

    auth.logout().unwrap();
    assert_eq!(store.load_refresh_token().unwrap(), None);
    assert_eq!(auth.access_token(), Err(AuthError::NotLoggedIn));
}

#[test]
fn ac_14_7_state_が合わない戻りは断り_合う戻りだけを受ける() {
    let session = LoginSession::start(Device::Mac, LoginPurpose::Login).unwrap();
    let port = session.port();
    let state = session.state().to_string();
    assert!((1024..=65535).contains(&port));

    let callback = thread::spawn(move || {
        // 悪いサイトからの戻りを先に送っても、状態が合わないので断る
        let bad = call_callback(port, "/callback?code=BAD&state=wrong");
        assert!(bad.starts_with("HTTP/1.1 400"), "{bad}");
        // アプリが待っている状態なら受ける
        let good = call_callback(port, &format!("/callback?code=GOOD&state={state}"));
        assert!(good.starts_with("HTTP/1.1 200"), "{good}");
    });

    let code = session.wait_for_callback(Duration::from_secs(3)).unwrap();
    assert_eq!(code.code, "GOOD");
    callback.join().unwrap();
}

#[test]
fn ac_14_7_戻ってきた認可コードをトークンに換えて保管する() {
    let store = MemoryTokenStore::default();
    let api = FakeApi::default();
    api.exchange(Ok(FakeApi::tokens("A1", "R1")));
    let auth = AppAuth::with_parts(
        Box::new(store.clone()),
        Box::new(api.clone()),
        "https://kakitome.example",
    );

    auth.login(Device::Mac, Duration::from_secs(3), |url| {
        let url = url::Url::parse(url).map_err(|error| error.to_string())?;
        assert_eq!(url.path(), "/app-login");
        let query: std::collections::HashMap<_, _> = url.query_pairs().into_owned().collect();
        assert_eq!(query.get("device").map(String::as_str), Some("mac"));
        assert_eq!(query.get("code_challenge").map(String::len), Some(43));
        let port: u16 = query["port"].parse().unwrap();
        let state = query["state"].clone();
        thread::spawn(move || {
            let response = call_callback(port, &format!("/callback?code=CODE&state={state}"));
            assert!(response.starts_with("HTTP/1.1 200"), "{response}");
        });
        Ok(())
    })
    .unwrap();

    assert_eq!(store.load_refresh_token().unwrap().as_deref(), Some("R1"));
    assert_eq!(auth.access_token().unwrap(), "A1");
    let calls = api.exchange_calls.lock().unwrap();
    assert_eq!(calls.len(), 1);
    assert_eq!(calls[0].0, "CODE");
    assert_eq!(calls[0].1.len(), 43);
    assert_eq!(api.refresh_calls.lock().unwrap().len(), 0);
}

#[test]
fn ac_14_10_確かめ直しではトークンを保管しない() {
    let store = MemoryTokenStore::default();
    let api = FakeApi::default();
    api.exchange(Ok(ExchangeOutcome::Reauthenticated));
    let auth = AppAuth::with_parts(
        Box::new(store.clone()),
        Box::new(api.clone()),
        "https://kakitome.example",
    );

    auth.reauth("01JAPP", Device::Windows, Duration::from_secs(3), |url| {
        let url = url::Url::parse(url).map_err(|error| error.to_string())?;
        let query: std::collections::HashMap<_, _> = url.query_pairs().into_owned().collect();
        assert_eq!(query.get("purpose").map(String::as_str), Some("reauth"));
        assert_eq!(query.get("session").map(String::as_str), Some("01JAPP"));
        assert_eq!(query.get("device").map(String::as_str), Some("windows"));
        let port: u16 = query["port"].parse().unwrap();
        let state = query["state"].clone();
        thread::spawn(move || {
            let response = call_callback(port, &format!("/callback?code=CODE&state={state}"));
            assert!(response.starts_with("HTTP/1.1 200"), "{response}");
        });
        Ok(())
    })
    .unwrap();

    assert_eq!(store.load_refresh_token().unwrap(), None);
    assert_eq!(api.refresh_calls.lock().unwrap().len(), 0);
}

#[test]
fn ac_14_7_少し遅れて届く戻りを_待って受け取る() {
    let session = LoginSession::start(Device::Mac, LoginPurpose::Login).unwrap();
    let port = session.port();
    let state = session.state().to_string();

    let sender = thread::spawn(move || {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        // ブラウザの戻りは、接続してすぐには来ないこともある
        thread::sleep(Duration::from_millis(200));
        write!(
            stream,
            "GET /callback?code=GOOD&state={state} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"
        )
        .unwrap();
        stream.flush().unwrap();
        let mut response = String::new();
        stream.read_to_string(&mut response).unwrap();
        assert!(response.starts_with("HTTP/1.1 200"), "{response}");
    });

    let code = session.wait_for_callback(Duration::from_secs(3)).unwrap();
    assert_eq!(code.code, "GOOD");
    sender.join().unwrap();
}

#[test]
fn ac_14_7_何も送らない接続があってもそのあとの戻りを受け取れる() {
    let session = LoginSession::start(Device::Mac, LoginPurpose::Login).unwrap();
    let port = session.port();
    let state = session.state().to_string();

    let idle = thread::spawn(move || {
        let stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        thread::sleep(Duration::from_millis(300));
        drop(stream);
    });

    let good = thread::spawn({
        let state = state.clone();
        move || {
            thread::sleep(Duration::from_millis(100));
            let response = call_callback(port, &format!("/callback?code=GOOD&state={state}"));
            assert!(response.starts_with("HTTP/1.1 200"), "{response}");
        }
    });

    let code = session.wait_for_callback(Duration::from_secs(3)).unwrap();
    assert_eq!(code.code, "GOOD");
    idle.join().unwrap();
    good.join().unwrap();
}

#[test]
fn ac_14_7_長すぎる1行は捨ててそのあとの戻りを受け取れる() {
    let session = LoginSession::start(Device::Mac, LoginPurpose::Login).unwrap();
    let port = session.port();
    let state = session.state().to_string();

    let long = thread::spawn(move || {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        let garbage = "x".repeat(9000);
        let _ = write!(stream, "GET /{garbage} HTTP/1.1\r\n\r\n");
        let _ = stream.flush();
    });

    let good = thread::spawn({
        let state = state.clone();
        move || {
            thread::sleep(Duration::from_millis(100));
            let response = call_callback(port, &format!("/callback?code=GOOD&state={state}"));
            assert!(response.starts_with("HTTP/1.1 200"), "{response}");
        }
    });

    let code = session.wait_for_callback(Duration::from_secs(3)).unwrap();
    assert_eq!(code.code, "GOOD");
    long.join().unwrap();
    good.join().unwrap();
}

#[test]
fn ac_14_7_ヘッダーを送り続ける接続があってもそのあとの戻りをすぐ受け取れる() {
    let session = LoginSession::start(Device::Mac, LoginPurpose::Login).unwrap();
    let port = session.port();
    let state = session.state().to_string();

    let flood = thread::spawn(move || {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        let _ = write!(stream, "GET /callback?code=BAD&state=wrong HTTP/1.1\r\n");
        let started = Instant::now();
        // 待ち受けが接続を切るまで、短いヘッダーを送り続ける（最大 8 秒）
        while started.elapsed() < Duration::from_secs(8) {
            if write!(stream, "X-Filler: a\r\n").is_err() {
                break;
            }
        }
    });

    let good = thread::spawn({
        let state = state.clone();
        move || {
            thread::sleep(Duration::from_millis(100));
            let response = call_callback(port, &format!("/callback?code=GOOD&state={state}"));
            assert!(response.starts_with("HTTP/1.1 200"), "{response}");
        }
    });

    let started = Instant::now();
    let code = session.wait_for_callback(Duration::from_secs(3)).unwrap();
    assert_eq!(code.code, "GOOD");
    assert!(
        started.elapsed() < Duration::from_secs(2),
        "{:?}",
        started.elapsed()
    );
    flood.join().unwrap();
    good.join().unwrap();
}

#[test]
fn ac_14_7_少しずつ送り続ける接続は_1_つの接続の期限で切ってそのあとの戻りを受け取る() {
    let session = LoginSession::start(Device::Mac, LoginPurpose::Login).unwrap();
    let port = session.port();
    let state = session.state().to_string();

    let trickle = thread::spawn(move || {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        let _ = write!(stream, "GET /callback?code=BAD&state=wrong HTTP/1.1\r\n");
        // 1 回の読み取りの上限（5 秒）より短い間隔で、1 行ずつ送る（最大 15 秒）
        for _ in 0..15 {
            if write!(stream, "X-Filler: a\r\n").is_err() {
                break;
            }
            thread::sleep(Duration::from_secs(1));
        }
    });

    let good = thread::spawn({
        let state = state.clone();
        move || {
            thread::sleep(Duration::from_millis(100));
            let response = call_callback(port, &format!("/callback?code=GOOD&state={state}"));
            assert!(response.starts_with("HTTP/1.1 200"), "{response}");
        }
    });

    let started = Instant::now();
    let code = session.wait_for_callback(Duration::from_secs(20)).unwrap();
    assert_eq!(code.code, "GOOD");
    assert!(
        started.elapsed() < Duration::from_secs(8),
        "{:?}",
        started.elapsed()
    );
    trickle.join().unwrap();
    good.join().unwrap();
}

#[test]
fn ac_14_9_トークンの_api_と_json_でやりとりする() {
    let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
    let base = format!("http://{}", server.server_addr());
    let handle = thread::spawn(move || {
        for _ in 0..2 {
            let mut request = server.recv().unwrap();
            let mut body = String::new();
            request.as_reader().read_to_string(&mut body).unwrap();
            let json: serde_json::Value = serde_json::from_str(&body).unwrap();
            let response = match request.url() {
                "/api/app/token" => {
                    assert_eq!(json["code"], "CODE");
                    assert_eq!(json["codeVerifier"], "VERIFIER");
                    r#"{"accessToken":"A1","refreshToken":"R1","expiresIn":900}"#
                }
                "/api/app/refresh" => {
                    assert_eq!(json["refreshToken"], "R1");
                    r#"{"accessToken":"A2","refreshToken":"R2","expiresIn":900}"#
                }
                other => panic!("知らない URL: {other}"),
            };
            request
                .respond(tiny_http::Response::from_string(response))
                .unwrap();
        }
    });

    let api = HttpTokenApi::new(&base).unwrap();
    let first = api.exchange_code("CODE", "VERIFIER").unwrap();
    match first {
        ExchangeOutcome::Tokens(tokens) => {
            assert_eq!(tokens.access_token, "A1");
            assert_eq!(tokens.refresh_token, "R1");
            assert_eq!(tokens.expires_in, 900);
        }
        ExchangeOutcome::Reauthenticated => panic!("トークンが返るはず"),
    }
    let second = api.refresh("R1").unwrap();
    match second {
        ExchangeOutcome::Tokens(tokens) => {
            assert_eq!(tokens.access_token, "A2");
            assert_eq!(tokens.refresh_token, "R2");
        }
        ExchangeOutcome::Reauthenticated => panic!("トークンが返るはず"),
    }
    handle.join().unwrap();
}

#[test]
fn ac_14_7_待っている間にもう一度ログインを始めたら_前の待ち受けは止めて新しい戻りを受ける() {
    let store = MemoryTokenStore::default();
    let api = FakeApi::default();
    api.exchange(Ok(FakeApi::tokens("A2", "R2")));
    let auth = Arc::new(AppAuth::with_parts(
        Box::new(store.clone()),
        Box::new(api.clone()),
        "https://kakitome.example",
    ));

    // 1 回目: ブラウザを開いたあと、戻りが来ないまま待ち続ける
    let (opened_tx, opened_rx) = std::sync::mpsc::channel();
    let first = {
        let auth = Arc::clone(&auth);
        thread::spawn(move || {
            auth.login(Device::Mac, Duration::from_secs(30), |_| {
                opened_tx.send(()).unwrap();
                Ok(())
            })
        })
    };
    opened_rx.recv_timeout(Duration::from_secs(3)).unwrap();

    // 2 回目: 押し直す。こちらの戻りを受けてログインする
    auth.login(Device::Mac, Duration::from_secs(3), |url| {
        let url = url::Url::parse(url).map_err(|error| error.to_string())?;
        let query: std::collections::HashMap<_, _> = url.query_pairs().into_owned().collect();
        let port: u16 = query["port"].parse().unwrap();
        let state = query["state"].clone();
        thread::spawn(move || {
            call_callback(port, &format!("/callback?code=CODE2&state={state}"));
        });
        Ok(())
    })
    .unwrap();

    // 1 回目は 30 秒を待たずに止まる
    let started = std::time::Instant::now();
    let first_result = first.join().unwrap();
    assert!(started.elapsed() < Duration::from_secs(3));
    assert!(matches!(first_result, Err(AuthError::Superseded)));
    assert_eq!(store.load_refresh_token().unwrap().as_deref(), Some("R2"));
    let calls = api.exchange_calls.lock().unwrap();
    assert_eq!(calls.len(), 1);
    assert_eq!(calls[0].0, "CODE2");
}

#[test]
fn ac_14_9_https_のサーバーには_os_の_tls_でつなぐ() {
    // 入れている TLS は native-tls だけ。既定の Rustls のままだと、https に送った時点で落ちる
    let api = HttpTokenApi::new("https://kakitome.example").unwrap();
    assert_eq!(api.tls_provider(), ureq::tls::TlsProvider::NativeTls);
}
