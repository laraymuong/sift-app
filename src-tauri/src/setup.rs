//! A configured drive is reserved for Sift. The folder name is never supplied by a webview.
use crate::{err, platform, vault_io, App};
use rusqlite::{params, Connection, OptionalExtension};
use std::path::PathBuf;

#[derive(serde::Serialize, Debug, Clone)]
pub struct Profile {
    pub drive: String,
    pub serial: Option<u32>,
}

pub fn init(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS profile (
        id INTEGER PRIMARY KEY CHECK(id=1), drive TEXT NOT NULL, serial INTEGER);
        INSERT OR IGNORE INTO profile(id,drive,serial)
          SELECT 1,upper(substr(stored,1,3)),vault_serial FROM vault
          WHERE state <> 'restored' ORDER BY rowid DESC LIMIT 1;",
    )
}

pub fn read(db: &Connection) -> rusqlite::Result<Option<Profile>> {
    db.query_row("SELECT drive,serial FROM profile WHERE id=1", [], |r| {
        Ok(Profile {
            drive: r.get(0)?,
            serial: r.get(1)?,
        })
    })
    .optional()
}

fn drive_root(drive: &str) -> Result<PathBuf, String> {
    let b = drive.as_bytes();
    if b.len() != 3 || !b[0].is_ascii_uppercase() || &b[1..] != b":\\" {
        return Err("Đường dẫn ổ Vault không hợp lệ.".into());
    }
    Ok(PathBuf::from(drive).join("Sift Vault"))
}

pub fn root(db: &Connection) -> Result<Option<PathBuf>, String> {
    read(db)
        .map_err(err)?
        .filter(|p| !p.drive.is_empty())
        .map(|p| drive_root(&p.drive))
        .transpose()
}

pub fn checked(db: &Connection, archiving: bool) -> Result<PathBuf, String> {
    let p = read(db)
        .map_err(err)?
        .filter(|p| !p.drive.is_empty())
        .ok_or("Hãy chọn ổ Vault trong Cài đặt.")?;
    let folder = drive_root(&p.drive)?;
    if archiving && Some(vault_io::volume(&folder)?.1) != p.serial {
        return Err("Ổ Vault đã đổi. Hãy kết nối lại đúng ổ hoặc chọn lại trong Cài đặt.".into());
    }
    Ok(folder)
}

fn save(db: &Connection, drive: &str) -> Result<Profile, String> {
    let active: bool = db
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM vault WHERE state<>'restored')",
            [],
            |r| r.get(0),
        )
        .map_err(err)?;
    if active {
        return Err("Hoàn lại các tệp đang lưu trước khi đổi ổ Vault.".into());
    }
    let serial = if drive.is_empty() {
        None
    } else {
        let folder = drive_root(drive)?;
        if !platform::vault_drive(drive) {
            return Err("Chọn ổ NTFS khác ổ hệ thống để lưu Vault.".into());
        }
        let (_, serial) = vault_io::volume(&folder)?;
        let _parents = platform::ancestors(&folder).map_err(|_| "Không thể mở ổ Vault.")?;
        match std::fs::symlink_metadata(platform::extended(&folder)) {
            Ok(_) => {
                let _guard = platform::guard_dir(&folder).map_err(|_| {
                    "Thư mục Vault đã tồn tại nhưng không an toàn hoặc không truy cập được."
                })?;
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => vault_io::private_dir(&folder)?,
            Err(_) => return Err("Không thể mở ổ Vault.".into()),
        }
        Some(serial)
    };
    db.execute(
        "INSERT OR REPLACE INTO profile(id,drive,serial) VALUES(1,?,?)",
        params![drive, serial],
    )
    .map_err(err)?;
    Ok(Profile {
        drive: drive.to_owned(),
        serial,
    })
}

#[tauri::command]
pub fn profile(s: App<'_>) -> Result<Option<Profile>, String> {
    read(&s.db()?).map_err(err)
}

#[tauri::command]
pub async fn configure(s: App<'_>, drive: String) -> Result<Profile, String> {
    let _gate = s.transfer.gate.try_lock().map_err(|_| "Đang chuyển tệp.")?;
    if s.job.active() {
        return Err("Hãy chờ quét xong.".into());
    }
    save(&s.db()?, &drive)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fresh_scan_only_and_migration() {
        let c = Connection::open_in_memory().unwrap();
        crate::vault::init(&c).unwrap();
        init(&c).unwrap();
        assert!(read(&c).unwrap().is_none());
        assert!(save(&c, r"X:\other").is_err());
        save(&c, "").unwrap();
        assert!(root(&c).unwrap().is_none());
        assert!(checked(&c, true).is_err());
        c.execute("DELETE FROM profile", []).unwrap();
        c.execute(r"INSERT INTO vault VALUES('t','C:\a','E:\Sift Vault\t\a',1,1,'archived',1,'digest',6,7)",[]).unwrap();
        init(&c).unwrap();
        assert_eq!(root(&c).unwrap().unwrap(), PathBuf::from(r"E:\Sift Vault"));
        assert_eq!(read(&c).unwrap().unwrap().serial, Some(7));
        assert!(save(&c, "").is_err());
    }
}
