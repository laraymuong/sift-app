use crate::platform;
use std::{
    os::windows::fs::MetadataExt,
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

pub fn now() -> i64 {
    UNIX_EPOCH.elapsed().unwrap_or_default().as_secs() as i64
}
pub fn modified(m: &std::fs::Metadata) -> i64 {
    m.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_secs() as i64)
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct Item {
    pub id: i64,
    pub path: String,
    pub name: String,
    pub size: i64,
    pub dir: bool,
    pub tag: String,
    pub trust: i32,
    pub app: String,
    pub kind: String,
    pub why: String,
    pub modified: i64,
    pub issue: String,
    pub children: i64,
    pub change: Option<i64>,
}
impl Item {
    pub fn new(p: &Path, dir: bool) -> Self {
        let path = p.to_string_lossy().to_string();
        let name = p
            .file_name()
            .and_then(|v| v.to_str())
            .unwrap_or(&path)
            .to_string();
        Self {
            id: 0,
            path,
            name,
            size: 0,
            dir,
            tag: "unknown".into(),
            trust: 0,
            app: String::new(),
            kind: if dir { "folder" } else { "other" }.into(),
            why: "unknown".into(),
            modified: 0,
            issue: String::new(),
            children: 0,
            change: None,
        }
    }
    pub fn verdict(&mut self, tag: &str, trust: i32, why: &str) {
        self.tag = tag.into();
        self.trust = trust;
        self.why = why.into()
    }
    pub fn problem(&mut self, issue: &str, why: &str) {
        self.issue = issue.into();
        if matches!(why, "denied" | "locked") {
            self.verdict("blocked", 2, why)
        } else {
            self.verdict("unknown", 0, why)
        }
    }
    pub fn fail(&mut self, e: std::io::Error) {
        let why = match e.raw_os_error() {
            Some(5) => "denied",
            Some(32 | 33) => "locked",
            Some(2 | 3) => "gone",
            _ => "error",
        };
        self.problem("error", why);
    }
}
fn kind(ext: &str) -> &'static str {
    match ext {
        "exe" | "msi" | "msix" | "appx" | "com" => "program",
        "dll" | "sys" | "ocx" | "efi" | "drv" | "inf" | "cat" | "mui" | "lib" | "pdb" => "system",
        "jpg" | "png" | "jpeg" | "webp" | "gif" | "bmp" | "svg" | "heic" | "raw" | "psd" | "ai"
        | "tif" => "image",
        "mp4" | "mov" | "avi" | "mkv" | "webm" | "m4v" | "wmv" => "video",
        "wav" | "flac" | "mp3" | "aac" | "m4a" | "ogg" => "audio",
        "zip" | "rar" | "7z" | "tar" | "gz" | "iso" | "xz" | "cab" => "archive",
        "pdf" | "txt" | "md" | "docx" | "doc" | "rtf" | "odt" | "xls" | "xlsx" | "ppt" | "pptx"
        | "csv" | "epub" | "one" => "document",
        "rs" | "py" | "ps1" | "cmd" | "bat" | "js" | "jsx" | "ts" | "tsx" | "cpp" | "h" | "cs"
        | "java" | "go" | "html" | "css" | "sql" | "php" | "kt" | "vue" | "c" => "code",
        "bak" | "vhdx" | "vhd" | "wim" | "vmdk" | "old" | "backup" => "backup",
        "json" | "xml" | "ini" | "db" | "sqlite" | "dat" | "cfg" | "yaml" | "toml" | "key"
        | "pem" | "pfx" | "pst" | "ost" | "env" | "yml" | "sqlite3" => "data",
        "tmp" | "temp" | "cache" => "temp",
        "log" | "etl" | "dmp" => "log",
        _ => "other",
    }
}
pub fn model_blob(path: &str) -> bool {
    let path = path.to_ascii_lowercase();
    path.rsplit_once(r"\models\blobs\sha256-")
        .is_some_and(|(_, hash)| hash.len() == 64 && hash.bytes().all(|c| c.is_ascii_hexdigit()))
}
pub struct Rules {
    apps: platform::Apps,
    temp: PathBuf,
    windows: PathBuf,
    local: PathBuf,
}
impl Rules {
    pub fn new() -> Self {
        let base = |k: &str| {
            PathBuf::from(
                std::env::var(k)
                    .unwrap_or_else(|_| "?:".into())
                    .to_lowercase(),
            )
        };
        let local = base("LOCALAPPDATA");
        Self {
            apps: platform::Apps::load(),
            temp: local.join("temp"),
            windows: base("SystemRoot"),
            local,
        }
    }
    pub fn classify(&self, it: &mut Item, p: &Path, m: &std::fs::Metadata) {
        it.modified = modified(m);
        let lower = it.path.to_lowercase();
        let path = Path::new(&lower);
        let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("");
        if !it.dir {
            it.kind = kind(ext).into();
            it.size = m.len().min(i64::MAX as u64) as i64;
        }
        let relative = lower.get(3..).unwrap_or_default();
        let protected = path.starts_with(&self.windows)
            || [
                "windows",
                "program files",
                "program files (x86)",
                "programdata",
                "recovery",
                "boot",
                "efi",
                "system volume information",
                "$recycle.bin",
                "$windows.~bt",
                "windows.old",
                "$winreagent",
                "$extend",
                "msocache",
            ]
            .iter()
            .any(|d| Path::new(relative).starts_with(d));
        let app = self.apps.at(&lower);
        it.app = app.into();
        if protected || m.file_attributes() & 4 != 0 {
            if it.app.is_empty() && path.starts_with(&self.windows) {
                it.app = "Windows".into()
            }
            return it.verdict("keep", 2, "protected");
        }
        if !app.is_empty() {
            return it.verdict("keep", 2, "installed");
        }
        if it.dir {
            return it.verdict("keep", 1, "folder");
        }
        if model_blob(&lower) {
            return it.verdict("keep", 2, "model_blob");
        }
        if m.permissions().readonly() {
            return it.verdict("keep", 2, "readonly");
        }
        if matches!(
            it.kind.as_str(),
            "system"
                | "program"
                | "backup"
                | "data"
                | "code"
                | "image"
                | "document"
                | "archive"
                | "audio"
                | "video"
        ) || lower.split('\\').any(|c| {
            matches!(
                c,
                ".git"
                    | ".ssh"
                    | ".vscode"
                    | "node_modules"
                    | "documents"
                    | "desktop"
                    | "pictures"
                    | "videos"
                    | "music"
                    | "downloads"
                    | "onedrive"
                    | "source"
                    | "projects"
                    | "saves"
                    | "saved games"
            )
        }) || it.name.starts_with('.')
        {
            return it.verdict("keep", 1, "valuable");
        }

        // Only a small allowlist is eligible. A generic "cache" directory does not qualify.
        let age = if it.modified > 0 {
            (now() - it.modified) / 86400
        } else {
            0
        };
        let direct_temp = path.parent() == Some(&self.temp);
        let shader = path.parent() == Some(self.local.join("d3dscache").as_path()) && ext == "bin";
        let browser = path.strip_prefix(&self.local).ok().and_then(|rest| {
            [
                ("Google Chrome", r"google\chrome\user data"),
                ("Microsoft Edge", r"microsoft\edge\user data"),
            ]
            .into_iter()
            .find_map(|(name, base)| {
                let suffix = rest.strip_prefix(base).ok()?;
                let profile = suffix.components().next()?.as_os_str().to_str()?;
                let leaf = suffix.file_name()?.to_str()?;
                let valid = leaf
                    .strip_prefix("f_")
                    .is_some_and(|v| v.len() >= 6 && v.chars().all(|c| c.is_ascii_hexdigit()))
                    || leaf.split_once('_').is_some_and(|(h, t)| {
                        h.len() == 16
                            && h.chars().all(|c| c.is_ascii_hexdigit())
                            && matches!(t, "0" | "1" | "s")
                    });
                ((profile == "default" || profile.starts_with("profile "))
                    && suffix.parent()? == Path::new(profile).join(r"cache\cache_data")
                    && valid)
                    .then_some(name)
            })
        });
        let proposal = if direct_temp
            && ext == "tmp"
            && age >= 14
            && !it.name.contains("~")
            && it.name.matches('.').count() == 1
        {
            Some(("clean", 2, "temp"))
        } else if direct_temp && ext == "log" && age >= 30 {
            Some(("review", 1, "log"))
        } else if (shader || browser.is_some()) && age >= 7 {
            it.app = browser.unwrap_or("Direct3D").into();
            it.kind = "cache".into();
            Some(("review", 1, "cache"))
        } else {
            None
        };
        if let Some((tag, trust, reason)) = proposal {
            match platform::probe(p) {
                Ok(1) => it.verdict(tag, trust, reason),
                Ok(_) => it.verdict("keep", 2, "hardlink"),
                Err(e) => it.fail(e),
            }
        } else if lower.contains(r"\appdata\") || direct_temp {
            it.verdict("keep", 1, "appdata")
        }
    }
}
