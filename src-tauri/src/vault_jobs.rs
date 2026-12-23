//! A job is scoped to a Vault token and its current state, never to a raw path.
use super::*;
use rusqlite::OptionalExtension;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Action {
    Restore,
    Erase,
    Forget,
    Cancel,
}
impl Action {
    fn name(self) -> &'static str {
        match self {
            Self::Restore => "restore",
            Self::Erase => "erase",
            Self::Forget => "forget",
            Self::Cancel => "cancel",
        }
    }
    fn parse(name: &str) -> Result<Self> {
        match name {
            "restore" => Ok(Self::Restore),
            "erase" => Ok(Self::Erase),
            "forget" => Ok(Self::Forget),
            _ => Err("Lịch không hợp lệ.".into()),
        }
    }
}

pub(super) fn execute(
    db: &Connection,
    root: &Path,
    token: &str,
    action: Action,
    days: u32,
    t: &Transfer,
) -> Result<()> {
    if days > 3650 {
        return Err("Hãy chọn từ 1 đến 3.650 ngày.".into());
    }
    let e = db
        .query_row(&format!("{ENTRY} WHERE v.token=?"), [token], entry)
        .map_err(err)?;
    if action == Action::Cancel {
        db.execute("DELETE FROM vault_jobs WHERE token=?", [token])
            .map_err(err)?;
        return Ok(());
    }
    let required = if action == Action::Forget {
        "restored"
    } else {
        "archived"
    };
    if e.state != required {
        return Err(
            "Trạng thái tệp đã đổi hoặc giao dịch chưa hoàn tất. Hãy kiểm tra cả hai vị trí."
                .into(),
        );
    }
    if action != Action::Forget && root.as_os_str().is_empty() {
        return Err("Hãy chọn ổ Vault trong Cài đặt.".into());
    }
    if days > 0 {
        let due = rules::now() + i64::from(days) * 86400;
        db.execute(
            "INSERT OR REPLACE INTO vault_jobs(token,job,due) VALUES(?,?,?)",
            params![token, action.name(), due],
        )
        .map_err(err)?;
        return Ok(());
    }
    match action {
        Action::Forget => {
            // Deleting history never opens the original or its parent.
            db.execute(
                "DELETE FROM vault WHERE token=? AND state='restored'",
                [token],
            )
            .map_err(err)?;
        }
        Action::Restore => {
            let p = plan(db, root, None, token)?;
            run(db, root, &p, t)?;
        }
        Action::Erase => {
            t.phase(0);
            if io::volume(root)?.1 != e.volumes[1] {
                return Err("Ổ Vault đã thay đổi. Không xóa bản lưu.".into());
            }
            let (_, stored) = paths(root, &e.original, token)?;
            if stored.to_str() != Some(e.stored.as_str()) {
                return Err("Sai vị trí bản lưu.".into());
            }
            let guards = pins(&stored)?;
            not_in_use(&stored)?;
            let file = io::open(&stored, GENERIC_READ | DELETE, 0)?;
            let stamp = io::fingerprint(&file)?;
            t.phase(2);
            if io::digest(&file, &stored, &t.bytes)? != e.digest || stamp != io::fingerprint(&file)?
            {
                return Err(DAMAGED.into());
            }
            t.phase(4);
            // Only the verified handle in this token's directory can be retired.
            // A crash between operations must never re-arm a destructive job.
            db.execute_batch("PRAGMA synchronous=FULL;").map_err(err)?;
            db.execute("DELETE FROM vault_jobs WHERE token=?", [token])
                .map_err(err)?;
            io::retire(&file)?;
            drop(file);
            db.execute(
                "DELETE FROM vault WHERE token=? AND state='archived'",
                [token],
            )
            .map_err(err)?;
            drop(guards);
            if let Some(dir) = stored.parent() {
                let _ = fs::remove_dir(win::extended(dir));
            }
        }
        Action::Cancel => unreachable!(),
    }
    Ok(())
}

#[derive(Serialize, Debug)]
pub struct Outcome {
    token: String,
    pub(super) error: Option<String>,
}
pub(super) fn due(db: &Connection, root: &Path, t: &Transfer, now: i64) -> Result<Option<Outcome>> {
    let job=db.query_row("SELECT token,job FROM vault_jobs WHERE due<=? AND failure IS NULL ORDER BY due,rowid LIMIT 1",[now],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?))).optional().map_err(err)?;
    let Some((token, name)) = job else {
        return Ok(None);
    };
    let result = Action::parse(&name).and_then(|a| execute(db, root, &token, a, 0, t));
    if let Err(e) = &result {
        db.execute(
            "UPDATE vault_jobs SET failure=? WHERE token=?",
            params![e, token],
        )
        .map_err(err)?;
    }
    Ok(Some(Outcome {
        token,
        error: result.err(),
    }))
}
#[tauri::command]
pub async fn vault_action(
    s: App<'_>,
    tokens: Vec<String>,
    action: Action,
    days: u32,
) -> Result<Vec<Outcome>> {
    let (path, t, job) = (s.path.clone(), s.transfer.clone(), s.job.clone());
    tauri::async_runtime::spawn_blocking(move || {
        let _lock = t.gate.try_lock().map_err(|_| BUSY.to_string())?;
        if job.active() {
            return Err("Hãy chờ quét xong.".into());
        }
        let db = db::open(&path).map_err(err)?;
        let root = crate::setup::root(&db)?.unwrap_or_default();
        let mut outcomes = Vec::new();
        for token in tokens {
            let error = execute(&db, &root, &token, action, days, &t).err();
            outcomes.push(Outcome { token, error })
        }
        Ok(outcomes)
    })
    .await
    .map_err(|_| "Thao tác Vault bị gián đoạn.")?
}
#[tauri::command]
pub async fn vault_due(s: App<'_>) -> Result<Option<Outcome>> {
    let (path, t, job) = (s.path.clone(), s.transfer.clone(), s.job.clone());
    tauri::async_runtime::spawn_blocking(move || {
        let Ok(_guard) = t.gate.try_lock() else {
            return Ok(None);
        };
        if job.active() {
            return Ok(None);
        }
        let db = db::open(&path).map_err(err)?;
        due(
            &db,
            &crate::setup::root(&db)?.unwrap_or_default(),
            &t,
            rules::now(),
        )
    })
    .await
    .map_err(|_| "Lỗi xử lý lịch Vault.")?
}
