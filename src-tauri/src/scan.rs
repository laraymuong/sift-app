use crate::{
    db::{self, Progress},
    err, platform as win,
    rules::{Item, Rules},
};
use rusqlite::Connection;
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU8, Ordering::SeqCst},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};

#[derive(Default)]
pub struct Job {
    pub control: AtomicU8, // 0 running, 1 paused, 2 cancelled
    pub progress: Mutex<Progress>,
}
impl Job {
    pub fn active(&self) -> bool {
        matches!(
            self.progress.lock().unwrap().state.as_str(),
            "running" | "paused"
        )
    }
    pub fn status(&self) -> Progress {
        self.progress.lock().unwrap().clone()
    }
    pub fn control(&self, action: &str) -> Result<(), String> {
        if !self.active() {
            return Ok(());
        }
        let value = match action {
            "pause" => 1,
            "resume" => 0,
            "cancel" => 2,
            _ => return Err("Lệnh không hợp lệ.".into()),
        };
        let _ =
            self.control
                .try_update(SeqCst, SeqCst, |s| if s == 2 { None } else { Some(value) });
        Ok(())
    }
}
fn under(path: &Path, base: &Path) -> bool {
    let s = path.as_os_str().to_string_lossy().to_lowercase();
    Path::new(&s).starts_with(base)
}
pub fn prepare(paths: Vec<String>) -> Result<Vec<String>, String> {
    let mut roots = vec![];
    let mut keys = vec![];
    let mut all = paths
        .iter()
        .map(|s| win::normalized(s))
        .collect::<Result<Vec<_>, _>>()?;
    all.sort_by_key(|s| s.as_os_str().len());
    for p in all {
        if !keys.iter().any(|base: &PathBuf| under(&p, base)) {
            let s = p.to_string_lossy().into_owned();
            keys.push(PathBuf::from(s.to_lowercase()));
            roots.push(s)
        }
    }
    roots.sort();
    Ok(roots)
}

struct Walker<'a> {
    db: &'a Connection,
    job: &'a Job,
    p: Progress,
    rules: Rules,
    excludes: Vec<PathBuf>,
    start: Instant,
    publish: Instant,
    batch: usize,
}
impl Walker<'_> {
    fn send(&mut self) {
        self.p.elapsed = self.start.elapsed().as_secs() as i64;
        *self.job.progress.lock().unwrap() = self.p.clone();
        self.publish = Instant::now();
    }
    fn checkpoint(&mut self, p: &Path) -> bool {
        if self.publish.elapsed().as_millis() > 110 || self.job.control.load(SeqCst) == 1 {
            self.p.current = p.display().to_string();
            self.send();
        }
        while self.job.control.load(SeqCst) == 1 {
            self.p.state = "paused".into();
            self.send();
            thread::sleep(Duration::from_millis(80))
        }
        self.p.state = "running".into();
        self.job.control.load(SeqCst) != 2
    }
    fn save(&mut self, i: &Item) -> rusqlite::Result<()> {
        db::store(self.db, self.p.id, i)?;
        match i.issue.as_str() {
            "skip" => self.p.skipped += 1,
            "error" => self.p.errors += 1,
            _ => {
                if i.dir {
                    self.p.dirs += 1
                } else {
                    self.p.files += 1;
                    self.p.bytes = self.p.bytes.saturating_add(i.size)
                }
            }
        }
        self.batch += 1;
        if self.batch >= 1500 {
            db::update(self.db, &self.p)?;
            self.db.execute_batch("COMMIT; BEGIN")?;
            self.batch = 0;
        }
        Ok(())
    }
    fn hidden(&self, p: &Path) -> bool {
        let lower = p.to_string_lossy().to_lowercase();
        self.excludes
            .iter()
            .any(|d| Path::new(&lower).starts_with(d))
    }
    fn walk(
        &mut self,
        p: &Path,
        depth: usize,
        metadata: std::io::Result<fs::Metadata>,
    ) -> rusqlite::Result<()> {
        let mut i = Item::new(p, metadata.as_ref().map_or(true, win::directory_attribute));
        if self.hidden(p) {
            i.problem("skip", "excluded");
            return self.save(&i);
        }
        if depth > 400 || p.to_str().is_none() {
            i.problem("skip", "limit");
            return self.save(&i);
        }
        let meta = match metadata {
            Ok(m) => m,
            Err(e) => {
                i.fail(e);
                return self.save(&i);
            }
        };
        if win::is_link(&meta) {
            i.problem("skip", "link");
            return self.save(&i);
        }
        self.rules.classify(&mut i, p, &meta);
        if i.dir {
            let _guard = match win::guard_dir(p) {
                Ok(g) => g,
                Err(e) => {
                    i.fail(e);
                    return self.save(&i);
                }
            };
            let dir = match fs::read_dir(win::extended(p)) {
                Ok(d) => d,
                Err(e) => {
                    i.fail(e);
                    return self.save(&i);
                }
            };
            let before = (
                self.p.bytes,
                self.p.files + self.p.dirs,
                self.p.errors + self.p.skipped,
            );
            for entry in dir {
                if !self.checkpoint(p) {
                    return Ok(());
                }
                match entry {
                    Ok(e) => {
                        let child = p.join(e.file_name());
                        self.walk(&child, depth + 1, e.metadata())?;
                    }
                    Err(_) => {
                        self.p.errors += 1;
                    }
                }
            }
            if self.job.control.load(SeqCst) == 2 {
                return Ok(());
            }
            i.size = self.p.bytes - before.0;
            i.children = self.p.files + self.p.dirs - before.1;
            if self.p.errors + self.p.skipped > before.2 {
                i.issue = "partial".into();
            }
        }
        self.save(&i)
    }
    fn run(&mut self, roots: &[String]) -> rusqlite::Result<()> {
        self.db.execute_batch("BEGIN")?;
        for root in roots {
            let p = Path::new(root);
            if !self.checkpoint(p) {
                break;
            }
            match win::ancestors(p) {
                Ok(_pins) => self.walk(p, 0, fs::symlink_metadata(win::extended(p)))?,
                Err(e) => {
                    let mut it = Item::new(p, true);
                    if e.kind() == std::io::ErrorKind::Other {
                        it.problem("skip", "link")
                    } else {
                        it.fail(e)
                    }
                    self.save(&it)?;
                }
            }
        }
        self.p.state = if self.job.control.load(SeqCst) == 2 {
            "cancelled"
        } else if self.p.errors > 0 {
            "partial"
        } else {
            "done"
        }
        .into();
        self.p.elapsed = self.start.elapsed().as_secs() as i64;
        db::update(self.db, &self.p)?;
        self.db.execute_batch("COMMIT")?;
        self.send();
        Ok(())
    }
}

pub fn start(
    path: PathBuf,
    job: Arc<Job>,
    roots: Vec<String>,
    excludes: Vec<String>,
) -> Result<i64, String> {
    let mut progress = job.progress.lock().unwrap();
    if matches!(progress.state.as_str(), "running" | "paused") {
        return Err("Đang có một phiên quét.".into());
    }
    let roots = prepare(roots)?;
    let excludes = prepare(excludes)?;
    let mut blocked: Vec<PathBuf> = excludes
        .iter()
        .map(|s| PathBuf::from(s.to_lowercase()))
        .collect();
    let db = db::open(&path).map_err(err)?;
    if let Some(profile) = crate::setup::read(&db)
        .map_err(err)?
        .filter(|p| !p.drive.is_empty())
    {
        blocked.push(PathBuf::from(profile.drive.to_lowercase()));
    }
    blocked.push(
        path.parent()
            .unwrap()
            .to_string_lossy()
            .to_lowercase()
            .into(),
    );
    if roots.is_empty()
        || roots
            .iter()
            .any(|r| blocked.iter().any(|b| under(Path::new(r), b)))
    {
        return Err("Chọn thư mục nằm ngoài vùng loại trừ và thư mục dữ liệu của Sift.".into());
    }
    let id = db::create(&db, &roots, &excludes).map_err(err)?;
    job.control.store(0, SeqCst);
    let p = Progress {
        id,
        state: "running".into(),
        current: roots[0].clone(),
        ..Default::default()
    };
    *progress = p.clone();
    let worker = job.clone();
    let handle=thread::Builder::new().name("sift-scan".into()).stack_size(32*1024*1024).spawn(move||{
        let result=std::panic::catch_unwind(std::panic::AssertUnwindSafe(||{
            let start=Instant::now();
            Walker{db:&db,job:&worker,p,rules:Rules::new(),excludes:blocked,start,publish:start,batch:0}.run(&roots)
        }));
        if !matches!(result,Ok(Ok(()))){
            let _=db.execute_batch("ROLLBACK");
            let _=db.execute("UPDATE scans SET state='failed' WHERE id=?",[id]);
            let mut state=worker.progress.lock().unwrap();
            state.state="failed".into();
            state.message="Không thể tiếp tục lưu kết quả. Hãy kiểm tra dung lượng trống và quyền ghi dữ liệu Sift.".into();
        }
    });
    if handle.is_err() {
        progress.state = "failed".into();
        return Err("Không thể khởi chạy tác vụ quét.".into());
    }
    Ok(id)
}
