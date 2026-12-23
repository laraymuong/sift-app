#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod ai;
mod db;
mod platform;
mod rules;
mod scan;
mod setup;
#[cfg(test)]
mod tests;
mod vault;
mod vault_io;
use ai::Provider;
use std::{
    path::{Path, PathBuf},
    sync::Arc,
};
use tauri::{Manager, State};
struct Store {
    path: PathBuf,
    job: Arc<scan::Job>,
    transfer: Arc<vault::Transfer>,
    _lock: std::fs::File,
}
type App<'a> = State<'a, Store>;
fn err(e: rusqlite::Error) -> String {
    match e {
        rusqlite::Error::QueryReturnedNoRows => "Mục này không còn trong lịch sử.".into(),
        _ => format!(
            "Không thể đọc hoặc ghi lịch sử ({:?}).",
            e.sqlite_error_code()
        ),
    }
}
impl Store {
    fn db(&self) -> Result<rusqlite::Connection, String> {
        db::open(&self.path).map_err(err)
    }
}
#[tauri::command]
async fn pick(window: tauri::WebviewWindow, english: bool) -> Result<Option<String>, String> {
    Ok(rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .set_title(if english {
            "Choose folder"
        } else {
            "Chọn thư mục"
        })
        .pick_folder()
        .await
        .map(|f| f.path().display().to_string()))
}
#[tauri::command]
fn folder(path: String) -> Result<String, String> {
    let p = platform::normalized(path.trim().trim_matches('"'))?;
    let fail="Không thể mở thư mục này. Kiểm tra đường dẫn, quyền truy cập và các liên kết chuyển hướng.";
    let _pins = platform::ancestors(&p).map_err(|_| fail)?;
    let _dir = platform::guard_dir(&p).map_err(|_| fail)?;
    Ok(p.display().to_string())
}
#[tauri::command]
async fn start(s: App<'_>, roots: Vec<String>, excludes: Vec<String>) -> Result<i64, String> {
    if setup::read(&s.db()?).map_err(err)?.is_none() {
        return Err("Hãy hoàn tất thiết lập trước khi quét.".into());
    }
    let _lock = s
        .transfer
        .gate
        .try_lock()
        .map_err(|_| "Đang chuyển tệp. Hãy chờ thao tác hiện tại kết thúc.")?;
    scan::start(s.path.clone(), s.job.clone(), roots, excludes)
}
#[tauri::command]
fn progress(s: App<'_>) -> db::Progress {
    s.job.status()
}
#[tauri::command]
fn control(s: App<'_>, action: String) -> Result<(), String> {
    s.job.control(&action)
}
#[tauri::command]
async fn history(s: App<'_>) -> Result<Vec<db::Scan>, String> {
    db::history(&s.db()?).map_err(err)
}
#[tauri::command]
async fn forget(s: App<'_>, id: i64) -> Result<(), String> {
    let _lock = s.transfer.gate.try_lock().map_err(|_| "Đang chuyển tệp.")?;
    s.db()?
        .execute("DELETE FROM scans WHERE id=? AND state!='running'", [id])
        .map_err(err)?;
    Ok(())
}
#[tauri::command]
async fn stats(s: App<'_>, id: i64) -> Result<db::Stats, String> {
    db::stats(&s.db()?, id).map_err(err)
}
#[tauri::command]
async fn search(s: App<'_>, filter: db::Filter) -> Result<db::Page, String> {
    db::list(&s.db()?, &filter).map_err(err)
}
#[tauri::command]
async fn selectable(s: App<'_>, filter: db::Filter) -> Result<Vec<db::Candidate>, String> {
    let path = s.path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        db::selectable(&db::open(&path).map_err(err)?, &filter).map_err(err)
    })
    .await
    .map_err(|_| "Không lấy được danh sách tệp.")?
}
#[tauri::command]
async fn export_csv(
    window: tauri::WebviewWindow,
    s: App<'_>,
    filter: db::Filter,
    english: bool,
) -> Result<Option<i64>, String> {
    let dest = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .set_title(if english {
            "Save CSV report (includes full paths)"
        } else {
            "Lưu báo cáo CSV (có đường dẫn đầy đủ)"
        })
        .add_filter("CSV", &["csv"])
        .set_file_name(format!("Sift-{}-{}.csv", filter.id, rules::now()))
        .save_file()
        .await;
    if let Some(dest) = dest {
        let path = dest.path().with_extension("csv");
        db::export(&s.db()?, &db::Filter { english, ..filter }, &path).map(Some)
    } else {
        Ok(None)
    }
}
fn current(i: &rules::Item) -> Result<Vec<std::fs::File>, String> {
    if matches!(i.issue.as_str(), "skip" | "error") {
        return Err("Mục này đã bị bỏ qua hoặc không truy cập được.".into());
    }
    let p = platform::normalized(&i.path)?;
    let fail = "Đường dẫn đã thay đổi hoặc không còn truy cập được.";
    let pins = platform::ancestors(&p).map_err(|_| fail)?;
    let m = std::fs::symlink_metadata(platform::extended(&p)).map_err(|_| fail)?;
    if platform::is_link(&m)
        || m.is_dir() != i.dir
        || (!i.dir && (m.len() != i.size as u64 || rules::modified(&m) != i.modified))
    {
        return Err("Mục đã thay đổi từ khi quét. Hãy quét lại.".into());
    }
    Ok(pins)
}
#[tauri::command]
async fn show_in_windows(s: App<'_>, id: i64, properties: bool) -> Result<(), String> {
    let i = db::get(&s.db()?, id).map_err(err)?;
    let _pins = current(&i)?;
    platform::shell(i.path, properties)
}
#[tauri::command]
async fn inspect(s: App<'_>, id: i64) -> Result<serde_json::Value, String> {
    let i = db::get(&s.db()?, id).map_err(err)?;
    let _pins = current(&i)?;
    if i.dir {
        return Err("Chỉ kiểm tra tiến trình cho từng tệp.".into());
    }
    let code = match platform::probe(Path::new(&i.path)) {
        Ok(1) => "open",
        Ok(_) => "links",
        Err(e) => match e.raw_os_error() {
            Some(5) => "denied",
            Some(32 | 33) => "locked",
            _ => "unknown",
        },
    };
    let processes = platform::using_processes(&i.path).ok();
    Ok(serde_json::json!({"code":code,"processes":processes}))
}
#[tauri::command]
async fn check_ai(endpoint: ai::Endpoint) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || ai::ChatClient::connect(endpoint)?.models())
        .await
        .map_err(|_| "Lỗi kết nối AI.")?
}
#[tauri::command]
fn preview_ai(s: App<'_>, id: i64, question: ai::Question) -> Result<serde_json::Value, String> {
    Ok(ai::wire_data(&ai::context(
        &db::get(&s.db()?, id).map_err(err)?,
        &question,
    )))
}
#[tauri::command]
async fn explain(
    s: App<'_>,
    id: i64,
    endpoint: ai::Endpoint,
    model: String,
    question: ai::Question,
    preview: serde_json::Value,
) -> Result<ai::Answer, String> {
    let data = ai::context(&db::get(&s.db()?, id).map_err(err)?, &question);
    if ai::wire_data(&data) != preview {
        return Err("Dữ liệu đã đổi. Hãy xem trước lại.".into());
    }
    tauri::async_runtime::spawn_blocking(move || ai::explain(endpoint, data, model))
        .await
        .map_err(|_| "Không thể xử lý phản hồi AI.")?
}
fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let base = app.path().app_local_data_dir()?;
            std::fs::create_dir_all(&base)?;
            let path = base.join("sift.sqlite");
            use std::os::windows::fs::OpenOptionsExt;
            let Ok(lock)=std::fs::OpenOptions::new().write(true).create(true).truncate(false).share_mode(0).open(base.join("session.lock")) else {
                rfd::MessageDialog::new().set_title("Sift").set_description("Hãy dùng cửa sổ Sift đang mở hoặc kiểm tra quyền ghi vào thư mục dữ liệu ứng dụng.\nUse the open Sift window or check write access to the app data folder.").show();
                app.handle().exit(0);
                return Ok(());
            };
            db::init(&path)?;
            app.manage(Store {
                path,
                _lock:lock,
                job: Default::default(),
                transfer: Default::default(),
            });
            Ok(())
        })
        .on_window_event(|window,event|{
            if let tauri::WindowEvent::CloseRequested{api,..}=event {
                if window.try_state::<Store>().is_some_and(|s|s.transfer.busy()){api.prevent_close()}
            }
        })
        .invoke_handler(tauri::generate_handler![
            setup::profile,
            setup::configure,
            vault::vault_entries,
            vault::vault_preview,
            vault::vault_move,
            vault::vault_progress,
            vault::jobs::vault_action,
            vault::jobs::vault_due,
            selectable,
            platform::drives,
            folder,
            pick,
            start,
            progress,
            control,
            history,
            forget,
            stats,
            search,
            export_csv,
            show_in_windows,
            inspect,
            ai::key_status,
            ai::set_key,
            check_ai,
            preview_ai,
            explain
        ])
        .run(tauri::generate_context!())
        .expect("Sift không thể khởi động");
}
