use std::{
    collections::HashMap,
    fs::{self, File, OpenOptions},
    io,
    os::windows::fs::{MetadataExt, OpenOptionsExt},
    path::{Path, PathBuf},
    ptr::{null, null_mut},
};
use windows_sys::Win32::{
    Foundation::ERROR_MORE_DATA,
    Storage::FileSystem::*,
    System::{Com::*, RestartManager::*, WindowsProgramming::*},
    UI::Shell::*,
};
use winreg::{enums::*, RegKey};

pub fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain([0]).collect()
}
fn string(w: &[u16]) -> String {
    String::from_utf16_lossy(&w[..w.iter().position(|&c| c == 0).unwrap_or(w.len())])
}
pub fn extended(path: &Path) -> PathBuf {
    let mut p = std::ffi::OsString::from(r"\\?\");
    p.push(path);
    p.into()
}

#[derive(serde::Serialize)]
pub struct Drive {
    pub root: String,
    name: String,
    kind: String,
    fs: String,
    total: u64,
    free: u64,
    system: bool,
}

pub fn vault_drive(root: &str) -> bool {
    let Ok(system) = std::env::var("SystemDrive") else {
        return false;
    };
    !root.trim_end_matches('\\').eq_ignore_ascii_case(&system)
        && matches!(
            unsafe { GetDriveTypeW(wide(root).as_ptr()) },
            DRIVE_FIXED | DRIVE_REMOVABLE
        )
}
#[tauri::command]
pub async fn drives() -> Vec<Drive> {
    let mask = unsafe { GetLogicalDrives() };
    let system = std::env::var("SystemDrive").unwrap_or_default();
    let mut result = vec![];
    for i in 0..26 {
        if mask & (1 << i) == 0 {
            continue;
        }
        let letter = format!("{}:", (b'A' + i) as char);
        let root = format!("{}\\", letter);
        let w = wide(&root);
        unsafe {
            let kind = match GetDriveTypeW(w.as_ptr()) {
                DRIVE_FIXED => "Ổ nội bộ",
                DRIVE_REMOVABLE => "Ổ rời",
                DRIVE_RAMDISK => "Ổ RAM",
                _ => continue,
            }
            .to_string();
            let (mut total, mut free) = (0, 0);
            if GetDiskFreeSpaceExW(w.as_ptr(), &mut free, &mut total, null_mut()) == 0 || total == 0
            {
                continue;
            }
            let mut name = [0u16; 261];
            let mut fs = [0u16; 261];
            GetVolumeInformationW(
                w.as_ptr(),
                name.as_mut_ptr(),
                261,
                null_mut(),
                null_mut(),
                null_mut(),
                fs.as_mut_ptr(),
                261,
            );
            result.push(Drive {
                root,
                name: string(&name),
                kind,
                fs: string(&fs),
                total,
                free: free.min(total),
                system: letter.eq_ignore_ascii_case(&system),
            });
        }
    }
    result
}

pub fn normalized(s: &str) -> Result<PathBuf, String> {
    let s = s.replace('/', "\\");
    let b = s.as_bytes();
    if b.len() < 3
        || !b[0].is_ascii_alphabetic()
        || &b[1..3] != b":\\"
        || s[3..].contains([':', '\0'])
        || s[3..].split('\\').any(|c| c.ends_with(['.', ' ']))
    {
        return Err("Hãy chọn đường dẫn tuyệt đối trên ổ đĩa cục bộ.".into());
    }
    let root = wide(&s[..3]);
    if !matches!(
        unsafe { GetDriveTypeW(root.as_ptr()) },
        DRIVE_FIXED | DRIVE_REMOVABLE | DRIVE_RAMDISK
    ) {
        return Err("Ổ đĩa không sẵn sàng hoặc không phải ổ cục bộ.".into());
    }
    Ok(Path::new(&s).components().collect())
}
pub fn is_link(m: &fs::Metadata) -> bool {
    m.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
}

pub fn directory_attribute(m: &fs::Metadata) -> bool {
    m.file_attributes() & FILE_ATTRIBUTE_DIRECTORY != 0
}

// Keep ancestors open without FILE_SHARE_DELETE during traversal. A directory
// cannot silently be renamed and swapped for a junction between recursive calls.
pub fn guard_dir(p: &Path) -> io::Result<File> {
    let f = OpenOptions::new()
        .access_mode(0)
        .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
        .open(extended(p))?;
    let m = f.metadata()?;
    if !m.is_dir() || is_link(&m) {
        return Err(io::Error::other(
            "Không đi qua liên kết hoặc điểm chuyển hướng.",
        ));
    }
    Ok(f)
}
pub fn ancestors(p: &Path) -> io::Result<Vec<File>> {
    let mut parents = p.ancestors().skip(1).collect::<Vec<_>>();
    parents.reverse();
    parents.into_iter().map(guard_dir).collect()
}

pub fn probe(p: &Path) -> io::Result<u32> {
    use std::os::windows::io::AsRawHandle;
    // Request an access check only. OPEN_EXISTING, never DELETE_ON_CLOSE.
    let f = OpenOptions::new()
        .access_mode(DELETE)
        .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
        .open(extended(p))?;
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    if unsafe { GetFileInformationByHandle(f.as_raw_handle(), &mut info) } == 0 {
        return Err(io::Error::last_os_error());
    }
    if info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return Err(io::Error::other("Liên kết"));
    }
    Ok(info.nNumberOfLinks)
}

pub struct Apps(HashMap<String, String>);
impl Apps {
    pub fn load() -> Self {
        let mut map = HashMap::new();
        for hive in [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE] {
            for view in [KEY_WOW64_64KEY, KEY_WOW64_32KEY] {
                let Ok(root) = RegKey::predef(hive).open_subkey_with_flags(
                    r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
                    KEY_READ | view,
                ) else {
                    continue;
                };
                for k in root.enum_keys().flatten() {
                    let Ok(app) = root.open_subkey_with_flags(k, KEY_READ | view) else {
                        continue;
                    };
                    let (Ok(dir), Ok(name)) = (
                        app.get_value::<String, _>("InstallLocation"),
                        app.get_value::<String, _>("DisplayName"),
                    ) else {
                        continue;
                    };
                    let dir = dir.trim_matches('"').trim_end_matches('\\').to_lowercase();
                    if Path::new(&dir).components().count() >= 4 && !name.is_empty() {
                        map.entry(dir)
                            .and_modify(|old: &mut String| {
                                if *old != name {
                                    old.clear()
                                }
                            })
                            .or_insert(name);
                    }
                }
            }
        }
        Self(map)
    }
    pub fn at<'a>(&'a self, lower: &str) -> &'a str {
        for p in Path::new(lower).ancestors() {
            if let Some(name) = p.to_str().and_then(|s| self.0.get(s)) {
                return name;
            }
        }
        ""
    }
}

pub fn using_processes(path: &str) -> Result<Vec<String>, String> {
    struct Session(u32);
    impl Drop for Session {
        fn drop(&mut self) {
            unsafe {
                RmEndSession(self.0);
            }
        }
    }
    let mut handle = 0;
    let mut key = [0u16; 33];
    let filename = wide(path);
    let error = "Restart Manager không đọc được danh sách tiến trình.";
    unsafe {
        if RmStartSession(&mut handle, 0, key.as_mut_ptr()) != 0 {
            return Err(error.into());
        }
        let _session = Session(handle);
        if RmRegisterResources(handle, 1, &filename.as_ptr(), 0, null(), 0, null()) != 0 {
            return Err(error.into());
        }
        let (mut need, mut count, mut flags) = (0, 0, 0);
        let mut list = vec![];
        for _ in 0..3 {
            let ptr = if list.is_empty() {
                null_mut()
            } else {
                list.as_mut_ptr()
            };
            let code = RmGetList(handle, &mut need, &mut count, ptr, &mut flags);
            if code == 0 {
                return Ok(list
                    .iter()
                    .take(count as usize)
                    .map(|i| format!("{} (PID {})", string(&i.strAppName), i.Process.dwProcessId))
                    .collect());
            }
            if code != ERROR_MORE_DATA || need > 4096 {
                break;
            }
            count = need;
            list.resize(need as usize, RM_PROCESS_INFO::default());
        }
    }
    Err(error.into())
}

pub fn shell(path: String, properties: bool) -> Result<(), String> {
    let p = wide(&path);
    unsafe {
        let init = CoInitializeEx(null(), COINIT_APARTMENTTHREADED as u32);
        let ok = if properties {
            SHObjectProperties(null_mut(), SHOP_FILEPATH as u32, p.as_ptr(), null()) != 0
        } else {
            let mut pidl = null_mut();
            if SHParseDisplayName(p.as_ptr(), null_mut(), &mut pidl, 0, null_mut()) < 0 {
                false
            } else {
                let hr = SHOpenFolderAndSelectItems(pidl, 0, null(), 0);
                CoTaskMemFree(pidl.cast());
                hr >= 0
            }
        };
        if init >= 0 {
            CoUninitialize()
        }
        if ok {
            Ok(())
        } else {
            Err("Windows không thể mở vị trí hoặc thuộc tính này.".into())
        }
    }
}
