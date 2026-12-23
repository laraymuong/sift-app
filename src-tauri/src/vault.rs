use crate::{
    db, err, platform as win,
    rules::{self, Item},
    vault_io::{self as io, Result},
    App,
};
use rusqlite::{params, Connection, Row};
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, AtomicU8, Ordering::Relaxed},
        Arc, Mutex,
    },
};
use uuid::Uuid;
use windows_sys::Win32::{
    Foundation::{GENERIC_READ, GENERIC_WRITE},
    Storage::FileSystem::{DELETE, FILE_SHARE_READ},
};
#[path = "vault_jobs.rs"]
pub mod jobs;
const CONFLICT:&str="Đường dẫn cũ đã có tệp khác. Hãy đổi tên hoặc di chuyển tệp đó trước khi hoàn lại. Sift không ghi đè.";
const CHANGED: &str = "Tệp đã thay đổi. Hãy quét lại trước khi Archive.";
const DAMAGED: &str =
    "Dữ liệu Vault không khớp bản đã lưu. Sift đã dừng và giữ nguyên bản trong Vault.";
const PROTECTED: &str = "Không Archive tệp hệ thống, tệp ứng dụng hoặc tệp đang bị chặn.";
const BUSY: &str = "Đang chuyển tệp. Hãy chờ thao tác hiện tại kết thúc.";
#[derive(Default)]
pub struct Transfer {
    pub gate: Mutex<()>,
    phase: AtomicU8,
    bytes: AtomicU64,
}
impl Transfer {
    pub fn busy(&self) -> bool {
        self.gate.try_lock().is_err()
    }
    fn phase(&self, n: u8) {
        self.bytes.store(0, Relaxed);
        self.phase.store(n, Relaxed);
    }
}
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct Plan {
    token: String,
    item: Option<i64>,
    original: String,
    stored: String,
    name: String,
    size: i64,
    stamp: String,
    volumes: [u32; 2],
    available: u64,
}
#[derive(Serialize, Clone, Debug)]
pub struct Entry {
    token: String,
    original: String,
    stored: String,
    size: i64,
    ts: i64,
    state: String,
    updated: i64,
    job: Option<String>,
    due: Option<i64>,
    failure: Option<String>,
    #[serde(skip)]
    digest: String,
    #[serde(skip)]
    volumes: [u32; 2],
}
fn entry(row: &Row) -> rusqlite::Result<Entry> {
    Ok(Entry {
        token: row.get(0)?,
        original: row.get(1)?,
        stored: row.get(2)?,
        size: row.get(3)?,
        ts: row.get(4)?,
        state: row.get(5)?,
        updated: row.get(6)?,
        digest: row.get(7)?,
        volumes: [row.get(8)?, row.get(9)?],
        job: row.get(10)?,
        due: row.get(11)?,
        failure: row.get(12)?,
    })
}
pub fn init(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS vault(
      token TEXT PRIMARY KEY, original TEXT NOT NULL, stored TEXT NOT NULL, size INTEGER NOT NULL,
      ts INTEGER NOT NULL, state TEXT NOT NULL,updated INTEGER NOT NULL,digest TEXT NOT NULL,
      original_serial INTEGER NOT NULL, vault_serial INTEGER NOT NULL);
      CREATE UNIQUE INDEX IF NOT EXISTS in_vault ON vault(original COLLATE NOCASE) WHERE state <> 'restored';
      CREATE TABLE IF NOT EXISTS vault_jobs(token TEXT PRIMARY KEY REFERENCES vault(token) ON DELETE CASCADE,
        job TEXT NOT NULL, due INTEGER NOT NULL, failure TEXT);
      CREATE TRIGGER IF NOT EXISTS cancel_on_state AFTER UPDATE OF state ON vault
        WHEN OLD.state <> NEW.state BEGIN DELETE FROM vault_jobs WHERE token=NEW.token; END;")
}
const ENTRY: &str="SELECT v.token,original,stored,size,ts,state,updated,digest,original_serial,vault_serial,j.job,j.due,j.failure FROM vault v LEFT JOIN vault_jobs j ON v.token=j.token";
fn list(db: &Connection) -> Result<Vec<Entry>> {
    let mut stmt = db
        .prepare(&format!("{ENTRY} ORDER BY updated DESC,v.rowid DESC"))
        .map_err(err)?;
    let rows = stmt.query_map([], entry).map_err(err)?;
    rows.collect::<rusqlite::Result<Vec<_>>>().map_err(err)
}
fn get(db: &Connection, key: &str) -> Result<Entry> {
    db.query_row(
        &format!("{ENTRY} WHERE v.token=? AND state<>'restored'"),
        [key],
        entry,
    )
    .map_err(err)
}
fn exists(path: &Path) -> Result<bool> {
    match fs::symlink_metadata(win::extended(path)) {
        Ok(_) => Ok(true),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(_) => Err("Không thể xác minh vị trí tệp. Kiểm tra ổ đĩa và quyền truy cập.".into()),
    }
}
fn state(db: &Connection, token: &str, next: &str) -> Result<()> {
    let n = db
        .execute(
            "UPDATE vault SET state=?,updated=? WHERE token=?",
            params![next, rules::now(), token],
        )
        .map_err(err)?;
    if n != 1 {
        return Err("Không thể cập nhật sổ Vault.".into());
    }
    Ok(())
}
// Interrupted transfers never remove a file automatically. A committed journal
// entry exists before either original is retired.
fn recover(db: &Connection, root: &Path) -> Result<()> {
    let Ok((_, vault_serial)) = io::volume(root) else {
        return Ok(());
    };
    for e in list(db)?
        .iter()
        .filter(|e| matches!(e.state.as_str(), "prepared" | "returning" | "both"))
    {
        let Ok((orig, vault)) = paths(root, &e.original, &e.token) else {
            continue;
        };
        if vault_serial != e.volumes[1] || io::volume(&orig).map(|v| v.1) != Ok(e.volumes[0]) {
            continue;
        }
        let (Ok(_p), Ok(_v)) = (win::ancestors(&orig), win::ancestors(&vault)) else {
            continue;
        };
        match (exists(&orig), exists(&vault)) {
            (Ok(false), Ok(true)) => state(db, &e.token, "archived")?,
            (Ok(true), Ok(true)) if e.state != "both" => state(db, &e.token, "both")?,
            (Ok(true), Ok(false)) if e.state == "returning" => state(db, &e.token, "restored")?,
            (Ok(true), Ok(false)) if e.state == "prepared" => {
                db.execute(
                    "DELETE FROM vault WHERE token=? AND state='prepared'",
                    [&e.token],
                )
                .map_err(err)?;
            }
            _ => {}
        }
    }
    Ok(())
}

fn paths(root: &Path, original: &str, token: &str) -> Result<(PathBuf, PathBuf)> {
    if token.len() != 32 || !token.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err("Mã Vault không hợp lệ.".into());
    }
    let p = win::normalized(original)?;
    let leaf = p.file_name().ok_or("Thiếu tên tệp.")?;
    let stored = root.join(token).join(leaf);
    if p.starts_with(root) {
        return Err("Không thể chuyển chính Vault.".into());
    }
    Ok((p, stored))
}
pub(crate) fn eligible(i: &Item, root: &Path) -> Result<()> {
    let path = i.path.to_lowercase();
    if root.file_name().is_some_and(|v| v == "Sift Vault")
        && root
            .parent()
            .is_some_and(|p| path.starts_with(&p.to_string_lossy().to_lowercase()))
    {
        return Err("Tệp đã ở trên ổ Vault. Chuyển tệp sẽ không giải phóng ổ này.".into());
    }
    if i.dir
        || !i.issue.is_empty()
        || i.tag == "blocked"
        || i.kind == "system"
        || rules::model_blob(&i.path)
        || matches!(
            i.why.as_str(),
            "protected" | "installed" | "readonly" | "appdata" | "hardlink"
        )
        || path.split('\\').any(|s| {
            matches!(
                s,
                "windows"
                    | "program files"
                    | "program files (x86)"
                    | "programdata"
                    | "appdata"
                    | ".git"
                    | ".ssh"
                    | "node_modules"
                    | "system volume information"
                    | "$recycle.bin"
                    | "recovery"
                    | "boot"
                    | "efi"
                    | "windowsapps"
                    | "windows.old"
            )
        })
        || matches!(
            i.name.to_lowercase().as_str(),
            "pagefile.sys" | "swapfile.sys" | "hiberfil.sys" | "ntuser.dat" | "bootmgr"
        )
    {
        return Err(PROTECTED.into());
    }
    Ok(())
}
fn not_in_use(path: &Path) -> Result<()> {
    let processes = win::using_processes(path.to_str().ok_or("Đường dẫn không hợp lệ.")?)?;
    if !processes.is_empty() {
        return Err(format!(
            "Hãy đóng ứng dụng đang dùng tệp trước khi chuyển. {}",
            processes.join(", ")
        ));
    }
    Ok(())
}
fn pins(p: &Path) -> Result<Vec<File>> {
    win::ancestors(p).map_err(|_| {
        "Thư mục gốc không còn tồn tại, bị chặn hoặc có liên kết. Hãy kiểm tra lại vị trí.".into()
    })
}
fn plan(db: &Connection, root: &Path, item: Option<i64>, token: &str) -> Result<Plan> {
    let (original, size, mtime, expected) = if let Some(id) = item {
        let i = db::get(db, id).map_err(err)?;
        eligible(&i, root)?;
        let already:bool=db.query_row("SELECT EXISTS(SELECT 1 FROM vault WHERE original=? COLLATE NOCASE AND state<>'restored')",[&i.path],|r|r.get(0)).map_err(err)?;
        if already {
            return Err("Vị trí này đã có bản trong Vault. Kiểm tra trang Vault trước.".into());
        }
        (i.path, i.size, Some(i.modified), None)
    } else {
        let e = get(db, token)?;
        (e.original, e.size, None, Some(e.volumes))
    };
    let (orig, stored) = paths(root, &original, token)?;
    let (disk_free, vault_serial) = io::volume(root)?;
    let (original_free, original_serial) = io::volume(&orig)?;
    let volumes = [original_serial, vault_serial];
    if expected.is_some_and(|saved| saved != volumes) {
        return Err(
            "Ổ đĩa hiện tại khác với ổ đã lưu trong Vault. Hãy kết nối đúng ổ và thử lại.".into(),
        );
    }
    let name = orig.file_name().unwrap().to_string_lossy().into_owned();
    let _parents = pins(&orig)?;
    let _vault;
    let source = if item.is_some() {
        if exists(root)? {
            let _guard = win::guard_dir(root)
                .map_err(|_| "Thư mục Vault không an toàn hoặc không thể truy cập.")?;
        }
        &orig
    } else {
        if exists(&orig)? {
            return Err(CONFLICT.into());
        }
        _vault = pins(&stored)?;
        &stored
    };
    let available = if item.is_some() {
        disk_free
    } else {
        original_free
    };
    if size < 0 || available < (size as u64).saturating_add(1024 * 1024) {
        return Err("Ổ đích không đủ dung lượng trống để chuyển tệp.".into());
    }
    not_in_use(source)?;
    let file = io::open(source, GENERIC_READ | DELETE, 0)?;
    let stamp = io::fingerprint(&file)?;
    let meta = file.metadata().map_err(|_| "Không đọc được tệp.")?;
    if meta.len() != size as u64 || mtime.is_some_and(|m| m != rules::modified(&meta)) {
        return Err(if item.is_some() { CHANGED } else { DAMAGED }.into());
    }
    if item.is_some() {
        // The Temp rule probes DELETE access itself.
        drop(file);
        let mut live = Item::new(&orig, false);
        rules::Rules::new().classify(&mut live, &orig, &meta);
        eligible(&live, root)?;
    }
    Ok(Plan {
        token: token.to_string(),
        item,
        original,
        stored: stored.display().to_string(),
        name,
        size,
        stamp,
        volumes,
        available,
    })
}
struct Staging {
    file: File,
    published: bool,
}
impl Drop for Staging {
    fn drop(&mut self) {
        // Only clean our own unpublished temporary output, by its handle.
        if !self.published {
            let _ = io::retire(&self.file);
        }
    }
}
fn run(db: &Connection, root: &Path, preview: &Plan, t: &Transfer) -> Result<()> {
    t.phase(0);
    let mut validated = plan(db, root, preview.item, &preview.token)?;
    validated.available = preview.available; // live free space was checked in plan
    if &validated != preview {
        return Err(CHANGED.into());
    }
    let archive = preview.item.is_some();
    let (original, stored) = paths(root, &validated.original, &validated.token)?;
    let (src, dst) = if archive {
        (&original, &stored)
    } else {
        (&stored, &original)
    };
    let _orig = pins(&original)?;
    let _root = pins(root)?;
    if archive && !exists(root)? {
        io::private_dir(root)?
    }
    let _root_pin = win::guard_dir(root).map_err(|_| "Không thể xác minh thư mục Vault.")?;
    let dir = stored.parent().unwrap();
    if archive {
        io::private_dir(dir)?
    }
    let _slot = win::guard_dir(dir).map_err(|_| "Không thể mở thư mục chứa bản lưu.")?;
    if exists(dst)? {
        return Err(CONFLICT.into());
    }
    let tmp = dst.with_file_name(format!(".sift-{}.part", Uuid::new_v4().simple()));
    // Prevent writes, renames and deletion during CopyFileEx. Reacquire
    // exclusive DELETE access to the same file identity before verification.
    let lock = io::open(src, GENERIC_READ, FILE_SHARE_READ)?;
    if io::fingerprint(&lock)? != validated.stamp {
        return Err(CHANGED.into());
    }
    t.phase(1);
    io::copy(src, &tmp, &t.bytes)?;
    let mut stage = Staging {
        file: io::open(&tmp, GENERIC_READ | GENERIC_WRITE | DELETE, 0)?,
        published: false,
    };
    io::fingerprint(&stage.file)?;
    stage
        .file
        .sync_all()
        .map_err(|_| "Không đồng bộ được bản sao xuống ổ đĩa.")?;
    drop(lock);
    let source = io::open(src, GENERIC_READ | DELETE, 0)?;
    if io::fingerprint(&source)? != validated.stamp {
        return Err(CHANGED.into());
    }
    t.phase(2);
    let digest = io::digest(&source, src, &t.bytes)?;
    if !archive && get(db, &preview.token)?.digest != digest {
        return Err(DAMAGED.into());
    }
    t.phase(3);
    if io::digest(&stage.file, &tmp, &t.bytes)? != digest
        || io::fingerprint(&source)? != validated.stamp
    {
        return Err("Bản sao không khớp dữ liệu nguồn. Tệp nguồn được giữ nguyên.".into());
    }
    t.phase(4);
    // FULL sync on this connection so both paths and a digest survive a crash,
    // independent of scan history. Never retire either side before this commit.
    db.execute_batch("PRAGMA synchronous=FULL;").map_err(err)?;
    if archive {
        let ts = rules::now();
        db.execute("INSERT INTO vault(token,original,stored,size,ts,state,updated,digest,original_serial,vault_serial) VALUES(?,?,?,?,?,'prepared',?,?,?,?)",
            params![preview.token,preview.original,preview.stored,preview.size,ts,ts,digest,preview.volumes[0],preview.volumes[1]]).map_err(err)?;
    } else {
        state(db, &preview.token, "returning")?
    }
    io::publish(&stage.file, dst)?;
    stage.published = true;
    stage
        .file
        .sync_all()
        .map_err(|_| "Không đồng bộ được tệp đích. Sift giữ lại cả hai bản.")?;
    io::retire(&source)?;
    drop(source);
    state(
        db,
        &preview.token,
        if archive { "archived" } else { "restored" },
    )?;
    if !archive {
        drop(_slot);
        let _ = fs::remove_dir(win::extended(dir));
    }
    Ok(())
}

#[tauri::command]
pub async fn vault_entries(s: App<'_>) -> Result<Vec<Entry>> {
    let db = s.db()?;
    if let Ok(_guard) = s.transfer.gate.try_lock() {
        if let Some(root) = crate::setup::root(&db)? {
            recover(&db, &root)?
        }
    }
    list(&db)
}
#[tauri::command]
pub async fn vault_preview(s: App<'_>, item: Option<i64>, token: Option<String>) -> Result<Plan> {
    let db = s.db()?;
    let key = if item.is_some() {
        Uuid::new_v4().simple().to_string()
    } else {
        token.ok_or("Thiếu mã bản lưu.")?
    };
    let _guard = s.transfer.gate.try_lock().map_err(|_| BUSY)?;
    if s.job.active() {
        return Err("Hãy chờ quét xong trước khi chuyển tệp.".into());
    }
    plan(
        &db,
        &crate::setup::checked(&db, item.is_some())?,
        item,
        &key,
    )
}
#[tauri::command]
pub async fn vault_move(s: App<'_>, preview: Plan) -> Result<()> {
    let t: Arc<Transfer> = s.transfer.clone();
    let job = s.job.clone();
    let path = s.path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = t.gate.try_lock().map_err(|_| BUSY)?;
        if job.active() {
            return Err("Hãy chờ quét xong trước khi chuyển tệp.".into());
        }
        let db = db::open(&path).map_err(err)?;
        run(
            &db,
            &crate::setup::checked(&db, preview.item.is_some())?,
            &preview,
            &t,
        )
    })
    .await
    .map_err(|_| "Thao tác bị gián đoạn. Hãy kiểm tra Vault.")?
}
#[tauri::command]
pub fn vault_progress(s: App<'_>) -> (u8, u64) {
    (
        s.transfer.phase.load(Relaxed),
        s.transfer.bytes.load(Relaxed),
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::{tempdir, TempDir};
    struct Fixture {
        // Drop the open SQLite handle before TempDir cleans up on Windows.
        db: Connection,
        _data: TempDir,
        _dest: TempDir,
        root: PathBuf,
        file: PathBuf,
        id: i64,
    }
    const DATA: &[u8] = b"Sift - round trip data";
    impl Fixture {
        fn new(cross: bool) -> Self {
            let data = tempfile::tempdir_in(std::env::current_dir().unwrap()).unwrap();
            let dest = if cross {
                tempfile::Builder::new()
                    .prefix("Sift-test-")
                    .tempdir_in(r"F:\")
                    .unwrap()
            } else {
                tempdir().unwrap()
            };
            let root = dest.path().join("Vault");
            let file = data.path().join("Báo cáo 資料.txt");
            fs::write(&file, DATA).unwrap();
            let path = data.path().join("history.sqlite");
            db::init(&path).unwrap();
            let db = db::open(&path).unwrap();
            let scan = db::create(&db, &[], &[]).unwrap();
            let mut i = Item::new(&file, false);
            i.size = DATA.len() as i64;
            i.modified = rules::modified(&fs::metadata(&file).unwrap());
            i.kind = "document".into();
            db::store(&db, scan, &i).unwrap();
            let id = db.last_insert_rowid();
            Self {
                _data: data,
                _dest: dest,
                root,
                file,
                db,
                id,
            }
        }
        fn archive(&self) -> Plan {
            let p = plan(
                &self.db,
                &self.root,
                Some(self.id),
                &Uuid::new_v4().simple().to_string(),
            )
            .unwrap();
            run(&self.db, &self.root, &p, &Transfer::default()).unwrap();
            assert!(!self.file.exists());
            assert_eq!(fs::read(&p.stored).unwrap(), DATA);
            p
        }
    }
    fn roundtrip(cross: bool) {
        let f = Fixture::new(cross);
        let stream = format!("{}:Zone.Identifier", f.file.display());
        let mark = b"[ZoneTransfer]\r\nZoneId=3\r\n";
        fs::write(&stream, mark).unwrap();
        f.db.execute(
            "UPDATE items SET modified=?",
            [rules::modified(&fs::metadata(&f.file).unwrap())],
        )
        .unwrap();
        let p = f.archive();
        assert_eq!(
            fs::read(format!("{}:Zone.Identifier", p.stored)).unwrap(),
            mark
        );
        f.db.execute("DELETE FROM scans", []).unwrap();
        let back = plan(&f.db, &f.root, None, &p.token).unwrap();
        run(&f.db, &f.root, &back, &Transfer::default()).unwrap();
        assert_eq!(fs::read(&f.file).unwrap(), DATA);
        assert_eq!(fs::read(stream).unwrap(), mark);
        assert!(!Path::new(&p.stored).exists());
        assert_eq!(list(&f.db).unwrap()[0].state, "restored");
    }
    #[test]
    fn archive_restore() {
        roundtrip(false)
    }
    #[test]
    #[ignore = "Run explicitly to use a temporary folder on F:"]
    fn across_f() {
        roundtrip(true)
    }
    #[test]
    fn recovery_and_replaced_drive() {
        let f = Fixture::new(false);
        let p = f.archive();
        state(&f.db, &p.token, "prepared").unwrap();
        recover(&f.db, &f.root).unwrap();
        assert_eq!(get(&f.db, &p.token).unwrap().state, "archived");
        state(&f.db, &p.token, "returning").unwrap();
        fs::write(&f.file, b"new file").unwrap();
        recover(&f.db, &f.root).unwrap();
        assert_eq!(get(&f.db, &p.token).unwrap().state, "both");
        assert_eq!(fs::read(&f.file).unwrap(), b"new file");
        f.db.execute("UPDATE vault SET original_serial=?", [p.volumes[0] ^ 1])
            .unwrap();
        assert!(plan(&f.db, &f.root, None, &p.token)
            .unwrap_err()
            .contains("khác"));
        assert_eq!(fs::read(&p.stored).unwrap(), DATA);
    }
    #[test]
    fn restore_refuses_conflict() {
        let f = Fixture::new(false);
        let p = f.archive();
        let back = plan(&f.db, &f.root, None, &p.token).unwrap();
        fs::write(&f.file, "other contents").unwrap();
        assert_eq!(
            run(&f.db, &f.root, &back, &Transfer::default()).unwrap_err(),
            CONFLICT
        );
        assert_eq!(fs::read(&f.file).unwrap(), b"other contents");
        assert_eq!(fs::read(&p.stored).unwrap(), DATA);
    }
    #[test]
    fn restore_rejects_corruption() {
        let f = Fixture::new(false);
        let p = f.archive();
        fs::write(&p.stored, vec![b'x'; DATA.len()]).unwrap();
        let back = plan(&f.db, &f.root, None, &p.token).unwrap();
        assert_eq!(
            run(&f.db, &f.root, &back, &Transfer::default()).unwrap_err(),
            DAMAGED
        );
        assert!(!f.file.exists());
        assert!(Path::new(&p.stored).exists());
    }
    #[test]
    fn stale_preview_and_tamper() {
        let f = Fixture::new(false);
        let mut p = plan(
            &f.db,
            &f.root,
            Some(f.id),
            &Uuid::new_v4().simple().to_string(),
        )
        .unwrap();
        let saved = p.stored.clone();
        p.stored = "C:\\unexpected.txt".into();
        assert!(run(&f.db, &f.root, &p, &Transfer::default()).is_err());
        p.stored = saved;
        fs::write(&f.file, "changed after preview").unwrap();
        assert!(run(&f.db, &f.root, &p, &Transfer::default()).is_err());
        assert_eq!(fs::read(&f.file).unwrap(), b"changed after preview");
        assert!(!f.root.exists());
    }
    #[test]
    fn schedule_restore_and_forget_never_touch_restored_file() {
        use jobs::{due, execute, Action};
        let f = Fixture::new(false);
        let p = f.archive();
        let t = Transfer::default();
        let apply = |a, d| execute(&f.db, &f.root, &p.token, a, d, &t);
        assert!(apply(Action::Forget, 0).is_err());
        apply(Action::Erase, 7).unwrap();
        let future = rules::now() + 31 * 86400;
        assert!(due(&f.db, &f.root, &t, rules::now()).unwrap().is_none());
        apply(Action::Cancel, 0).unwrap();
        assert!(due(&f.db, &f.root, &t, future).unwrap().is_none());
        apply(Action::Restore, 30).unwrap();
        let reopened = db::open(&f._data.path().join("history.sqlite")).unwrap();
        assert!(due(&reopened, &f.root, &t, future)
            .unwrap()
            .unwrap()
            .error
            .is_none());
        assert!(apply(Action::Erase, 0).is_err());
        assert!(apply(Action::Forget, 3651).is_err());
        apply(Action::Forget, 13).unwrap();
        assert!(due(&f.db, &f.root, &t, future)
            .unwrap()
            .unwrap()
            .error
            .is_none());
        assert!(list(&f.db).unwrap().is_empty());
        assert_eq!(fs::read(&f.file).unwrap(), DATA);
    }
    #[test]
    fn scheduled_erase_validates_copies_and_isolates_original() {
        use jobs::{due, execute, Action};
        let f = Fixture::new(false);
        let p = f.archive();
        let t = Transfer::default();
        fs::write(&p.stored, b"modified").unwrap();
        fs::write(&f.file, b"independent").unwrap();
        execute(&f.db, &f.root, &p.token, Action::Erase, 1, &t).unwrap();
        let future = rules::now() + 2 * 86400;
        assert!(due(&f.db, &f.root, &t, future)
            .unwrap()
            .unwrap()
            .error
            .is_some());
        assert!(get(&f.db, &p.token).unwrap().failure.is_some());
        assert!(due(&f.db, &f.root, &t, future).unwrap().is_none());
        assert_eq!(fs::read(&p.stored).unwrap(), b"modified");
        fs::write(&p.stored, DATA).unwrap();
        execute(&f.db, &f.root, &p.token, Action::Erase, 0, &t).unwrap();
        assert!(!Path::new(&p.stored).exists());
        assert_eq!(fs::read(&f.file).unwrap(), b"independent");
        assert!(list(&f.db).unwrap().is_empty());
    }
    #[test]
    fn linked_or_busy_source_is_untouched() {
        let f = Fixture::new(false);
        let token = Uuid::new_v4().simple().to_string();
        let held = io::open(&f.file, GENERIC_READ, 0).unwrap();
        assert!(plan(&f.db, &f.root, Some(f.id), &token).is_err());
        drop(held);
        let alias = f.file.with_file_name("second-link.txt");
        fs::hard_link(&f.file, &alias).unwrap();
        assert!(plan(&f.db, &f.root, Some(f.id), &token).is_err());
        assert_eq!(fs::read(&alias).unwrap(), DATA);
        assert_eq!(fs::read(&f.file).unwrap(), DATA);
        assert!(!f.root.exists());
    }
    #[test]
    fn blocked_types() {
        for path in [
            r"C:\Windows\test.txt",
            r"C:\Program Files\Software\data.txt",
            r"C:\Users\Example\AppData\foo",
            r"F:\Old.txt",
        ] {
            assert!(eligible(
                &Item::new(Path::new(path), false),
                Path::new(r"F:\Sift Vault")
            )
            .is_err())
        }
    }
}
