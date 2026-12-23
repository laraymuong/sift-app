import { t, language } from "./lang";
import { useState } from "react";
import {
  Check,
  Plus,
  FolderPlus,
  FolderMinus,
  Folder,
  HardDrive,
  ScanLine,
  X,
  Usb,
  Pause,
  Play,
  Square,
  ShieldCheck,
  LoaderCircle,
} from "lucide-react";
import { call, type Drive, type Progress, fmt, size, time } from "./api";
import { useRise, risingSize } from "./motion";
import { Modal, Empty } from "./ui";

function Gauge({ percent }: { percent: number }) {
  const r = 81,
    c = Math.PI * 2 * r,
    angle = (percent / 100 - 0.25) * Math.PI * 2;
  return (
    <div className="gauge" aria-label={fmt(percent, 1) + t("% đã dùng")}>
      <svg viewBox="0 0 200 200" aria-hidden>
        <defs>
          <linearGradient id="meter" x1="0" y1=".1" x2="1" y2=".8">
            <stop stopColor="#61baff" />
            <stop offset=".52" stopColor="#368dff" />
            <stop offset="1" stopColor="#2455e8" />
          </linearGradient>
        </defs>
        <circle
          className="track"
          cx="100"
          cy="100"
          r={r}
          strokeWidth="14"
          fill="none"
        />
        {percent > 0 && (
          <circle
            cx="100"
            cy="100"
            r={r}
            fill="none"
            stroke="url(#meter)"
            strokeLinecap="round"
            strokeWidth="14"
            strokeDasharray={(c * percent) / 100 + " " + c}
            transform="rotate(-90 100 100)"
          />
        )}
        {Array.from({ length: 60 }, (_, i) => (
          <line
            key={i}
            x1="100"
            x2="100"
            y1="5"
            y2={i % 5 === 0 ? 10 : 8}
            className={(i * 100) / 60 <= percent ? "tick on" : "tick"}
            transform={"rotate(" + i * 6 + " 100 100)"}
          />
        ))}
        {percent > 0 && (
          <circle
            cx={100 + r * Math.cos(angle)}
            cy={100 + r * Math.sin(angle)}
            r={4.3}
            fill="#fff"
          />
        )}
      </svg>
      <div className="dial">
        <b>
          {fmt(percent)}
          <span>%</span>
        </b>
        <span>{t("Đã dùng")}</span>
      </div>
    </div>
  );
}
type Props = {
  reserved: string;
  drives: Drive[];
  selected: string[];
  setSelected: (x: string[]) => void;
  excludes: string[];
  setExcludes: (x: string[]) => void;
  start: () => void;
  busy: boolean;
  notify: (s: string) => void;
};
export function Home({
  reserved,
  drives,
  selected,
  setSelected,
  excludes,
  setExcludes,
  start,
  busy,
  notify,
}: Props) {
  const [edit, setEdit] = useState(false);
  const [manual, setManual] = useState(false),
    [input, setInput] = useState(""),
    [issue, error] = useState("");
  const total = drives.reduce((n, d) => n + d.total, 0),
    free = drives.reduce((n, d) => n + d.free, 0);
  const ratio = useRise(total > 0, 1350);
  const animated = (n: number) => risingSize(n, ratio);
  const folders = selected.filter((s) => !drives.some((d) => d.root === s));
  const addRoot = (s: string) => {
    const prefix = s.toLowerCase().replace(/\\?$/, "\\");
    setSelected([
      ...selected.filter((v) => !v.toLowerCase().startsWith(prefix)),
      s,
    ]);
  };
  const toggle = (s: string) =>
    selected.includes(s)
      ? setSelected(selected.filter((v) => v !== s))
      : addRoot(s);
  const pick = async (exclude = false, path?: string) => {
    const alert = (s: string) => (path ? error(s) : notify(s));
    try {
      const value = path
        ? await call<string>("folder", { path })
        : await call<string | null>("pick", { english: language() === "en" });
      if (!value) return;
      const dir = value.charAt(0).toUpperCase() + value.slice(1);
      if (reserved && dir.toUpperCase().startsWith(reserved)) {
        alert(t("Ổ Vault đã được loại khỏi phạm vi quét."));
        return;
      }
      const items = exclude ? excludes : selected;
      if (items.some((v) => v.toLowerCase() === dir.toLowerCase())) {
        alert(t("Đã có trong danh sách."));
        return;
      }
      if (
        !exclude &&
        items.some((v) =>
          (dir + "\\")
            .toLowerCase()
            .startsWith(v.toLowerCase().replace(/\\?$/, "\\")),
        )
      ) {
        alert(
          t(
            "Thư mục đã nằm trong phạm vi quét. Bỏ chọn ổ đĩa để chỉ quét thư mục.",
          ),
        );
        return;
      }
      if (exclude) setExcludes([...items, dir]);
      else {
        addRoot(dir);
        setManual(false);
        setInput("");
        requestAnimationFrame(() =>
          document
            .querySelector(".scan-actions")
            ?.scrollIntoView({ block: "nearest" }),
        );
      }
    } catch (e) {
      alert(String(e));
    }
  };
  return (
    <div className="home">
      <section className="surface overview">
        <Gauge percent={total ? (100 * ratio * (total - free)) / total : 0} />
        <div className="numbers">
          <div>{t("Tổng dung lượng")}</div>
          <strong>{total ? animated(total) : "—"}</strong>
          <div className="legend">
            <span>
              <i />
              {t("Đã dùng")}
            </span>
            <b>{animated(total - free)}</b>
          </div>
          <div className="legend">
            <span>
              <i />
              {t("Còn trống")}
            </span>
            <b>{animated(free)}</b>
          </div>
        </div>
        <div className="hardware">
          <img src="/drives.png" alt="" />
        </div>
      </section>
      <div className="row spread scope-title">
        <div>
          <h2>{t("Phạm vi quét")}</h2>
          {reserved && (
            <small className="scope-note">
              {t("Đã loại ổ Vault · ")}
              {reserved}Sift Vault
            </small>
          )}
        </div>
        <div className="row">
          <button
            className="plain"
            onClick={() => {
              error("");
              setManual(true);
            }}
          >
            {t("Nhập đường dẫn")}
          </button>
          <button className="soft" onClick={() => pick()}>
            <FolderPlus />
            {t("Thêm thư mục")}
          </button>
        </div>
      </div>
      <section className="surface devices">
        {!drives.length && !folders.length && (
          <Empty>{t("Không tìm thấy ổ đĩa sẵn sàng. Hãy thử làm mới.")}</Empty>
        )}
        {drives
          .filter((d) => d.root !== reserved)
          .map((d) => {
            const pct = (100 * (d.total - d.free)) / d.total;
            const checked = selected.includes(d.root);
            const Icon = d.kind === "Ổ rời" ? Usb : HardDrive;
            return (
              <button
                key={d.root}
                role="checkbox"
                aria-checked={checked}
                className={"device " + (checked ? "chosen" : "")}
                onClick={() => toggle(d.root)}
              >
                <span className="disk-icon">
                  <Icon size={26} />
                </span>
                <span className="drive-name">
                  <b className="truncate" title={d.name}>
                    {d.name || (d.system ? "Windows" : t("Ổ đĩa"))} (
                    {d.root.slice(0, 2)})
                  </b>
                  <small>{[t(d.kind), d.fs].filter(Boolean).join(" · ")}</small>
                </span>
                <span className="usage">
                  <span className="row spread">
                    <small>
                      {animated(d.total - d.free)} / {animated(d.total)}
                    </small>
                    <b>{fmt(pct * ratio, 1)}%</b>
                  </span>
                  <span className="bar">
                    <i
                      className={pct >= 90 ? "full" : ""}
                      style={{
                        width: pct + "%",
                        transform: "scaleX(" + ratio + ")",
                      }}
                    />
                  </span>
                </span>
                <span className="free">
                  <b>{animated(d.free)}</b>
                  <small>{t("Còn trống")}</small>
                </span>
                <span className="check">
                  {checked && <Check size={15} strokeWidth={3} />}
                </span>
              </button>
            );
          })}
        {folders.map((p) => (
          <button
            key={p}
            className="device chosen"
            title={t("Bỏ thư mục")}
            onClick={() => toggle(p)}
          >
            <span className="disk-icon">
              <Folder />
            </span>
            <span className="truncate" style={{ gridColumn: "2 / -2" }}>
              {p}
            </span>
            <X size={16} />
          </button>
        ))}
      </section>
      <footer className="row spread scan-actions">
        <button className="plain" onClick={() => setEdit(true)}>
          <FolderMinus />
          {t("Loại trừ")}
          {excludes.length ? " (" + excludes.length + ")" : ""}
        </button>
        <div className="row go">
          <span>
            {selected.length
              ? t("Đã chọn ") + selected.length + t(" vị trí", selected.length)
              : t("Chọn ổ đĩa hoặc thư mục")}
          </span>
          <button
            className="primary"
            disabled={busy || selected.length === 0}
            onClick={start}
          >
            {busy ? <LoaderCircle className="spin" /> : <ScanLine />}
            {t("Bắt đầu quét")}
          </button>
        </div>
      </footer>
      {manual && (
        <Modal title={t("Nhập đường dẫn")} close={() => setManual(false)}>
          <p>{t("Nhập hoặc dán đường dẫn đầy đủ tới thư mục trên máy này.")}</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              pick(false, input);
            }}
          >
            <input
              className="inset path-input"
              autoFocus
              value={input}
              onChange={(e) => setInput(e.target.value)}
              aria-label={t("Đường dẫn thư mục")}
              placeholder="C:\Users\…"
            />
            {issue && <p className="warning">{issue}</p>}
            <div className="row end">
              <button
                type="submit"
                disabled={!input.trim()}
                className="primary"
              >
                {t("Thêm thư mục")}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {edit && (
        <Modal title={t("Loại trừ thư mục")} close={() => setEdit(false)}>
          <p>
            {t(
              "Trong lần quét tiếp theo, Sift sẽ bỏ qua các vị trí dưới đây cùng toàn bộ nội dung bên trong.",
            )}
          </p>
          {excludes.map((s) => (
            <div className="row spread pathline" key={s}>
              <span>{s}</span>
              <button
                className="icon"
                aria-label={t("Bỏ loại trừ")}
                onClick={() => setExcludes(excludes.filter((v) => v !== s))}
              >
                <X />
              </button>
            </div>
          ))}
          <div className="row spread end">
            <button className="soft" onClick={() => pick(true)}>
              <Plus />
              {t("Thêm vị trí")}
            </button>
            <button className="primary" onClick={() => setEdit(false)}>
              Xong
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

export function Scanning({
  p,
  stop,
  notify,
}: {
  p: Progress;
  stop: () => void;
  notify: (s: string) => void;
}) {
  const paused = p.state === "paused";
  return (
    <section className={"surface scanning " + (paused ? "paused" : "")}>
      <div className="radar">
        <ScanLine size={62} />
      </div>
      <h2>{paused ? t("Đã tạm dừng") : t("Đang phân tích ổ đĩa")}</h2>
      <div className="truncate path" title={p.current}>
        {p.current}
      </div>
      <div className="line">
        <i />
      </div>
      <div className="row scan-nums">
        {[
          [fmt(p.files), t("Tệp")],
          [fmt(p.dirs), t("Thư mục")],
          [size(p.bytes), t("Dung lượng")],
          [time(p.elapsed), t("Thời gian")],
        ].map(([value, label]) => (
          <div key={label}>
            <b>{value}</b>
            <small>{label}</small>
          </div>
        ))}
      </div>
      <p>
        {fmt(p.skipped)}
        {t(" mục bỏ qua · ")}
        {fmt(p.errors)}
        {t(" lỗi truy cập")}
      </p>
      <div className="row">
        <button className="soft" onClick={stop}>
          <Square />
          {t("Hủy quét")}
        </button>
        <button
          className="primary"
          onClick={() =>
            call("control", { action: paused ? "resume" : "pause" }).catch(
              (e) => notify(String(e)),
            )
          }
        >
          {paused ? <Play /> : <Pause />}
          {paused ? t("Tiếp tục") : t("Tạm dừng")}
        </button>
      </div>
      <small className="row">
        <ShieldCheck size={16} />
        {t("Khi quét, Sift chỉ đọc siêu dữ liệu của tệp.")}
      </small>
    </section>
  );
}
