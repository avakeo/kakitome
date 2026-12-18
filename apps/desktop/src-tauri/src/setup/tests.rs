use super::*;
use crate::server::{Health, ServerError, API_VERSION};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

/// 呼ばれた引数と、付けたアカウント。
type Calls = Arc<Mutex<Vec<(Vec<String>, Option<String>)>>>;

/// 偽の wrangler。最初の 1〜3 語で応答を決め、呼ばれた順に覚える。
#[derive(Clone, Default)]
struct FakeWrangler {
    calls: Calls,
    replies: Arc<Mutex<HashMap<String, Output>>>,
    /// deploy のときに読んだ秘密の値のファイル（中身と、持ち主だけが読めるか）
    secrets_seen: Arc<Mutex<Option<(String, bool)>>>,
}

fn ok(stdout: &str) -> Output {
    Output {
        ok: true,
        stdout: stdout.to_string(),
        stderr: String::new(),
    }
}

fn fail(stderr: &str) -> Output {
    Output {
        ok: false,
        stdout: String::new(),
        stderr: stderr.to_string(),
    }
}

impl FakeWrangler {
    fn new() -> Self {
        let fake = Self::default();
        fake.reply("login", ok("Successfully logged in."));
        fake.reply(
            "whoami",
            ok(r#"{"loggedIn":true,"accounts":[{"id":"acc1","name":"Me"}]}"#),
        );
        fake.reply("auth token", ok(r#"{"type":"oauth","token":"CF-TOKEN"}"#));
        fake.reply(
            "r2 bucket info",
            fail("The specified bucket does not exist."),
        );
        fake.reply("r2 bucket create", ok("Created bucket"));
        fake.reply("deploy", ok("Deployed kakitome"));
        fake.reply("logout", ok("Logged out"));
        fake
    }

    fn reply(&self, key: &str, output: Output) {
        self.replies.lock().unwrap().insert(key.to_string(), output);
    }

    fn names(&self) -> Vec<String> {
        self.calls
            .lock()
            .unwrap()
            .iter()
            .map(|(args, _)| key_of(args))
            .collect()
    }

    fn call(&self, name: &str) -> Option<(Vec<String>, Option<String>)> {
        self.calls
            .lock()
            .unwrap()
            .iter()
            .find(|(args, _)| key_of(args) == name)
            .cloned()
    }
}

fn key_of(args: &[String]) -> String {
    let words: Vec<&str> = args
        .iter()
        .take_while(|a| !a.starts_with('-'))
        .map(String::as_str)
        .collect();
    match words.as_slice() {
        ["r2", "bucket", verb, ..] => format!("r2 bucket {verb}"),
        ["auth", "token", ..] => "auth token".to_string(),
        [first, ..] => first.to_string(),
        [] => String::new(),
    }
}

impl Wrangler for FakeWrangler {
    fn run(&self, args: &[String], account: Option<&str>) -> Output {
        self.calls
            .lock()
            .unwrap()
            .push((args.to_vec(), account.map(str::to_string)));
        let key = key_of(args);
        // 更新（T-108）では秘密の値のファイルを渡さない
        if let (true, Some(i)) = (
            key == "deploy",
            args.iter().position(|a| a == "--secrets-file"),
        ) {
            let path = PathBuf::from(&args[i + 1]);
            let text = fs::read_to_string(&path).unwrap();
            #[cfg(unix)]
            let private = {
                use std::os::unix::fs::PermissionsExt;
                fs::metadata(&path).unwrap().permissions().mode() & 0o077 == 0
            };
            #[cfg(not(unix))]
            let private = true;
            *self.secrets_seen.lock().unwrap() = Some((text, private));
        }
        self.replies
            .lock()
            .unwrap()
            .get(&key)
            .cloned()
            .unwrap_or_else(|| fail("unexpected"))
    }
}

#[derive(Clone)]
struct FakeCloudflare {
    subdomain: Option<String>,
    exists: bool,
    seen: Arc<Mutex<Vec<(String, String)>>>,
}

impl FakeCloudflare {
    fn new() -> Self {
        Self {
            subdomain: Some("me".to_string()),
            exists: false,
            seen: Arc::default(),
        }
    }
}

impl Cloudflare for FakeCloudflare {
    fn subdomain(&self, token: &str, account: &str) -> Result<Option<String>, SetupError> {
        self.seen
            .lock()
            .unwrap()
            .push((token.to_string(), account.to_string()));
        Ok(self.subdomain.clone())
    }

    fn worker_exists(&self, _token: &str, _account: &str, name: &str) -> Result<bool, SetupError> {
        assert_eq!(name, "kakitome");
        Ok(self.exists)
    }
}

struct FakeHealth(bool);

impl HealthCheck for FakeHealth {
    fn health(&self, _base: &str) -> Result<Health, ServerError> {
        if self.0 {
            Ok(Health {
                app: "kakitome".to_string(),
                api: API_VERSION,
            })
        } else {
            Err(ServerError::NotKakitome)
        }
    }
}

struct Run {
    wrangler: FakeWrangler,
    cloudflare: FakeCloudflare,
    dir: PathBuf,
    setup: Setup,
}

fn prepare(name: &str, wrangler: FakeWrangler, cloudflare: FakeCloudflare, healthy: bool) -> Run {
    let dir = std::env::temp_dir().join(format!("kakitome-setup-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    let setup = Setup {
        wrangler: Box::new(wrangler.clone()),
        cloudflare: Box::new(cloudflare.clone()),
        health: Box::new(FakeHealth(healthy)),
        worker_config: dir.join("worker/wrangler.json"),
        work_dir: dir.join("work"),
        marker: dir.join("data/setup.json"),
        health_attempts: 2,
        health_wait: Duration::ZERO,
    };
    Run {
        wrangler,
        cloudflare,
        dir,
        setup,
    }
}

struct Seen {
    stages: Vec<Stage>,
    opened: Vec<String>,
    asked: Vec<Vec<Account>>,
}

fn publish(run: &Run, choice: Option<&str>) -> (Result<String, SetupError>, Seen) {
    let stages = Mutex::new(Vec::new());
    let opened = Mutex::new(Vec::new());
    let asked = Mutex::new(Vec::new());
    let result = run.setup.publish(&Hooks {
        progress: &|stage| stages.lock().unwrap().push(stage),
        choose_account: &|accounts| {
            asked.lock().unwrap().push(accounts.to_vec());
            choice.map(str::to_string)
        },
        open_browser: &|url| {
            opened.lock().unwrap().push(url.to_string());
            Ok(())
        },
    });
    (
        result,
        Seen {
            stages: stages.into_inner().unwrap(),
            opened: opened.into_inner().unwrap(),
            asked: asked.into_inner().unwrap(),
        },
    )
}

#[test]
fn ac_15_2_ログインからバケット_公開_最初の登録までを順に行い段階を知らせる() {
    let run = prepare("happy", FakeWrangler::new(), FakeCloudflare::new(), true);
    let (result, seen) = publish(&run, None);
    assert_eq!(result.unwrap(), "https://kakitome.me.workers.dev");
    assert_eq!(
        run.wrangler.names(),
        [
            "login",
            "whoami",
            "auth token",
            "r2 bucket info",
            "r2 bucket create",
            "deploy",
            "logout"
        ]
    );
    assert_eq!(
        seen.stages,
        [
            Stage::Login,
            Stage::Account,
            Stage::Subdomain,
            Stage::Bucket,
            Stage::Deploy,
            Stage::Register,
            Stage::Cleanup
        ]
    );
    // ログインは公開に要る権限だけを求める
    let (login, _) = run.wrangler.call("login").unwrap();
    assert_eq!(login[1], "--scopes");
    assert_eq!(
        &login[2..],
        LOGIN_SCOPES
            .iter()
            .map(|s| s.to_string())
            .collect::<Vec<_>>()
    );
    // アカウントの ID を付けて動かし、API にはそのトークンを使う
    let (_, account) = run.wrangler.call("deploy").unwrap();
    assert_eq!(account.as_deref(), Some("acc1"));
    assert_eq!(
        run.cloudflare.seen.lock().unwrap().as_slice(),
        [("CF-TOKEN".to_string(), "acc1".to_string())]
    );
    fs::remove_dir_all(&run.dir).unwrap();
}

#[test]
fn ac_15_3_アカウントが複数なら選ばせ_選んだアカウントに公開する() {
    let wrangler = FakeWrangler::new();
    wrangler.reply(
        "whoami",
        ok(r#"{"accounts":[{"id":"a","name":"仕事"},{"id":"b","name":"自分"}]}"#),
    );
    let run = prepare("choose", wrangler, FakeCloudflare::new(), true);
    let (result, seen) = publish(&run, Some("b"));
    assert!(result.is_ok());
    assert_eq!(seen.asked.len(), 1);
    assert_eq!(seen.asked[0][1].name, "自分");
    assert_eq!(run.wrangler.call("deploy").unwrap().1.as_deref(), Some("b"));
    fs::remove_dir_all(&run.dir).unwrap();
}

#[test]
fn ac_15_3_選ばずにやめたら止め_後片付けはする() {
    let wrangler = FakeWrangler::new();
    wrangler.reply(
        "whoami",
        ok(r#"{"accounts":[{"id":"a","name":"A"},{"id":"b","name":"B"}]}"#),
    );
    let run = prepare("cancel", wrangler, FakeCloudflare::new(), true);
    let (result, _) = publish(&run, None);
    assert_eq!(result, Err(SetupError::Cancelled));
    assert_eq!(
        run.wrangler.names().last().map(String::as_str),
        Some("logout")
    );
    assert!(run.wrangler.call("deploy").is_none());
    fs::remove_dir_all(&run.dir).unwrap();
}

#[test]
fn ac_15_4_アドレスはサブドメインから作り_rp_id_と_origins_に渡す() {
    let mut cloudflare = FakeCloudflare::new();
    cloudflare.subdomain = Some("avakeo-2".to_string());
    let run = prepare("address", FakeWrangler::new(), cloudflare, true);
    let (result, _) = publish(&run, None);
    assert_eq!(result.unwrap(), "https://kakitome.avakeo-2.workers.dev");
    let (deploy, _) = run.wrangler.call("deploy").unwrap();
    let joined = deploy.join(" ");
    assert!(
        joined.contains("--var RP_ID:kakitome.avakeo-2.workers.dev"),
        "{joined}"
    );
    assert!(
        joined.contains("--var ORIGINS:https://kakitome.avakeo-2.workers.dev"),
        "{joined}"
    );
    assert!(joined.contains("--name kakitome"), "{joined}");
    assert!(joined.contains(&format!("--config {}", run.setup.worker_config.display())));
    fs::remove_dir_all(&run.dir).unwrap();
}

#[test]
fn ac_15_5_設定トークンは乱数で作り_持ち主だけが読めるファイルで渡し_残さない() {
    let run = prepare("token", FakeWrangler::new(), FakeCloudflare::new(), true);
    let (result, seen) = publish(&run, None);
    assert!(result.is_ok());
    let (text, private) = run.wrangler.secrets_seen.lock().unwrap().clone().unwrap();
    assert!(private, "秘密の値のファイルを、ほかの人が読める");
    let json: serde_json::Value = serde_json::from_str(&text).unwrap();
    let token = json["SETUP_TOKEN"].as_str().unwrap().to_string();
    assert_eq!(token.len(), 43);
    // wrangler の引数には出さない
    for (args, _) in run.wrangler.calls.lock().unwrap().iter() {
        assert!(!args.join(" ").contains(&token));
    }
    // 最初の登録の画面には、アドレスの # より後ろで渡す（AC-15-6）
    assert_eq!(
        seen.opened,
        [format!(
            "https://kakitome.me.workers.dev/#setup-token={token}"
        )]
    );
    // 一時フォルダーごと消え、前に公開した印にもトークンは入らない
    assert!(!run.setup.work_dir.exists());
    let marker = fs::read_to_string(&run.setup.marker).unwrap();
    assert!(!marker.contains(&token));
    // 2 回目は別のトークンになる
    let run2 = prepare("token2", FakeWrangler::new(), FakeCloudflare::new(), true);
    let (_, seen2) = publish(&run2, None);
    assert_ne!(seen.opened, seen2.opened);
    fs::remove_dir_all(&run.dir).unwrap();
    fs::remove_dir_all(&run2.dir).unwrap();
}

#[test]
fn ac_15_7_同じ名前の_worker_があれば上書きせずに止める() {
    let mut cloudflare = FakeCloudflare::new();
    cloudflare.exists = true;
    let run = prepare("exists", FakeWrangler::new(), cloudflare, true);
    let (result, _) = publish(&run, None);
    assert_eq!(result, Err(SetupError::WorkerExists));
    assert!(run.wrangler.call("deploy").is_none());
    assert!(run.wrangler.call("r2 bucket create").is_none());
    assert_eq!(
        run.wrangler.names().last().map(String::as_str),
        Some("logout")
    );
    fs::remove_dir_all(&run.dir).unwrap();
}

#[test]
fn ac_15_7_前にこのアプリが同じアカウントに公開した_worker_なら続ける() {
    let mut cloudflare = FakeCloudflare::new();
    cloudflare.exists = true;
    let run = prepare("mine", FakeWrangler::new(), cloudflare, true);
    fs::create_dir_all(run.setup.marker.parent().unwrap()).unwrap();
    fs::write(
        &run.setup.marker,
        r#"{"account_id":"acc1","address":"https://kakitome.me.workers.dev"}"#,
    )
    .unwrap();
    let (result, _) = publish(&run, None);
    assert!(result.is_ok());

    // 別のアカウントの印では続けない
    fs::write(
        &run.setup.marker,
        r#"{"account_id":"other","address":"https://kakitome.me.workers.dev"}"#,
    )
    .unwrap();
    let (result, _) = publish(&run, None);
    assert_eq!(result, Err(SetupError::WorkerExists));
    fs::remove_dir_all(&run.dir).unwrap();
}

#[test]
fn ac_15_8_サブドメインがなければ止めて案内する() {
    let mut cloudflare = FakeCloudflare::new();
    cloudflare.subdomain = None;
    let run = prepare("nosub", FakeWrangler::new(), cloudflare, true);
    let (result, _) = publish(&run, None);
    assert_eq!(result, Err(SetupError::NoSubdomain));
    assert!(SetupError::NoSubdomain.to_string().contains("Subdomain"));
    fs::remove_dir_all(&run.dir).unwrap();
}

#[test]
fn ac_15_8_r2_が有効でなければ止めて案内する() {
    let wrangler = FakeWrangler::new();
    wrangler.reply(
        "r2 bucket create",
        fail("✘ [ERROR] A request to the Cloudflare API failed. Please enable R2 through the Cloudflare Dashboard. [code: 10042]"),
    );
    let run = prepare("nor2", wrangler, FakeCloudflare::new(), true);
    let (result, _) = publish(&run, None);
    assert_eq!(result, Err(SetupError::R2NotEnabled));
    assert!(SetupError::R2NotEnabled
        .to_string()
        .contains("R2 Object Storage"));
    assert!(run.wrangler.call("deploy").is_none());
    fs::remove_dir_all(&run.dir).unwrap();
}

#[test]
fn ac_15_8_作り終えたバケットは作り直さない() {
    let wrangler = FakeWrangler::new();
    wrangler.reply("r2 bucket info", ok("name: kakitome-images"));
    let run = prepare("bucket", wrangler, FakeCloudflare::new(), true);
    let (result, _) = publish(&run, None);
    assert!(result.is_ok());
    assert!(run.wrangler.call("r2 bucket create").is_none());
    fs::remove_dir_all(&run.dir).unwrap();
}

#[test]
fn ac_15_9_公開に失敗しても_ログアウトし一時フォルダーを消す() {
    let wrangler = FakeWrangler::new();
    wrangler.reply("deploy", fail("✘ [ERROR] something broke"));
    let run = prepare("deployfail", wrangler, FakeCloudflare::new(), true);
    let (result, seen) = publish(&run, None);
    assert_eq!(
        result,
        Err(SetupError::Command("✘ [ERROR] something broke".to_string()))
    );
    assert_eq!(
        run.wrangler.names().last().map(String::as_str),
        Some("logout")
    );
    assert_eq!(seen.stages.last(), Some(&Stage::Cleanup));
    assert!(!run.setup.work_dir.exists());
    assert!(seen.opened.is_empty());
    fs::remove_dir_all(&run.dir).unwrap();
}

#[test]
fn ac_15_9_ログインに失敗しても後片付けをする() {
    let wrangler = FakeWrangler::new();
    wrangler.reply("login", fail("Timed out waiting for authorization code"));
    let run = prepare("loginfail", wrangler, FakeCloudflare::new(), true);
    let (result, _) = publish(&run, None);
    assert!(matches!(result, Err(SetupError::Login(_))));
    assert_eq!(run.wrangler.names(), ["login", "logout"]);
    fs::remove_dir_all(&run.dir).unwrap();
}

#[test]
fn 公開したサーバーが応答しなければ最初の登録を開かずに止める() {
    let run = prepare(
        "notready",
        FakeWrangler::new(),
        FakeCloudflare::new(),
        false,
    );
    let (result, seen) = publish(&run, None);
    assert_eq!(result, Err(SetupError::NotReady));
    assert!(seen.opened.is_empty());
    fs::remove_dir_all(&run.dir).unwrap();
}

fn update(run: &Run) -> (Result<String, SetupError>, Seen) {
    let stages = Mutex::new(Vec::new());
    let opened = Mutex::new(Vec::new());
    let result = run.setup.update(&Hooks {
        progress: &|stage| stages.lock().unwrap().push(stage),
        choose_account: &|_| None,
        open_browser: &|url| {
            opened.lock().unwrap().push(url.to_string());
            Ok(())
        },
    });
    (
        result,
        Seen {
            stages: stages.into_inner().unwrap(),
            opened: opened.into_inner().unwrap(),
            asked: Vec::new(),
        },
    )
}

#[test]
fn t_108_更新では設定トークンを入れ直さず_最初の登録も開かない() {
    let mut cloudflare = FakeCloudflare::new();
    cloudflare.exists = true;
    let run = prepare("update", FakeWrangler::new(), cloudflare, true);
    fs::create_dir_all(run.setup.marker.parent().unwrap()).unwrap();
    fs::write(
        &run.setup.marker,
        r#"{"account_id":"acc1","address":"https://kakitome.me.workers.dev"}"#,
    )
    .unwrap();
    let (result, seen) = update(&run);
    assert_eq!(result.unwrap(), "https://kakitome.me.workers.dev");
    let (deploy, _) = run.wrangler.call("deploy").unwrap();
    // 新しい設定トークンを入れると、登録し直しでパスキーが消せてしまう（AC-8-7）
    assert!(!deploy.iter().any(|a| a == "--secrets-file"));
    assert!(seen.opened.is_empty());
    assert!(!seen.stages.contains(&Stage::Register));
    assert_eq!(seen.stages.last(), Some(&Stage::Cleanup));
    assert_eq!(
        run.wrangler.names().last().map(String::as_str),
        Some("logout")
    );
    fs::remove_dir_all(&run.dir).unwrap();
}

#[test]
fn t_108_手で公開した_worker_は更新しない() {
    let mut cloudflare = FakeCloudflare::new();
    cloudflare.exists = true;
    let run = prepare("update-manual", FakeWrangler::new(), cloudflare, true);
    let (result, _) = update(&run);
    assert_eq!(result, Err(SetupError::WorkerExists));
    assert!(run.wrangler.call("deploy").is_none());
    fs::remove_dir_all(&run.dir).unwrap();
}

#[test]
fn t_108_版が同じなら更新は要らない() {
    let dir = std::env::temp_dir().join(format!("kakitome-need-same-{}", std::process::id()));
    assert_eq!(
        update_need(
            API_VERSION,
            &dir.join("setup.json"),
            "https://a.b.workers.dev"
        ),
        UpdateNeed::None
    );
}

#[test]
fn t_108_サーバーが古く_アプリが公開したなら_アプリから更新する() {
    let dir = std::env::temp_dir().join(format!("kakitome-need-app-{}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    let marker = dir.join("setup.json");
    fs::write(
        &marker,
        r#"{"account_id":"acc1","address":"https://kakitome.me.workers.dev"}"#,
    )
    .unwrap();
    assert_eq!(
        update_need(API_VERSION - 1, &marker, "https://kakitome.me.workers.dev"),
        UpdateNeed::Update
    );
    // 別のアドレスなら、手で公開したもの
    assert_eq!(
        update_need(API_VERSION - 1, &marker, "https://other.me.workers.dev"),
        UpdateNeed::Manual
    );
    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn t_108_印がなければ手で更新し_サーバーが新しければアプリを更新する() {
    let missing = std::env::temp_dir().join("kakitome-need-none/setup.json");
    assert_eq!(
        update_need(API_VERSION - 1, &missing, "https://a.b.workers.dev"),
        UpdateNeed::Manual
    );
    assert_eq!(
        update_need(API_VERSION + 1, &missing, "https://a.b.workers.dev"),
        UpdateNeed::App
    );
}
