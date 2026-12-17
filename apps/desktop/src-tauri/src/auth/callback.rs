use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::thread;
use std::time::{Duration, Instant};

use url::Url;

use super::pkce::{authorize_url, new_pkce_verifier, new_state, pkce_challenge};
use super::{AuthError, Device, LoginPurpose};

const CALLBACK_PATH: &str = "/callback";
/// 1 行とヘッダー1行の長さの上限（これより長ければ捨てる）。
const MAX_LINE_BYTES: usize = 8 * 1024;
/// 1 つの接続を読み終えるまでの上限（1 回の読み取りごとではなく、接続全体）と、書く上限。
/// 少しずつ送り続ける接続で、待ち受けを止めない。
const IO_TIMEOUT: Duration = Duration::from_secs(5);
/// ヘッダーの行数の上限。ブラウザの戻りは 20 行ほど。
const MAX_HEADER_LINES: usize = 100;

/** アプリのログインの 1 回分。127.0.0.1 の空いている番号で待ち受ける（design.md 14 章）。 */
pub struct LoginSession {
    listener: TcpListener,
    port: u16,
    device: Device,
    verifier: String,
    state: String,
    purpose: LoginPurpose,
}

/** ブラウザから戻ってきた認可コード。検証値は、トークンに換えるときに使う。 */
pub struct LoginCallback {
    pub code: String,
    pub verifier: String,
}

impl LoginSession {
    pub fn start(device: Device, purpose: LoginPurpose) -> Result<Self, AuthError> {
        let listener = TcpListener::bind(("127.0.0.1", 0))
            .map_err(|error| AuthError::Login(error.to_string()))?;
        listener
            .set_nonblocking(true)
            .map_err(|error| AuthError::Login(error.to_string()))?;
        let port = listener
            .local_addr()
            .map_err(|error| AuthError::Login(error.to_string()))?
            .port();
        // 戻り先は 1024〜65535 の番号だけ（T-93 の画面も同じ条件で確かめる）
        if port < 1024 {
            return Err(AuthError::Login("待ち受けの番号が小さすぎます".to_string()));
        }
        Ok(Self {
            listener,
            port,
            device,
            verifier: new_pkce_verifier(),
            state: new_state(),
            purpose,
        })
    }

    pub fn port(&self) -> u16 {
        self.port
    }

    pub fn state(&self) -> &str {
        &self.state
    }

    /** システムのブラウザで開く URL。戻り先は必ず `http://127.0.0.1:<番号>/callback`。 */
    pub fn authorize_url(&self, base: &str) -> Result<String, AuthError> {
        authorize_url(
            base,
            self.port,
            &self.state,
            &pkce_challenge(&self.verifier),
            self.device,
            &self.purpose,
        )
    }

    /**
     * ブラウザからの戻りを、1 回だけ待つ。
     * state が合わない戻りは 400 で断り、待ち続ける。期限を過ぎたらエラーにする。
     */
    pub fn wait_for_callback(self, timeout: Duration) -> Result<LoginCallback, AuthError> {
        self.wait_for_callback_while(timeout, || true)
    }

    /** `keep_waiting` が false を返したら、待つのをやめて `Superseded` を返す（AC-14-7）。 */
    pub fn wait_for_callback_while<F>(
        self,
        timeout: Duration,
        keep_waiting: F,
    ) -> Result<LoginCallback, AuthError>
    where
        F: Fn() -> bool,
    {
        let deadline = Instant::now() + timeout;
        loop {
            if !keep_waiting() {
                return Err(AuthError::Superseded);
            }
            // 接続が続けて来ても、期限は accept のたびに確かめる
            if Instant::now() >= deadline {
                return Err(AuthError::Login(
                    "ブラウザからの戻りが時間切れになりました".to_string(),
                ));
            }
            match self.listener.accept() {
                Ok((stream, _)) => {
                    if let Some(code) = handle_connection(stream, &self.state) {
                        return Ok(LoginCallback {
                            code,
                            verifier: self.verifier,
                        });
                    }
                }
                Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                    thread::sleep(Duration::from_millis(20));
                }
                Err(error) => return Err(AuthError::Login(error.to_string())),
            }
        }
    }
}

/** 読むたびに、接続全体の期限までの残りを読み取りの上限にする。期限を過ぎたら読まない。 */
struct DeadlineStream {
    stream: TcpStream,
    deadline: Instant,
}

impl Read for DeadlineStream {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let remaining = self.deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err(std::io::ErrorKind::TimedOut.into());
        }
        self.stream.set_read_timeout(Some(remaining))?;
        self.stream.read(buf)
    }
}

/** 1 行を読む。長さが上限を超えたり、読み切れなかったりしたら None。 */
fn read_line_limited<R: BufRead>(reader: &mut R, limit: usize) -> Option<String> {
    let mut line = Vec::new();
    loop {
        let (consumed, found_newline, at_eof) = {
            let available = reader.fill_buf().ok()?;
            if available.is_empty() {
                (0, false, true)
            } else if let Some(pos) = available.iter().position(|byte| *byte == b'\n') {
                line.extend_from_slice(&available[..=pos]);
                (pos + 1, true, false)
            } else {
                line.extend_from_slice(available);
                (available.len(), false, false)
            }
        };
        if line.len() > limit {
            return None;
        }
        reader.consume(consumed);
        if found_newline || at_eof {
            break;
        }
    }
    if line.is_empty() {
        return None;
    }
    String::from_utf8(line).ok()
}

/** 1 つの戻りを読む。認可コードを返せたら Some、断ったら None。 */
fn handle_connection(stream: TcpStream, expected_state: &str) -> Option<String> {
    // 待ち受けはノンブロッキングにしているが、accept した接続もそれを引き継ぐ（mac の BSD 系）。
    // そのままだと、まだ届いていない戻りをすぐ諦めてしまうため、ブロッキングに戻す。
    let _ = stream.set_nonblocking(false);
    let _ = stream.set_write_timeout(Some(IO_TIMEOUT));

    let mut writer = stream.try_clone().ok()?;
    let mut reader = BufReader::new(DeadlineStream {
        stream,
        deadline: Instant::now() + IO_TIMEOUT,
    });
    let request_line = read_line_limited(&mut reader, MAX_LINE_BYTES)?;
    // ヘッダーは使わないが、読み切ってから応答する。期限か行数の上限までに
    // 終わらなければ、応答せずに切る
    let mut header_lines = 0;
    loop {
        let line = read_line_limited(&mut reader, MAX_LINE_BYTES)?;
        if line == "\r\n" || line == "\n" {
            break;
        }
        header_lines += 1;
        if header_lines > MAX_HEADER_LINES {
            return None;
        }
    }

    let parts: Vec<&str> = request_line.split_whitespace().collect();
    if parts.len() < 2 || parts[0] != "GET" {
        respond(&mut writer, "400 Bad Request", "受け付けられませんでした");
        return None;
    }
    let Ok(url) = Url::parse(&format!("http://127.0.0.1{}", parts[1])) else {
        respond(&mut writer, "400 Bad Request", "受け付けられませんでした");
        return None;
    };
    if url.path() != CALLBACK_PATH {
        respond(&mut writer, "404 Not Found", "見つかりません");
        return None;
    }

    let mut code = None;
    let mut state = None;
    for (key, value) in url.query_pairs() {
        match key.as_ref() {
            "code" => code = Some(value.into_owned()),
            "state" => state = Some(value.into_owned()),
            _ => {}
        }
    }
    // state が合わない戻りは、認可コードを受け取らずに断る
    if state.as_deref() != Some(expected_state) {
        respond(&mut writer, "400 Bad Request", "受け付けられませんでした");
        return None;
    }
    let Some(code) = code else {
        respond(&mut writer, "400 Bad Request", "受け付けられませんでした");
        return None;
    };

    respond(
        &mut writer,
        "200 OK",
        "ログインが終わりました。この画面を閉じて、アプリに戻ってください。",
    );
    Some(code)
}

fn respond(stream: &mut TcpStream, status: &str, body: &str) {
    let response = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(response.as_bytes());
    let _ = stream.flush();
}
