use super::*;
use rules::Item;
use std::{
    fs,
    os::windows::fs::OpenOptionsExt,
    time::{Duration, Instant},
};
fn finish(job: &scan::Job) -> db::Progress {
    let start = Instant::now();
    while job.active() {
        assert!(start.elapsed().as_secs() < 30);
        std::thread::sleep(Duration::from_millis(10))
    }
    job.status()
}
fn path(p: &Path) -> String {
    p.display().to_string()
}
#[test]
fn end_to_end() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("Báo cáo 2026");
    let sub = root.join("子目录");
    let excluded = root.join("riêng");
    fs::create_dir_all(&sub).unwrap();
    fs::create_dir(&excluded).unwrap();
    fs::write(excluded.join("skip.txt"), "private").unwrap();
    fs::write(sub.join("=SUM(1).txt"), "abc").unwrap();
    let file = root.join("abc.fzz");
    fs::write(&file, "xyz").unwrap();
    let out = temp.path().join("db");
    fs::create_dir(&out).unwrap();
    let path_db = out.join("store.sqlite");
    db::init(&path_db).unwrap();
    let job = Arc::new(scan::Job::default());
    let run = || {
        let id = scan::start(
            path_db.clone(),
            job.clone(),
            vec![path(&root), path(&sub)],
            vec![path(&excluded)],
        )
        .unwrap();
        let p = finish(&job);
        assert_eq!(p.state, "done");
        assert_eq!((p.files, p.dirs, p.skipped), (2, 2, 1));
        id
    };
    let first = run();
    assert_eq!(job.status().bytes, 6);
    let issues = db::list(
        &db::open(&path_db).unwrap(),
        &db::Filter {
            id: first,
            mode: "issues".into(),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(issues.total, 1);
    assert_eq!(issues.items[0].issue, "skip");
    assert_eq!(fs::read(&file).unwrap(), b"xyz");
    let db = db::open(&path_db).unwrap();
    assert_eq!(
        db::stats(&db, first)
            .unwrap()
            .groups
            .iter()
            .map(|g| g.bytes)
            .sum::<i64>(),
        6
    );
    let filter = db::Filter {
        id: first,
        mode: "files".into(),
        ..Default::default()
    };
    let report = out.join("test.csv");
    assert_eq!(db::export(&db, &filter, &report).unwrap(), 2);
    assert!(db::export(&db, &filter, &report).is_err());
    let csv = fs::read_to_string(report).unwrap();
    assert!(csv.contains("'=SUM") && !csv.contains("skip.txt"));
    let english = out.join("english.csv");
    assert_eq!(
        db::export(
            &db,
            &db::Filter {
                english: true,
                ..filter
            },
            &english
        )
        .unwrap(),
        2
    );
    assert!(fs::read_to_string(english)
        .unwrap()
        .contains("Name,Path,Bytes"));
    fs::write(&file, "xyzxyz").unwrap();
    let second = run();
    let diff = db::list(
        &db,
        &db::Filter {
            id: second,
            previous: first,
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(diff.total, 1);
    assert_eq!(diff.items[0].change, Some(3));
    assert_eq!(db::history(&db).unwrap().len(), 2);
    let query = db::Filter {
        id: first,
        q: "=SUM".into(),
        trust: "1".into(),
        tag: "keep".into(),
        ..Default::default()
    };
    assert_eq!(db::list(&db, &query).unwrap().total, 1);
    // A nested path inside the reserved volume is blocked even for a reused scan.
    db.execute(
        "INSERT INTO profile(id,drive,serial) VALUES(1,?,42)",
        [&path(&root)[..3]],
    )
    .unwrap();
    assert!(scan::start(path_db.clone(), job.clone(), vec![path(&sub)], vec![]).is_err());
    assert_eq!(db::history(&db).unwrap().len(), 2);
}
#[test]
fn conservative_rules() {
    let r = rules::Rules::new();
    let temp = tempfile::tempdir().unwrap();
    let test = temp.path().join("app.tmp");
    fs::write(&test, b"data").unwrap();
    let m = fs::metadata(&test).unwrap();
    for (p, tag) in [
        (r"C:\Windows\System32\win.tmp", "keep"),
        (r"D:\unknown\old.tmp", "unknown"),
        (r"D:\Documents\a.log", "keep"),
        (r"D:\cache\cat.jpg", "keep"),
        (r"D:\software\a.sys", "keep"),
        (r"D:\projects\test.dll", "keep"),
    ] {
        let mut i = Item::new(Path::new(p), false);
        r.classify(&mut i, Path::new(p), &m);
        assert_eq!(i.tag, tag);
    }
    let mut it = Item::new(&test, false);
    r.classify(&mut it, &test, &m);
    assert_ne!(it.tag, "clean");
    for code in [5, 32, 33, 2] {
        it.fail(std::io::Error::from_raw_os_error(code));
        assert_eq!(it.tag, if code == 2 { "unknown" } else { "blocked" });
    }
    let _lock = fs::OpenOptions::new()
        .read(true)
        .share_mode(0)
        .open(&test)
        .unwrap();
    assert_eq!(platform::probe(&test).unwrap_err().raw_os_error(), Some(32));
}
#[test]
fn unsafe_paths() {
    for p in [
        r"\\server\dir",
        r"\\?\c:\dir",
        r"C:\..\x",
        r"c:\x:y",
        r"C:relative",
        r"c:\bad.\ok",
    ] {
        assert!(platform::normalized(p).is_err())
    }
    let ps = scan::prepare(vec![
        r"C:\Test".into(),
        r"c:\test\file".into(),
        r"C:\test2".into(),
    ])
    .unwrap();
    assert_eq!(ps.len(), 2)
}
#[test]
fn pause_and_cancel() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path().join("db");
    fs::create_dir(&dir).unwrap();
    let data = dir.join("db");
    db::init(&data).unwrap();
    let missing = temp.path().join("missing");
    let job = Arc::new(scan::Job::default());
    scan::start(data.clone(), job.clone(), vec![path(&missing)], vec![]).unwrap();
    let p = finish(&job);
    assert_eq!(p.errors, 1);
    assert_eq!(p.state, "partial");
    scan::start(data, job.clone(), vec![path(&missing)], vec![]).unwrap();
    job.control("pause").unwrap();
    std::thread::sleep(Duration::from_millis(150));
    assert!(job.active());
    job.control("cancel").unwrap();
    assert_eq!(finish(&job).state, "cancelled");
}
#[test]
fn long_names() {
    let temp = tempfile::tempdir().unwrap();
    let mut p = temp.path().to_path_buf();
    for _ in 0..15 {
        p.push("tên dài và có khoảng trống")
    }
    let long = platform::extended(&p);
    fs::create_dir_all(&long).unwrap();
    assert!(platform::guard_dir(&p).is_ok());
}
#[test]
fn active_temp_and_hardlinks() {
    use std::time::SystemTime;
    // Only touch uniquely created fixtures in the system temp directory.
    let f = tempfile::Builder::new()
        .suffix(".tmp")
        .prefix("sift-check-")
        .tempfile()
        .unwrap();
    let p = f.path().to_owned();
    let old = SystemTime::now() - Duration::from_secs(86400 * 21);
    f.as_file().set_modified(old).unwrap();
    let r = rules::Rules::new();
    let classify = || {
        let mut it = Item::new(&p, false);
        r.classify(&mut it, &p, &fs::metadata(&p).unwrap());
        it
    };
    let in_temp = std::env::var("LOCALAPPDATA").is_ok_and(|s| {
        p.parent()
            .unwrap()
            .to_string_lossy()
            .eq_ignore_ascii_case(&format!(r"{s}\Temp"))
    });
    if in_temp {
        assert_eq!(classify().tag, "clean")
    } else {
        assert_ne!(classify().tag, "clean")
    }
    let t = tempfile::tempdir().unwrap();
    fs::hard_link(&p, t.path().join("copy")).unwrap();
    assert_eq!(platform::probe(&p).unwrap(), 2);
    assert_ne!(classify().tag, "clean");
    let mut it = classify();
    it.modified -= 1;
    assert!(current(&it).is_err());
}
#[test]
fn vietnamese_search_and_pagination() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("db");
    db::init(&path).unwrap();
    let c = db::open(&path).unwrap();
    let id = db::create(&c, &[], &[]).unwrap();
    for v in 0..123 {
        let mut i = Item::new(Path::new(&format!(r"C:\TÀI LIỆU\Hình {v}.png")), false);
        i.size = v;
        db::store(&c, id, &i).unwrap()
    }
    let p = db::list(
        &c,
        &db::Filter {
            id,
            q: "tài liệu".into(),
            page: 2,
            desc: true,
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(p.total, 123);
    assert_eq!(p.items.len(), 3);
    assert_eq!(p.items[0].size, 2);
    // Bulk actions are filtered across pages, excluding folders and protected targets.
    for path in [
        r"C:\Windows\Tài liệu\test.txt",
        r"F:\Tài liệu\f.txt",
        r"C:\another\test.txt",
    ] {
        db::store(&c, id, &Item::new(Path::new(path), false)).unwrap();
    }
    c.execute(
        r"INSERT INTO profile(id,drive,serial) VALUES(1,'F:\',7)",
        [],
    )
    .unwrap();
    let pick = db::selectable(
        &c,
        &db::Filter {
            id,
            q: "tài liệu".into(),
            page: 1,
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(pick.len(), 123);
}
#[test]
fn restart_manager_on_fixture() {
    let t = tempfile::tempdir().unwrap();
    let p = t.path().join("test.txt");
    fs::write(&p, b"Sift").unwrap();
    assert!(platform::using_processes(&path(&p)).is_ok());
}

#[test]
fn reparse_fixture_when_present() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join(".qa")
        .join("Specimen");
    if !root.join("Linked").is_dir() {
        return;
    }
    let temp = tempfile::tempdir().unwrap();
    let db_path = temp.path().join("db");
    db::init(&db_path).unwrap();
    let job = Arc::new(scan::Job::default());
    let id = scan::start(db_path.clone(), job.clone(), vec![path(&root)], vec![]).unwrap();
    let p = finish(&job);
    assert_eq!((p.files, p.dirs, p.skipped, p.errors), (5, 2, 1, 0));
    let c = db::open(&db_path).unwrap();
    let results = db::list(
        &c,
        &db::Filter {
            id,
            mode: "issues".into(),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(results.total, 1);
    assert!(results.items[0].dir);
    assert_eq!(results.items[0].why, "link");
    let files = db::list(
        &c,
        &db::Filter {
            id,
            mode: "files".into(),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(files.total, p.files);
    assert!(!files.items.iter().any(|i| i.name == "Outside.txt"));
}
#[test]
fn batch_boundary_and_resume() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("samples");
    let storage = temp.path().join("storage");
    fs::create_dir(&root).unwrap();
    fs::create_dir(&storage).unwrap();
    let file = storage.join("db");
    db::init(&file).unwrap();
    for n in 0..2000 {
        fs::write(root.join(format!("mẫu-{n}.txt")), b"data").unwrap();
    }
    let job = Arc::new(scan::Job::default());
    let id = scan::start(file.clone(), job.clone(), vec![path(&root)], vec![]).unwrap();
    job.control("pause").unwrap();
    let start = Instant::now();
    while job.status().state != "paused" {
        assert!(start.elapsed().as_secs() < 10);
        std::thread::sleep(Duration::from_millis(10));
    }
    job.control("resume").unwrap();
    let p = finish(&job);
    assert_eq!((p.files, p.bytes, p.errors, p.skipped), (2000, 8000, 0, 0));
    let c = db::open(&file).unwrap();
    let last = db::list(
        &c,
        &db::Filter {
            id,
            mode: "files".into(),
            page: 33,
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(last.items.len(), 20);
    assert_eq!(fs::read(root.join("mẫu-1999.txt")).unwrap(), b"data");
}
