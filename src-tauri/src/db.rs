use crate::rules::{now, Item};
use rusqlite::{params, params_from_iter, types::Value, Connection, Result, Row};
use serde::{Deserialize, Serialize};
use std::{
    fs::OpenOptions,
    io::{BufWriter, Write},
    path::Path,
};

pub fn open(path: &Path) -> Result<Connection> {
    let db = Connection::open(path)?;
    use rusqlite::functions::FunctionFlags;
    db.create_scalar_function(
        "lower_vn",
        1,
        FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC,
        |ctx| Ok(ctx.get_raw(0).as_str().unwrap_or_default().to_lowercase()),
    )?;
    db.busy_timeout(std::time::Duration::from_secs(8))?;
    db.execute_batch("PRAGMA foreign_keys=ON; PRAGMA synchronous=NORMAL; PRAGMA temp_store=FILE; PRAGMA cache_size=-16000;")?;
    Ok(db)
}
pub fn init(path: &Path) -> Result<()> {
    crate::vault::init(&open(path)?)?;
    crate::setup::init(&open(path)?)?;
    open(path)?.execute_batch(
        "
    PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS scans(
        id INTEGER PRIMARY KEY AUTOINCREMENT,ts INTEGER,roots TEXT,excludes TEXT,
        state TEXT,files INTEGER DEFAULT 0,dirs INTEGER DEFAULT 0,bytes INTEGER DEFAULT 0,
        skipped INTEGER DEFAULT 0,errors INTEGER DEFAULT 0,elapsed INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS items(
        id INTEGER PRIMARY KEY,scan INTEGER REFERENCES scans(id) ON DELETE CASCADE,
        path TEXT,name TEXT,size INTEGER,dir INTEGER,tag TEXT,trust INTEGER,app TEXT,kind TEXT,
        why TEXT,modified INTEGER,issue TEXT,children INTEGER);
    CREATE INDEX IF NOT EXISTS by_size ON items(scan,size DESC);
    CREATE INDEX IF NOT EXISTS by_path ON items(scan,path);
    UPDATE scans SET state='interrupted' WHERE state='running';
    ",
    )?;
    Ok(())
}
pub fn create(db: &Connection, roots: &[String], excludes: &[String]) -> Result<i64> {
    db.execute(
        "INSERT INTO scans(ts,roots,excludes,state) VALUES(?,?,?,'running')",
        params![
            now(),
            serde_json::to_string(roots).unwrap(),
            serde_json::to_string(excludes).unwrap()
        ],
    )?;
    Ok(db.last_insert_rowid())
}
pub fn store(db: &Connection, id: i64, it: &Item) -> Result<()> {
    db.prepare_cached(
        "INSERT INTO items(scan,path,name,size,dir,tag,trust,app,kind,why,modified,issue,children)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
    )?
    .execute(params![
        id,
        it.path,
        it.name,
        it.size,
        it.dir,
        it.tag,
        it.trust,
        it.app,
        it.kind,
        it.why,
        it.modified,
        it.issue,
        it.children
    ])?;
    Ok(())
}
#[derive(Serialize, Default, Clone, Debug)]
pub struct Progress {
    pub id: i64,
    pub files: i64,
    pub dirs: i64,
    pub bytes: i64,
    pub skipped: i64,
    pub errors: i64,
    pub elapsed: i64,
    pub current: String,
    pub state: String,
    pub message: String,
}
pub fn update(db: &Connection, p: &Progress) -> Result<()> {
    db.execute(
        "UPDATE scans SET files=?,dirs=?,bytes=?,skipped=?,errors=?,elapsed=?,state=? WHERE id=?",
        params![p.files, p.dirs, p.bytes, p.skipped, p.errors, p.elapsed, p.state, p.id],
    )?;
    Ok(())
}
#[derive(Serialize)]
pub struct Scan {
    pub id: i64,
    ts: i64,
    roots: Vec<String>,
    excludes: Vec<String>,
    pub state: String,
    files: i64,
    dirs: i64,
    bytes: i64,
    skipped: i64,
    errors: i64,
    elapsed: i64,
}
pub fn history(db: &Connection) -> Result<Vec<Scan>> {
    let mut stmt=db.prepare("SELECT id,ts,roots,excludes,state,files,dirs,bytes,skipped,errors,elapsed FROM scans ORDER BY id DESC")?;
    let rows = stmt.query_map([], |r| {
        Ok(Scan {
            id: r.get(0)?,
            ts: r.get(1)?,
            roots: serde_json::from_str(&r.get::<_, String>(2)?).unwrap_or_default(),
            excludes: serde_json::from_str(&r.get::<_, String>(3)?).unwrap_or_default(),
            state: r.get(4)?,
            files: r.get(5)?,
            dirs: r.get(6)?,
            bytes: r.get(7)?,
            skipped: r.get(8)?,
            errors: r.get(9)?,
            elapsed: r.get(10)?,
        })
    })?;
    rows.collect()
}
#[derive(Serialize)]
pub struct Group {
    pub tag: String,
    pub count: i64,
    pub bytes: i64,
}
#[derive(Serialize)]
pub struct Stats {
    pub groups: Vec<Group>,
    pub apps: Vec<String>,
    pub kinds: Vec<String>,
}
pub fn stats(db: &Connection, id: i64) -> Result<Stats> {
    let mut stmt=db.prepare("SELECT tag,count(*),sum(CASE WHEN dir=0 THEN size ELSE 0 END) FROM items WHERE scan=? GROUP BY tag")?;
    let groups = stmt
        .query_map([id], |r| {
            Ok(Group {
                tag: r.get(0)?,
                count: r.get(1)?,
                bytes: r.get(2)?,
            })
        })?
        .collect::<Result<_>>()?;
    let distinct = |column: &str| -> Result<Vec<String>> {
        let mut stmt=db.prepare(&format!("SELECT DISTINCT {column} FROM items WHERE scan=? AND {column}<>'' ORDER BY 1 COLLATE NOCASE"))?;
        let rows = stmt.query_map([id], |r| r.get(0))?;
        rows.collect()
    };
    Ok(Stats {
        groups,
        apps: distinct("app")?,
        kinds: distinct("kind")?,
    })
}
const COLS:&str="i.id,i.path,i.name,i.size,i.dir,i.tag,i.trust,i.app,i.kind,i.why,i.modified,i.issue,i.children";
fn item(r: &Row) -> Result<Item> {
    Ok(Item {
        id: r.get(0)?,
        path: r.get(1)?,
        name: r.get(2)?,
        size: r.get(3)?,
        dir: r.get(4)?,
        tag: r.get(5)?,
        trust: r.get(6)?,
        app: r.get(7)?,
        kind: r.get(8)?,
        why: r.get(9)?,
        modified: r.get(10)?,
        issue: r.get(11)?,
        children: r.get(12)?,
        change: r.get(13)?,
    })
}
pub fn get(db: &Connection, id: i64) -> Result<Item> {
    db.query_row(
        &format!("SELECT {COLS},NULL FROM items i WHERE i.id=?"),
        [id],
        item,
    )
}
#[derive(Default, Deserialize)]
#[serde(default)]
pub struct Filter {
    pub english: bool,
    pub id: i64,
    pub q: String,
    pub tag: String,
    pub app: String,
    pub kind: String,
    pub drive: String,
    pub trust: String,
    pub mode: String,
    pub sort: String,
    pub desc: bool,
    pub page: i64,
    pub previous: i64,
    pub folder: String,
}
#[derive(Serialize)]
pub struct Page {
    pub items: Vec<Item>,
    pub total: i64,
}
#[derive(Serialize)]
pub struct Candidate {
    id: i64,
    path: String,
    size: i64,
}
pub fn selectable(db: &Connection, f: &Filter) -> Result<Vec<Candidate>> {
    let Some(root) = crate::setup::root(db).map_err(|_| rusqlite::Error::InvalidQuery)? else {
        return Ok(Vec::new());
    };
    let (sql, _, args) = query(f);
    let mut stmt = db.prepare(&sql)?;
    let mut rows = stmt.query(params_from_iter(&args))?;
    let mut files = Vec::new();
    while let Some(row) = rows.next()? {
        let i = item(row)?;
        if crate::vault::eligible(&i, &root).is_ok() {
            files.push(Candidate {
                id: i.id,
                path: i.path,
                size: i.size,
            });
        }
    }
    Ok(files)
}
fn query(f: &Filter) -> (String, String, Vec<Value>) {
    let compare = f.previous > 0;
    let mut args = vec![];
    let mut sql = String::from(" FROM items i");
    if compare {
        sql.push_str(" LEFT JOIN items old ON old.scan=? AND old.path=i.path AND old.dir=0");
        args.push(f.previous.into());
    }
    sql.push_str(" WHERE i.scan=?");
    args.push(f.id.into());
    if compare {
        sql.push_str(" AND i.dir=0 AND i.issue='' AND (old.id IS NULL OR i.size>old.size)")
    }
    for (field, v) in [
        ("tag", &f.tag),
        ("app", &f.app),
        ("kind", &f.kind),
        ("trust", &f.trust),
    ] {
        if !v.is_empty() {
            sql.push_str(&format!(" AND i.{field}=?"));
            args.push(v.to_owned().into())
        }
    }
    if !f.q.is_empty() {
        sql.push_str(" AND instr(lower_vn(i.path),lower_vn(?))>0");
        args.push(f.q.clone().into())
    }
    for prefix in [&f.drive, &f.folder] {
        if !prefix.is_empty() {
            sql.push_str(" AND substr(i.path,1,length(?))=? COLLATE NOCASE");
            args.extend([Value::Text(prefix.clone()), Value::Text(prefix.clone())])
        }
    }
    sql.push_str(match f.mode.as_str() {
        "files" => " AND i.dir=0 AND i.issue NOT IN ('error','skip')",
        "folders" => " AND i.dir=1 AND i.issue NOT IN ('error','skip')",
        "issues" => " AND i.issue IN ('error','skip')",
        "candidates" => " AND i.tag IN ('clean','review')",
        _ => "",
    });
    let by=match f.sort.as_str(){"name"=>"i.name COLLATE NOCASE","path"=>"i.path COLLATE NOCASE","modified"=>"i.modified",
        "trust"=>"i.trust","tag"=>"CASE i.tag WHEN 'clean' THEN 1 WHEN 'review' THEN 2 WHEN 'unknown' THEN 3 WHEN 'keep' THEN 4 ELSE 5 END",
        "change" if compare=>"i.size-coalesce(old.size,0)", _=>"i.size"};
    let delta = if compare { "i.size-old.size" } else { "NULL" };
    let order = if f.desc { "DESC" } else { "ASC" };
    let data = format!("SELECT {COLS},{delta} {sql} ORDER BY {by} {order},i.id");
    (data, sql, args)
}
pub fn list(db: &Connection, f: &Filter) -> Result<Page> {
    let (data, sql, args) = query(f);
    let total = db.query_row(
        &format!("SELECT count(*) {sql}"),
        params_from_iter(&args),
        |r| r.get(0),
    )?;
    let mut stmt = db.prepare(&format!(
        "{data} LIMIT 60 OFFSET {}",
        f.page.clamp(0, 100_000_000) * 60
    ))?;
    let items = stmt
        .query_map(params_from_iter(&args), item)?
        .collect::<Result<Vec<_>>>()?;
    Ok(Page { items, total })
}
fn cell(s: &str) -> String {
    let prefix =
        if s.trim_start().starts_with(['=', '+', '-', '@']) || s.starts_with(['\r', '\n', '\t']) {
            "'"
        } else {
            ""
        };
    format!("\"{}{}\"", prefix, s.replace('"', "\"\""))
}
pub fn export(db: &Connection, f: &Filter, path: &Path) -> std::result::Result<i64, String> {
    let (sql, _, args) = query(f);
    let mut stmt = db.prepare(&sql).map_err(super::err)?;
    let rows = stmt
        .query_map(params_from_iter(&args), item)
        .map_err(super::err)?;
    let mut file = BufWriter::new(
        OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(path)
            .map_err(|_| "Không ghi đè tệp có sẵn. Hãy chọn tên mới ở vị trí có quyền ghi.")?,
    );
    let fail = |_| "Không ghi được báo cáo. Hãy kiểm tra dung lượng trống.";
    let header = if f.english {
        "Name,Path,Bytes,Folder,Classification,Confidence,App,Type,Reason,Change (bytes)"
    } else {
        "Tên,Đường dẫn,Số byte,Thư mục,Phân loại,Tin cậy,Ứng dụng,Loại,Lý do,Thay đổi (byte)"
    };
    writeln!(file, "\u{feff}{header}\r").map_err(fail)?;
    let mut n = 0;
    for row in rows {
        let i = row.map_err(super::err)?;
        let group = if f.english {
            match i.tag.as_str() {
                "clean" => "Cleanup candidate",
                "review" => "Review",
                "keep" => "Keep",
                "blocked" => "Blocked",
                _ => "Unknown",
            }
        } else {
            match i.tag.as_str() {
                "clean" => "Nên xóa",
                "review" => "Có thể xóa",
                "keep" => "Không nên xóa",
                "blocked" => "Không thể xóa",
                _ => "Chưa xác định",
            }
        };
        writeln!(
            file,
            "{},{},{},{},{},{},{},{},{},{}\r",
            cell(&i.name),
            cell(&i.path),
            i.size,
            i.dir,
            group,
            (if f.english {
                ["Low", "Medium", "High"]
            } else {
                ["Thấp", "Vừa", "Cao"]
            })[i.trust as usize],
            cell(&i.app),
            i.kind,
            i.why,
            i.change.map(|v| v.to_string()).unwrap_or_default()
        )
        .map_err(fail)?;
        n += 1;
    }
    file.flush().map_err(fail)?;
    Ok(n)
}
