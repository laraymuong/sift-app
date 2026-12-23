import { t } from "./lang";
import { useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Search,
  SlidersHorizontal,
  Download,
  Copy,
  FolderOpen,
  Info,
  ScanSearch,
  ChevronRight as Next,
  X,
  LoaderCircle,
  ArrowUpRight,
  FolderTree,
  TriangleAlert,
  Archive,
} from "lucide-react";
import {
  call,
  date,
  fmt,
  size,
  kinds,
  reasons,
  trust,
  states,
  type Item,
  type Page,
  type Stats,
  type Scan,
  tags,
} from "./api";
import { type Analysis, providerName } from "./AnalysisSettings";
import { type Vault, ArchiveAction, archiveReason } from "./Vault";
import { Toolbar, useSelection, type Target } from "./Bulk";
import { language } from "./lang";
import { useRise, risingSize } from "./motion";
import { Modal, Empty, Kind, Tag } from "./ui";
type Note = (text: string) => void;
const base = {
  q: "",
  mode: "files",
  tag: "",
  drive: "",
  trust: "",
  kind: "",
  app: "",
  folder: "",
  sort: "size",
  desc: true,
  page: 0,
  previous: 0,
};
type Filter = typeof base;
type Check = { processes: string[] | null; code: string };
type Answer = {
  decision: "keep" | "review" | "removable" | "unknown";
  advice: string;
  description: string;
  impact: string;
  uncertain: boolean;
};
function Detail({
  i,
  close,
  browse,
  analysis,
  archived,
}: {
  i: Item;
  close: () => void;
  browse: (p: string) => void;
  analysis: Analysis;
  archived: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const [check, setCheck] = useState<Check>(),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(false);
  const [text, questionText] = useState(""),
    [path, includePath] = useState(false),
    [length, setLength] = useState(
      localStorage.getItem("sift-answer") || "normal",
    );
  const [preview, setPreview] = useState<Record<string, unknown>>(),
    [answer, setAnswer] = useState<Answer>(),
    [aiError, setAiError] = useState(""),
    [thinking, setThinking] = useState(false);
  const can = !archived && !["error", "skip"].includes(i.issue);
  const inspect = () => {
    setLoading(true);
    setError("");
    call<Check>("inspect", { id: i.id })
      .then(setCheck)
      .catch((e) => setError(String(e)))
      .finally(() => setLoading(false));
  };
  useEffect(() => {
    if (can && !i.dir) inspect();
  }, [i.id]);
  const status = archived
    ? "archived"
    : error
      ? "changed"
      : check?.processes?.length
        ? "busy"
        : (check?.code ?? "unknown");
  const reset = () => {
    setPreview(undefined);
    setAnswer(undefined);
    setAiError("");
  };
  useEffect(() => {
    reset();
  }, [status]);
  const ask = async () => {
    if (!analysis) return;
    setAiError("");
    setThinking(true);
    try {
      const question = {
        text,
        path,
        length,
        status,
        english: language() === "en",
      };
      if (!preview)
        setPreview(
          await call<Record<string, unknown>>("preview_ai", {
            id: i.id,
            question,
          }),
        );
      else
        setAnswer(
          await call<Answer>("explain", {
            id: i.id,
            ...analysis,
            question,
            preview,
          }),
        );
    } catch (e) {
      setAiError(String(e));
    } finally {
      setThinking(false);
    }
  };
  const action = (properties: boolean) =>
    call("show_in_windows", { id: i.id, properties }).catch((e) =>
      setError(String(e)),
    );
  const blob = /\\models\\blobs\\sha256-[a-f\d]{64}$/i.test(i.path);
  const [label, usage] = blob
      ? [
          t("Khối dữ liệu mô hình"),
          t(
            "Lưu dữ liệu được nhận dạng bằng mã băm, chẳng hạn trọng số hoặc cấu hình.",
          ),
        ]
      : kinds[i.kind],
    [why, impact] = reasons[blob ? "model_blob" : i.why] || reasons.unknown;
  const risk =
    error ||
    check?.processes?.length ||
    ["locked", "links", "denied", "unknown"].includes(check?.code || "");
  return (
    <Modal side title={t("Chi tiết mục")} close={close}>
      <div className="item-title">
        <Kind kind={i.kind} />
        <h2>{i.name}</h2>
      </div>
      <p className="fullpath">{i.path}</p>
      {archived && (
        <p className="warning">
          {t("Đã chuyển vào Vault. Đây là thông tin lúc quét.")}
        </p>
      )}
      <div className="row actions">
        <button className="soft" disabled={!can} onClick={() => action(false)}>
          <FolderOpen />
          {t("Vị trí")}
        </button>
        <button className="soft" disabled={!can} onClick={() => action(true)}>
          <Info />
          {t("Thuộc tính")}
        </button>
        <button
          className="soft"
          onClick={() =>
            navigator.clipboard
              .writeText(i.path)
              .then(() => setCopied(true))
              .catch(() => setError(t("Không thể sao chép.")))
          }
        >
          <Copy />
          {copied ? t("Đã sao chép") : t("Sao chép")}
        </button>
      </div>
      <dl>
        <dt>{t("Loại")}</dt>
        <dd>{label}</dd>
        <dt>{t("Dung lượng")}</dt>
        <dd>{size(i.size, 2)}</dd>
        {i.modified > 0 && (
          <>
            <dt>{t("Sửa lần cuối")}</dt>
            <dd>{date(i.modified)}</dd>
          </>
        )}
        {i.dir && (
          <>
            <dt>{t("Mục con đã quét")}</dt>
            <dd>{fmt(i.children)}</dd>
          </>
        )}
        <dt>{t("Độ tin cậy")}</dt>
        <dd>{trust[i.trust]}</dd>
      </dl>
      {i.dir && i.children > 0 && (
        <button className="plain" onClick={() => browse(i.path)}>
          <FolderTree />
          {t("Xem nội dung đã quét")}
          <Next />
        </button>
      )}
      {i.issue === "partial" && (
        <p className="warning">
          {t(
            "Số liệu chưa đầy đủ vì có mục con bị bỏ qua hoặc không đọc được.",
          )}
        </p>
      )}
      <section className="verdict inset">
        <div className="row spread">
          <Tag tag={blob && i.tag === "unknown" ? "keep" : i.tag} />
          <small>{blob ? t("Theo đường dẫn") : t("Lúc quét")}</small>
        </div>
        <p>{why}</p>
        <p>{impact}</p>
      </section>
      <section className="explain">
        <h3>{t("Công dụng thường gặp")}</h3>
        <p>{usage}</p>
        <h3>{t("Liên quan trên máy này")}</h3>
        <p>
          {i.app
            ? i.why === "installed"
              ? i.app + t(" · Khớp thư mục cài đặt trong Registry.")
              : i.app + t(" · Suy luận từ vị trí lưu trữ.")
            : t("Chưa xác định được ứng dụng liên quan.")}
        </p>
        {!i.dir && can && (
          <>
            <h3>{t("Kiểm tra hiện tại")}</h3>
            {loading ? (
              <p>{t("Đang hỏi Windows…")}</p>
            ) : (
              check && (
                <>
                  <p>
                    {check.processes?.length
                      ? t("Restart Manager ghi nhận ") +
                        check.processes.join(", ")
                      : check.processes
                        ? t("Chưa xác định được ứng dụng đang sử dụng.")
                        : t(
                            "Restart Manager không cung cấp dữ liệu tiến trình.",
                          )}
                  </p>
                  {check.code !== "open" && (
                    <p>
                      {
                        {
                          locked: t("Windows báo tệp đang bị khóa."),
                          denied: t("Windows từ chối quyền xóa."),
                          links: t("Dữ liệu có nhiều liên kết cứng."),
                          unknown: t("Không xác minh được quyền truy cập."),
                        }[check.code]
                      }
                    </p>
                  )}
                  {!!risk && (
                    <b className="warning">
                      {t("Hãy giữ lại tệp ở trạng thái hiện tại.")}
                    </b>
                  )}
                </>
              )
            )}
            <button className="plain" disabled={loading} onClick={inspect}>
              <ScanSearch />
              {t("Kiểm tra lại")}
            </button>
          </>
        )}
        {error && <p className="warning">{error}</p>}
      </section>
      <section className="explain">
        <h3>{t("Giải thích bằng AI")}</h3>
        {!analysis ? (
          <p>
            {t(
              "Chọn Local AI hoặc API key trong Cài đặt để bổ sung giải thích.",
            )}
          </p>
        ) : (
          <>
            <small>
              {providerName(analysis)} · {analysis.model}
            </small>
            {!answer && (
              <div className="ask">
                <textarea
                  className="inset"
                  aria-label={t("Câu hỏi cho AI")}
                  maxLength={400}
                  rows={3}
                  placeholder={t(
                    "Tệp này dùng để làm gì? Có thể xóa hoặc chuyển đi không?",
                  )}
                  value={text}
                  disabled={thinking}
                  onChange={(e) => {
                    questionText(e.target.value);
                    reset();
                  }}
                />
                <div className="row spread">
                  <small>{text.length} / 400</small>
                  <select
                    value={length}
                    aria-label={t("Độ dài câu trả lời")}
                    disabled={thinking}
                    onChange={(e) => {
                      setLength(e.target.value);
                      localStorage.setItem("sift-answer", e.target.value);
                      reset();
                    }}
                  >
                    <option value="short">{t("Ngắn · 300 ký tự")}</option>
                    <option value="normal">{t("Vừa · 600 ký tự")}</option>
                    <option value="long">{t("Chi tiết · 1.050 ký tự")}</option>
                  </select>
                </div>
                <label className="row acknowledge">
                  <input
                    type="checkbox"
                    disabled={thinking}
                    checked={path}
                    onChange={(e) => {
                      includePath(e.target.checked);
                      reset();
                    }}
                  />
                  {t("Kèm tên, đường dẫn và ứng dụng liên quan")}
                </label>
                <small>
                  {path
                    ? t(
                        "Sift che tên người dùng trong thư mục Users. Hãy kiểm tra kỹ các tên còn lại.",
                      )
                    : t(
                        "Mặc định chỉ gửi câu hỏi và thông tin mô tả. Không gửi nội dung tệp.",
                      )}
                </small>
                {preview && (
                  <>
                    <p>
                      {analysis.endpoint === "llama"
                        ? t("Gửi tới llama.cpp trên máy.")
                        : t(
                            "Dữ liệu bên dưới có thể được gửi ra ngoài máy và phát sinh chi phí.",
                          )}
                    </p>
                    <pre className="inset">
                      {JSON.stringify(preview, null, 2)}
                    </pre>
                  </>
                )}
              </div>
            )}
            {aiError && (
              <p className="warning" role="alert">
                {aiError}
              </p>
            )}
            {answer ? (
              <div className="ai-reply">
                <h3>
                  {
                    {
                      keep: t("Nên giữ nguyên"),
                      review: t("Có thể dọn có điều kiện"),
                      removable: t("Có thể dọn"),
                      unknown: t("Chưa đủ căn cứ"),
                    }[answer.decision]
                  }
                </h3>
                <p>{answer.description}</p>
                <p>{answer.impact}</p>
                <p>{answer.advice}</p>
                <small>
                  {answer.uncertain ? t("AI còn thiếu căn cứ. ") : ""}
                  {t("Ưu tiên kết quả kiểm tra trực tiếp trên máy.")}
                </small>
                <button className="plain" onClick={reset}>
                  {t("Hỏi tiếp về tệp này")}
                </button>
              </div>
            ) : (
              <button
                className="soft"
                onClick={ask}
                disabled={thinking || loading}
              >
                {thinking
                  ? t("Đang xử lý…")
                  : preview
                    ? t("Gửi và giải thích")
                    : t("Xem trước dữ liệu")}
              </button>
            )}
          </>
        )}
      </section>
    </Modal>
  );
}

export function Results({
  scan,
  history,
  analysis,
  vault,
  notify,
}: {
  scan: Scan;
  history: Scan[];
  analysis: Analysis;
  vault: Vault;
  notify: Note;
}) {
  const [filter, set] = useState<Filter>(base),
    [stats, setStats] = useState<Stats>(),
    [page, setPage] = useState<Page>();
  const [detail, open] = useState<Item>(),
    [more, expand] = useState(false),
    [loading, load] = useState(false),
    [fail, setFail] = useState("");
  const [report, exporting] = useState(false),
    [info, showInfo] = useState(false);
  const change = (patch: Partial<Filter>) =>
    set((old) => ({ ...old, page: 0, ...patch }));
  const same = history.filter(
    (h) =>
      h.id < scan.id &&
      ["done", "partial"].includes(h.state) &&
      ["done", "partial"].includes(scan.state) &&
      JSON.stringify(h.roots) === JSON.stringify(scan.roots) &&
      JSON.stringify(h.excludes) === JSON.stringify(scan.excludes),
  );
  useEffect(() => {
    let live = true;
    call<Stats>("stats", { id: scan.id })
      .then((s) => {
        if (live) setStats(s);
      })
      .catch((e) => notify(String(e)));
    return () => {
      live = false;
    };
  }, [scan.id]);
  useEffect(() => {
    let live = true;
    load(true);
    setFail("");
    const timer = setTimeout(
      () =>
        call<Page>("search", { filter: { ...filter, id: scan.id } })
          .then((p) => {
            if (live) setPage(p);
          })
          .catch((e) => {
            if (live) setFail(String(e));
          })
          .finally(() => {
            if (live) load(false);
          }),
      filter.q ? 215 : 50,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [filter, scan.id]);
  const reportCSV = async () => {
    exporting(true);
    try {
      const n = await call<number | null>("export_csv", {
        english: language() === "en",
        filter: { ...filter, id: scan.id },
      });
      if (n !== null) notify(t("Đã xuất ") + fmt(n) + t(" mục ra CSV.", n));
    } catch (e) {
      notify(String(e));
    } finally {
      exporting(false);
    }
  };
  const group = (key: string) => stats?.groups.find((g) => g.tag === key);
  const field = (
    k: "drive" | "trust" | "kind" | "app",
    label: string,
    values: string[],
    names?: string[],
  ) => (
    <select
      aria-label={label}
      value={filter[k]}
      onChange={(e) => change({ [k]: e.target.value })}
    >
      <option value="">{label}</option>
      {values.map((v, j) => (
        <option key={v} value={v}>
          {names?.[j] || v}
        </option>
      ))}
    </select>
  );
  const pages = Math.ceil((page?.total || 0) / 60);
  const candidatesForPage = (page?.items || []).filter(
    (i) =>
      !i.dir &&
      !vault.live.has(i.path.toLowerCase()) &&
      !archiveReason(i, vault),
  );
  const [finding, find] = useState(false);
  const pick = useSelection(
    JSON.stringify([
      scan.id,
      { ...filter, page: 0, sort: "", desc: false },
      [...vault.live.keys()],
    ]),
    candidatesForPage,
    loading || finding || vault.scanning,
  );
  const ratio = useRise(!!stats);
  const selectAll = async () => {
    find(true);
    try {
      const files = (
        await call<Target[]>("selectable", {
          filter: { ...filter, id: scan.id },
        })
      ).filter((i) => !vault.live.has(i.path.toLowerCase()));
      pick.choose(files);
      if (!files.length) notify(t("Không có tệp phù hợp để Archive."));
    } catch (e) {
      notify(String(e));
    } finally {
      find(false);
    }
  };
  const candidates =
    (group("review")?.bytes || 0) + (group("clean")?.bytes || 0);
  return (
    <div className="results">
      <div className="row spread meta">
        <button
          className="plain truncate"
          title={scan.roots.join(" · ")}
          onClick={() => showInfo(true)}
        >
          <Info />
          {date(scan.ts)} · {states[scan.state]} · {size(scan.bytes)}
        </button>
        <button
          className="soft"
          title={t("Báo cáo gồm đường dẫn đầy đủ của mọi mục đã lọc")}
          onClick={reportCSV}
          disabled={report || loading || !page?.total}
        >
          {report ? <LoaderCircle className="spin" /> : <Download />}
          {t("Xuất CSV")}
        </button>
      </div>
      <div className="surface summary">
        {Object.keys(tags).map((key) => (
          <button
            key={key}
            aria-pressed={filter.tag === key}
            onClick={() =>
              set({ ...base, mode: "", tag: filter.tag === key ? "" : key })
            }
          >
            <Tag tag={key} />
            <strong>
              {stats ? risingSize(group(key)?.bytes || 0, ratio) : "…"}
            </strong>
            <small>
              {fmt((group(key)?.count || 0) * ratio)}
              {t(" mục", (group(key)?.count || 0) * ratio)}
            </small>
          </button>
        ))}
      </div>
      <div className="row spread report-note">
        <button
          className="plain"
          title={t(
            "Tổng kích thước logic của tệp thuộc hai nhóm đầu. Dung lượng thực tế có thể thấp hơn.",
          )}
          onClick={() => set({ ...base, mode: "candidates" })}
        >
          {t("Có thể xem xét · ")}
          {risingSize(candidates, ratio)} <ArrowUpRight />
        </button>
        <button
          className="plain"
          onClick={() => set({ ...base, mode: "issues" })}
        >
          {scan.errors > 0 && <TriangleAlert />}
          {fmt(scan.errors)}
          {t(" lỗi · ")}
          {fmt(scan.skipped)}
          {t(" bỏ qua ")}
          <Next />
        </button>
      </div>
      <div className="row controls">
        <label className="inset search">
          <Search />
          <input
            type="search"
            aria-label={t("Tìm kiếm")}
            placeholder={t("Tìm tên hoặc đường dẫn")}
            value={filter.q}
            onChange={(e) => change({ q: e.target.value })}
          />
        </label>
        <select
          aria-label={t("Đối tượng")}
          value={filter.mode}
          onChange={(e) =>
            change({
              mode: e.target.value,
              kind: "",
              previous: 0,
              sort: "size",
            })
          }
        >
          <option value="">{t("Tất cả mục")}</option>
          <option value="files">{t("Tệp")}</option>
          <option value="folders">{t("Thư mục")}</option>
          <option value="issues">{t("Lỗi và bỏ qua")}</option>
          <option value="candidates">{t("Cần xem xét")}</option>
        </select>
        <button
          className={"soft " + (more ? "selected" : "")}
          onClick={() => expand(!more)}
        >
          <SlidersHorizontal />
          {t("Bộ lọc")}
          {[
            filter.drive,
            filter.kind,
            filter.trust,
            filter.app,
            filter.previous,
          ].filter(Boolean).length > 0
            ? " •"
            : ""}
        </button>
        <button className="plain" onClick={() => set(base)}>
          {t("Đặt lại")}
        </button>
      </div>
      {more && (
        <div className="row filters">
          {field("drive", t("Ổ đĩa"), [
            ...new Set(scan.roots.map((s) => s.slice(0, 3))),
          ])}
          {field(
            "kind",
            t("Loại mục"),
            stats?.kinds || [],
            stats?.kinds.map((k) => kinds[k][0]),
          )}
          {field("trust", t("Tin cậy"), ["0", "1", "2"], trust)}
          {field("app", t("Ứng dụng"), stats?.apps || [])}
          <select
            aria-label={t("So sánh")}
            value={filter.previous}
            onChange={(e) =>
              change({
                previous: Number(e.target.value),
                mode: "files",
                kind: "",
                sort: e.target.value === "0" ? "size" : "change",
                desc: true,
              })
            }
          >
            <option value="0">
              {same.length
                ? t("So sánh với…")
                : t("Chưa có lần quét tương ứng")}
            </option>
            {same.map((h) => (
              <option key={h.id} value={h.id}>
                {date(h.ts)} · #{h.id}
              </option>
            ))}
          </select>
        </div>
      )}
      {filter.previous > 0 && (
        <p className="hint">
          {t("Tệp mới hoặc tăng dung lượng so với lần quét #")}
          {filter.previous}
          {t(
            ". Tệp đổi tên hoặc không đọc được lần trước cũng có thể xuất hiện.",
          )}
        </p>
      )}
      {filter.folder && (
        <button
          className="plain pathline"
          onClick={() => change({ folder: "" })}
        >
          <X />
          {filter.folder}
        </button>
      )}
      <div className="row spread subhead">
        <div className="row result-total">
          <small>
            {loading
              ? t("Đang tải…")
              : fmt(page?.total || 0) + t(" mục", page?.total)}{" "}
            {filter.tag && " · " + tags[filter.tag]}
          </small>
          {vault.reserved &&
            !pick.files.length &&
            pages > 1 &&
            filter.mode !== "folders" && (
              <button
                className="plain"
                title={t(
                  "Chọn các tệp có thể Archive trên tất cả các trang đã lọc",
                )}
                disabled={loading || finding || vault.scanning}
                onClick={selectAll}
              >
                {finding ? t("Đang chọn…") : t("Chọn tất cả các trang")}
              </button>
            )}
        </div>
        <div className="row">
          <select
            aria-label={t("Sắp xếp")}
            value={filter.sort}
            onChange={(e) => change({ sort: e.target.value })}
          >
            {Object.entries({
              size: t("Dung lượng"),
              name: t("Tên"),
              path: t("Đường dẫn"),
              tag: t("Phân loại"),
              trust: t("Tin cậy"),
              modified: t("Sửa lần cuối"),
              ...(filter.previous ? { change: t("Mức tăng") } : {}),
            }).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <button
            className="icon"
            title={t("Đổi thứ tự")}
            onClick={() => change({ desc: !filter.desc })}
          >
            {filter.desc ? <ArrowDown /> : <ArrowUp />}
          </button>
        </div>
      </div>
      <Toolbar selection={pick}>
        {vault.reserved && pages > 1 && (
          <button
            className="plain"
            disabled={loading || finding || vault.scanning}
            onClick={selectAll}
          >
            {finding ? t("Đang chọn…") : t("Chọn tất cả các trang")}
          </button>
        )}
        <button
          className="primary"
          disabled={vault.scanning || loading || finding}
          onClick={() =>
            vault.batch({
              action: "archive",
              files: pick.files,
              clear: pick.clear,
            })
          }
        >
          <Archive />
          Archive
        </button>
      </Toolbar>
      <section className="surface table" aria-busy={loading}>
        <div className="file-row table-head">
          {pick.header(
            pages > 1
              ? t("Chọn tệp có thể Archive trên trang này")
              : t("Chọn tất cả tệp có thể Archive"),
          )}
          <span>{t("Tên và đường dẫn")}</span>
          <span>{t("Dung lượng")}</span>
          <span>{t("Phân loại")}</span>
          <span>{t("Ứng dụng")}</span>
          <span>{t("Tin cậy")}</span>
          <span>{t("Thao tác")}</span>
        </div>
        {fail ? (
          <Empty>{fail}</Empty>
        ) : !page ? (
          <Empty>{t("Đang tải kết quả…")}</Empty>
        ) : page.items.length ? (
          page.items.map((i) => (
            <div
              key={i.id}
              className={
                "file-row result-line" + (pick.has(i) ? " picked" : "")
              }
            >
              {i.dir ? (
                <div />
              ) : (
                pick.check(
                  i,
                  !!archiveReason(i, vault) ||
                    vault.live.has(i.path.toLowerCase()),
                )
              )}
              <button
                className="row-target"
                aria-label={t("Xem chi tiết ") + i.name}
                onClick={() => open(i)}
              ></button>
              <span className="row">
                <Kind kind={i.kind} />
                <span className="file-name">
                  <b className="truncate">{i.name}</b>
                  <small title={i.path} className="truncate">
                    {i.path.length > 42
                      ? i.path.slice(0, 3) + "…" + i.path.slice(-31)
                      : i.path}
                  </small>
                </span>
              </span>
              <span>
                {size(i.size)}
                {filter.previous > 0 && (
                  <small className="clean">
                    {i.change === null ? t("Mới") : "+" + size(i.change)}
                  </small>
                )}
              </span>
              <Tag tag={i.tag} />
              <span className="truncate">{i.app || "—"}</span>
              <span>{trust[i.trust]}</span>
              <ArchiveAction i={i} vault={vault} />
            </div>
          ))
        ) : (
          <Empty>
            {filter.mode === "files" && scan.files === 0
              ? t(
                  "Không có tệp đã đọc. Chọn “Tất cả mục” để xem thư mục và các mục đã bỏ qua.",
                )
              : t("Không có mục phù hợp.")}
            <button
              className="plain"
              onClick={() => set({ ...base, mode: "" })}
            >
              {t("Xem tất cả")}
            </button>
          </Empty>
        )}
      </section>
      {pages > 1 && (
        <div className="row pages">
          <button
            className="soft"
            aria-label={t("Trang trước")}
            disabled={loading || !filter.page}
            onClick={() => change({ page: filter.page - 1 })}
          >
            <ChevronLeft />
          </button>
          <span>
            Trang {fmt(filter.page + 1)} / {fmt(pages)}
          </span>
          <button
            className="soft"
            aria-label={t("Trang sau")}
            disabled={loading || filter.page >= pages - 1}
            onClick={() => change({ page: filter.page + 1 })}
          >
            <ChevronRight />
          </button>
        </div>
      )}
      <small className="disclaimer">
        {t(
          "Khuyến nghị dựa trên bằng chứng lúc quét. Hãy kiểm tra từng mục trước khi dọn. Tổng dung lượng không cộng thư mục.",
        )}
      </small>
      {detail && (
        <Detail
          i={detail}
          close={() => open(undefined)}
          analysis={analysis}
          archived={vault.live.has(detail.path.toLowerCase())}
          browse={(p) => {
            open(undefined);
            set({ ...base, folder: p.replace(/\\?$/, "\\") });
          }}
        />
      )}
      {info && (
        <Modal title={t("Lần quét #") + scan.id} close={() => showInfo(false)}>
          <p>
            {date(scan.ts)} · {states[scan.state]}
          </p>
          <h3>{t("Phạm vi")}</h3>
          {scan.roots.map((p) => (
            <p key={p}>{p}</p>
          ))}
          <h3>{t("Loại trừ")}</h3>
          {scan.excludes.length ? (
            scan.excludes.map((p) => <p key={p}>{p}</p>)
          ) : (
            <p>{t("Không có loại trừ riêng.")}</p>
          )}
          <p>
            {fmt(scan.files)}
            {t(" tệp · ", scan.files)}
            {fmt(scan.dirs)}
            {t(" thư mục ·", scan.dirs)} {fmt(scan.elapsed)}
            {t(" giây", scan.elapsed)}
          </p>
          <p>
            {t(
              "Dung lượng logic có thể khác dung lượng thực tế trên ổ do nén, liên kết cứng hoặc tệp thưa. Kết quả cũ có thể đã thay đổi.",
            )}
          </p>
        </Modal>
      )}
    </div>
  );
}
