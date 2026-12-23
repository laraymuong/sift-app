import { t, catalog } from "./lang";
import { useState, useEffect, useRef, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import {
  LayoutGrid,
  History,
  Settings2,
  Archive,
  Sun,
  Moon,
  CircleHelp,
  RefreshCw,
  Minus,
  Square,
  X,
  ScanLine,
  ChevronRight,
  Trash2,
  FolderClock,
  ScrollText,
  RotateCcw,
  FileSearch,
} from "lucide-react";
import {
  win,
  native,
  call,
  fmt,
  size,
  date,
  states,
  type Scan,
  type Drive,
  type Progress,
  type View,
} from "./api";
import { Boot, LanguagePicker, StorageSettings, type Profile } from "./Setup";
import { language, subscribe } from "./lang";
import { Home, Scanning } from "./Home";
import { AnalysisSettings, preference } from "./AnalysisSettings";
import { VaultPage, useVault } from "./Vault";
import { Results } from "./Results";
import { Empty, Modal } from "./ui";
import "@fontsource-variable/manrope";
import "./style.css";

const titles = catalog(() => ({
  home: t("Tổng quan"),
  results: t("Kết quả quét"),
  history: t("Lịch sử"),
  vault: "Vault",
  scan: t("Tiến trình quét"),
  settings: t("Cài đặt"),
}));
const themeKey = "sift-theme";
type Theme = "light" | "dark";
function ThemeSwitch({
  theme,
  change,
}: {
  theme: Theme;
  change: (s: Theme) => void;
}) {
  return (
    <div className="theme inset">
      {(["light", "dark"] as const).map((k) => {
        const label = k === "light" ? t("Chế độ sáng") : t("Chế độ tối");
        return (
          <button
            key={k}
            aria-label={label}
            aria-pressed={theme === k}
            title={label}
            onClick={() => change(k)}
          >
            {k === "light" ? <Sun /> : <Moon />}
          </button>
        );
      })}
    </div>
  );
}
function App({ initial }: { initial: Profile }) {
  const [profile, setProfile] = useState(initial);
  const allowed = (path: string, drive = profile.drive) =>
    !drive || !path.toUpperCase().startsWith(drive);
  const [theme, setTheme] = useState<Theme>(() =>
    localStorage.getItem(themeKey) === "dark" ? "dark" : "light",
  );
  const [view, setView] = useState<View>("home"),
    [drives, setDrives] = useState<Drive[]>([]),
    [selected, setSelected] = useState<string[]>([]),
    [excludes, setExcludes] = useState<string[]>([]);
  const [history, setHistory] = useState<Scan[]>([]),
    [id, current] = useState(0),
    [p, setP] = useState<Progress>();
  const [analysis, setAnalysis] = useState(preference),
    [help, setHelp] = useState(false),
    [busy, setBusy] = useState(false),
    [refreshing, refresh] = useState(false);
  const [confirm, setConfirm] = useState<"stop" | "close" | Scan>(),
    [toast, setToast] = useState("");
  const timer = useRef<number>(0),
    main = useRef<HTMLElement>(null);
  const notify = (s: string) => {
    setToast(s);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast(""), 4300);
  };
  const active = p && ["running", "paused"].includes(p.state);
  const scan =
    history.find((h) => h.id === id) ||
    history.find((h) => h.state !== "running");
  const navigate = (page: View) => {
    setView(page);
    main.current?.scrollTo(0, 0);
  };
  const load = () =>
    call<Scan[]>("history")
      .then(setHistory)
      .catch((e) => notify(String(e)));
  const reload = async () => {
    refresh(true);
    try {
      const ds = await call<Drive[]>("drives");
      setDrives(ds);
      setSelected((old) =>
        old.filter((p) => p.length > 3 || ds.some((d) => d.root === p)),
      );
    } catch (e) {
      notify(String(e));
    } finally {
      setTimeout(() => refresh(false), 400);
    }
  };
  useEffect(() => {
    reload();
    load();
    if (native)
      call<Progress>("progress").then((d) => {
        if (["paused", "running"].includes(d.state)) {
          setP(d);
          navigate("scan");
        }
      });
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem(themeKey, theme);
    win?.setTheme(theme).catch(() => {});
  }, [theme]);
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let next = 0;
    async function poll() {
      try {
        const v = await call<Progress>("progress");
        if (cancelled) return;
        setP(v);
        if (!["running", "paused"].includes(v.state)) {
          await load();
          current(v.id);
          setConfirm(undefined);
          navigate("results");
          if (v.message) notify(t(v.message));
          return;
        }
      } catch (e) {
        notify(String(e));
      }
      if (!cancelled) next = window.setTimeout(poll, 300);
    }
    poll();
    return () => {
      cancelled = true;
      clearTimeout(next);
    };
  }, [active, p?.id]);
  const start = async () => {
    setBusy(true);
    try {
      const id = await call<number>("start", { roots: selected, excludes });
      setP({
        id,
        files: 0,
        dirs: 0,
        skipped: 0,
        errors: 0,
        state: "running",
        bytes: 0,
        current: selected[0],
        elapsed: 0,
        message: "",
      });
      navigate("scan");
    } catch (e) {
      notify(String(e));
    } finally {
      setBusy(false);
    }
  };
  const action = async () => {
    const c = confirm;
    setConfirm(undefined);
    try {
      if (c === "close" || c === "stop") {
        await call("control", { action: "cancel" });
        if (c === "close") {
          while (
            ["running", "paused"].includes(
              (await call<Progress>("progress")).state,
            )
          )
            await new Promise((r) => setTimeout(r, 100));
          win?.close();
        }
      } else if (c) {
        await call("forget", { id: c.id });
        await load();
        notify(t("Đã bỏ bản ghi lịch sử."));
      }
    } catch (e) {
      notify(String(e));
    }
  };
  const vault = useVault(
    notify,
    reload,
    !!active,
    profile.drive,
    drives.find((d) => d.root === profile.drive)?.free,
  );
  const nav = (page: View, Icon: typeof LayoutGrid) => (
    <button
      title={titles[page]}
      key={page}
      aria-current={view === page ? "page" : undefined}
      className={"nav " + (view === page ? "here" : "")}
      onClick={() => navigate(page)}
    >
      <Icon />
      <span>{titles[page]}</span>
    </button>
  );
  const now = view === "home" && active ? "scan" : view;
  return (
    <div className="shell">
      <div
        className="titlebar"
        data-tauri-drag-region
        onDoubleClick={(e) => {
          if (e.target === e.currentTarget) win?.toggleMaximize();
        }}
      >
        <button aria-label={t("Thu nhỏ")} onClick={() => win?.minimize()}>
          <Minus />
        </button>
        <button
          aria-label={t("Phóng to hoặc khôi phục")}
          onClick={() => win?.toggleMaximize()}
        >
          <Square />
        </button>
        <button
          className="exit"
          aria-label={t("Đóng ứng dụng")}
          onClick={() => (active ? setConfirm("close") : win?.close())}
        >
          <X />
        </button>
      </div>
      <aside>
        <div className="logo">
          <img src="/sift.svg" alt="" />
          <b>Sift</b>
        </div>
        <nav>
          {nav(active ? "scan" : "home", active ? ScanLine : LayoutGrid)}
          {nav("results", FileSearch)}
          {nav("vault", Archive)}
          {nav("history", History)}
        </nav>
        <div className="spacer" />
        <nav>
          {nav("settings", Settings2)}
          <button
            className="nav"
            title={t("Hướng dẫn")}
            onClick={() => setHelp(true)}
          >
            <CircleHelp />
            <span>{t("Hướng dẫn")}</span>
          </button>
        </nav>
      </aside>
      <main ref={main}>
        <div className="wrap enter" key={now}>
          <header className="row spread">
            <h1>{titles[now]}</h1>
            <div className="row">
              {(view === "home" || view === "vault") && (
                <button
                  title={t("Làm mới ổ đĩa")}
                  className="icon soft"
                  onClick={() => {
                    reload();
                    vault.reload();
                  }}
                  disabled={refreshing}
                >
                  <RefreshCw className={refreshing ? "spin" : ""} />
                </button>
              )}
              <ThemeSwitch theme={theme} change={setTheme} />
            </div>
          </header>
          {view === "home" && !active && (
            <Home
              reserved={profile.drive}
              {...{
                drives,
                selected,
                setSelected,
                excludes,
                setExcludes,
                start,
                busy,
                notify,
              }}
            />
          )}
          {now === "scan" && p && (
            <Scanning p={p} stop={() => setConfirm("stop")} notify={notify} />
          )}
          {view === "results" &&
            (scan ? (
              <Results
                key={scan.id}
                scan={scan}
                history={history}
                notify={notify}
                analysis={analysis}
                vault={vault}
              />
            ) : (
              <Empty>
                <ScrollText />
                <h2>{t("Chưa có kết quả")}</h2>
                <p>{t("Chọn ổ đĩa hoặc thư mục để bắt đầu phân tích.")}</p>
                <button
                  className="primary"
                  onClick={() => navigate(active ? "scan" : "home")}
                >
                  {active ? t("Xem tiến trình") : t("Chọn vị trí quét")}
                </button>
              </Empty>
            ))}
          {view === "history" &&
            (history.length ? (
              <>
                <p className="hint">
                  {t(
                    "Kết quả được lưu trên máy. Mở một lần quét để xem lại hoặc so sánh trong Bộ lọc.",
                  )}
                </p>
                <section className="surface history">
                  {history.map((h) => (
                    <div key={h.id} className="row history-line">
                      <button
                        className="record"
                        onClick={() => {
                          if (h.state === "running") navigate("scan");
                          else {
                            current(h.id);
                            navigate("results");
                          }
                        }}
                      >
                        <FolderClock />
                        <span>
                          <b className="truncate" title={h.roots.join(", ")}>
                            {h.roots.join(", ")}
                          </b>
                          <small>
                            {date(h.ts)} · {fmt(h.files)}
                            {t(" tệp", h.files)}
                          </small>
                        </span>
                        <span>
                          {size(h.bytes)}
                          <small>{states[h.state]}</small>
                        </span>
                        <ChevronRight />
                      </button>
                      <button
                        className="icon"
                        title={t("Dùng lại phạm vi")}
                        disabled={!!active}
                        onClick={() => {
                          setSelected(h.roots.filter((p) => allowed(p)));
                          setExcludes(h.excludes);
                          navigate("home");
                        }}
                      >
                        <RotateCcw />
                      </button>
                      <button
                        className="icon"
                        title={t("Bỏ bản ghi")}
                        disabled={h.state === "running"}
                        onClick={() => setConfirm(h)}
                      >
                        <Trash2 />
                      </button>
                    </div>
                  ))}
                </section>
              </>
            ) : (
              <Empty>
                <History />
                <h2>{t("Chưa có lần quét nào")}</h2>
                <p>{t("Kết quả lần quét đầu tiên sẽ xuất hiện tại đây.")}</p>
                <button
                  className="primary"
                  onClick={() => navigate(active ? "scan" : "home")}
                >
                  {active ? t("Xem tiến trình") : t("Chọn vị trí quét")}
                </button>
              </Empty>
            ))}
          {view === "vault" && (
            <VaultPage
              vault={vault}
              drive={drives.find((d) => d.root === profile.drive)}
            />
          )}
          {view === "settings" && (
            <div className="settings">
              <section className="surface row spread">
                <div>
                  <h2>{t("Giao diện")}</h2>
                  <p>{t("Sift ghi nhớ lựa chọn trên máy này.")}</p>
                </div>
                <ThemeSwitch theme={theme} change={setTheme} />
              </section>
              <section className="surface row spread">
                <h2>{t("Ngôn ngữ")}</h2>
                <LanguagePicker />
              </section>
              <StorageSettings
                profile={profile}
                locked={!!active || vault.live.size > 0 || vault.automatic}
                save={(p) => {
                  setProfile(p);
                  setSelected((prev) =>
                    prev.filter((s) => allowed(s, p.drive)),
                  );
                  reload();
                }}
              />
              <AnalysisSettings selection={analysis} apply={setAnalysis} />
              <p className="about">Sift 1.3.0 · Windows x64</p>
            </div>
          )}
        </div>
      </main>
      {vault.dialog}
      {help && (
        <Modal title={t("Sử dụng Sift")} close={() => setHelp(false)}>
          <h3>{t("1. Chọn nơi quét")}</h3>
          <p>{t("Chọn ổ đĩa hoặc thêm thư mục. Bấm Bắt đầu quét.")}</p>
          <h3>{t("2. Xem kết quả")}</h3>
          <p>
            {t(
              "Bấm vào tệp để xem lý do phân loại. Nếu dùng AI, kiểm tra dữ liệu trước khi gửi.",
            )}
          </p>
          <h3>{t("3. Chuyển vào Vault")}</h3>
          <p>
            {t(
              "Tích chọn tệp rồi bấm Archive. Chọn ổ Vault trong Cài đặt nếu cần.",
            )}
          </p>
          <h3>{t("4. Hoàn lại hoặc xóa")}</h3>
          <p>
            {t(
              "Trong Vault, chọn thao tác và thời điểm. Xóa bản lưu sẽ bỏ qua Thùng rác.",
            )}
          </p>
          <h3>{t("5. Quét lại")}</h3>
          <p>
            {t(
              "Dùng lại phạm vi trong Lịch sử. Mở Bộ lọc để so sánh hai lần quét.",
            )}
          </p>
        </Modal>
      )}
      {confirm && (
        <Modal
          title={
            typeof confirm === "string"
              ? t("Dừng quét") + (confirm === "close" ? t(" và thoát?") : "?")
              : t("Bỏ bản ghi khỏi lịch sử?")
          }
          close={() => setConfirm(undefined)}
        >
          <p>
            {typeof confirm === "string"
              ? t("Các mục đã xử lý sẽ được lưu thành kết quả chưa hoàn tất.")
              : t("Bản ghi ngày ") +
                date(confirm.ts) +
                t(" sẽ bị xóa khỏi Sift. Tệp gốc vẫn được giữ nguyên.")}
          </p>
          <div className="row end">
            <button className="soft" onClick={() => setConfirm(undefined)}>
              {t("Quay lại")}
            </button>
            <button className="primary" onClick={action}>
              {typeof confirm === "string" ? t("Dừng quét") : t("Bỏ bản ghi")}
            </button>
          </div>
        </Modal>
      )}
      {toast && (
        <div className="toast" role="status" onClick={() => setToast("")}>
          {toast}
        </div>
      )}
    </div>
  );
}
document.documentElement.dataset.theme =
  localStorage.getItem(themeKey) === "dark" ? "dark" : "light";
function Root() {
  useSyncExternalStore(subscribe, language);
  return <Boot open={(initial) => <App initial={initial} />} />;
}
createRoot(document.getElementById("root")!).render(<Root />);
