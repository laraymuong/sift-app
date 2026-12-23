import { t, catalog } from "./lang";
import { useEffect, useMemo, useState } from "react";
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  Check,
  Copy,
  File,
  LoaderCircle,
  Search,
  Undo2,
  TriangleAlert,
  HardDrive,
  CalendarOff,
  Trash2,
  Clock3,
} from "lucide-react";
import {
  Batch,
  Toolbar,
  useSelection,
  type Request,
  type Outcome,
  type Operation,
} from "./Bulk";
import { useRise, risingSize } from "./motion";
import { call, date, fmt, size, type Drive, type Item } from "./api";
import { Empty, Modal } from "./ui";

type Entry = {
  token: string;
  original: string;
  stored: string;
  size: number;
  ts: number;
  state: string;
  updated: number;
  job: string | null;
  due: number | null;
  failure: string | null;
};
type Plan = Pick<Entry, "original" | "stored" | "token" | "size"> & {
  name: string;
  item: number | null;
  stamp: string;
  volumes: [number, number];
  available: number;
};
type Action = { item: number | null; token: string | null };
const labels = catalog(() => [
  t("Kiểm tra lại tệp"),
  t("Đang sao chép"),
  t("Đối chiếu tệp nguồn"),
  t("Xác minh bản sao"),
  t("Hoàn tất chuyển tệp"),
]);

export function useVault(
  notify: (s: string) => void,
  refresh: () => void,
  scanning: boolean,
  reserved: string,
  available?: number,
) {
  const [request, batch] = useState<Request>();
  const [automatic, setAutomatic] = useState(false);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [action, setAction] = useState<Action>();
  const [preview, setPreview] = useState<Plan>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, report] = useState<[number, number]>([0, 0]);
  const reload = () =>
    call<Entry[]>("vault_entries")
      .then(setEntries)
      .catch((e) => notify(String(e)));
  useEffect(() => {
    reload();
  }, []);
  useEffect(() => {
    if (request || action || busy || scanning || automatic) return;
    const next = entries
      .filter((e) => !!e.due && !e.failure)
      .reduce((m, e) => Math.min(m, e.due!), Infinity);
    if (!Number.isFinite(next)) return;
    const id = window.setTimeout(
      async () => {
        if (Date.now() < next * 1000) {
          await reload();
          return;
        }
        setAutomatic(true);
        try {
          const outcome = await call<Outcome | null>("vault_due");
          if (outcome) {
            notify(
              outcome.error
                ? t("Lịch Vault gặp lỗi. Mở Vault để xem chi tiết.")
                : t("Đã thực hiện lịch Vault."),
            );
            await reload();
            refresh();
          }
        } catch (e) {
          notify(String(e));
        } finally {
          setAutomatic(false);
        }
      },
      Math.max(650, Math.min(60000, next * 1000 - Date.now())),
    );
    return () => window.clearTimeout(id);
  }, [entries, request, action, busy, scanning, automatic]);
  const live = useMemo(
    () =>
      new Map(
        entries
          .filter((e) => e.state !== "restored")
          .map((e) => [e.original.toLowerCase(), e]),
      ),
    [entries],
  );
  useEffect(() => {
    if (!action) return;
    let valid = true;
    call<Plan>("vault_preview", action)
      .then((p) => {
        if (valid) setPreview(p);
      })
      .catch((e) => {
        if (valid) setError(String(e));
      });
    return () => {
      valid = false;
    };
  }, [action]);
  useEffect(() => {
    if (!busy) return;
    let valid = true;
    const id = setInterval(
      () =>
        call<[number, number]>("vault_progress")
          .then((p) => {
            if (valid) report(p);
          })
          .catch(() => {}),
      240,
    );
    return () => {
      valid = false;
      clearInterval(id);
    };
  }, [busy]);
  function close() {
    if (!busy) {
      setAction(undefined);
      setError("");
      setPreview(undefined);
    }
  }
  function begin(item: number | null, token: string | null) {
    if (scanning) {
      notify(t("Hãy đợi quét xong trước khi chuyển tệp."));
      return;
    }
    setPreview(undefined);
    setError("");
    setAction({ item, token });
    report([0, 0]);
  }
  async function move() {
    if (!preview || busy) return;
    setBusy(true);
    try {
      await call("vault_move", { preview });
      setAction(undefined);
      setPreview(undefined);
      notify(
        preview.item
          ? t("Đã chuyển vào Vault. Bấm Hoàn lại để đưa tệp về.")
          : t("Đã hoàn lại tệp về đúng vị trí gốc."),
      );
    } catch (e) {
      setError(String(e));
    } finally {
      await reload();
      refresh();
      setBusy(false);
    }
  }
  const back = !!action?.token;
  const [phase, bytes] = progress;
  const pct =
    phase === 4
      ? 100
      : Math.min(
          99,
          Math.max(
            0,
            ((phase -
              1 +
              Math.min(1, bytes / Math.max(preview?.size || 0, 1))) *
              100) /
              3,
          ),
        );
  const dialog = request ? (
    <Batch
      request={request}
      markBusy={setBusy}
      available={available}
      destination={reserved + "Sift Vault"}
      close={() => batch(undefined)}
      finish={async () => {
        await reload();
        refresh();
      }}
    />
  ) : (
    action && (
      <Modal
        busy={busy}
        close={close}
        title={back ? t("Hoàn lại tệp") : t("Archive vào Vault")}
      >
        {error ? (
          <div className="transfer-error">
            <TriangleAlert />
            <p role="alert">{error}</p>
          </div>
        ) : !preview ? (
          <div className="empty">
            <LoaderCircle className="spin" />
            {t("Đang kiểm tra tệp và quyền truy cập…")}
          </div>
        ) : (
          <div className="move-preview">
            <div className="row spread">
              <b>{preview.name}</b>
              <strong>{size(preview.size, 2)}</strong>
            </div>
            <div className="inset locations">
              <small>{t("Từ")}</small>
              <div>{back ? preview.stored : preview.original}</div>
              <ArrowDown size={17} />
              <small>{t("Đến")}</small>
              <div>{back ? preview.original : preview.stored}</div>
            </div>
            <small>
              {t("Ổ đích còn trống ")}
              {size(preview.available)}.
            </small>
            {busy ? (
              <div className="transfer-progress" aria-live="polite">
                <div className="row spread">
                  <b>{labels[phase]}</b>
                  <span>{fmt(pct)}%</span>
                </div>
                <progress value={pct} max={100} />
              </div>
            ) : (
              <>
                <p>
                  {back
                    ? t(
                        "Sift sẽ kiểm tra bản lưu, trả tệp về vị trí cũ rồi gỡ bản trong Vault. Không ghi đè tệp có sẵn.",
                      )
                    : t(
                        "Sau khi xác minh bản sao, Sift sẽ gỡ tệp khỏi vị trí cũ. Ứng dụng và lối tắt có thể mất liên kết tới tệp này.",
                      )}
                </p>
                <div className="row end">
                  <button className="soft" onClick={close}>
                    {t("Hủy")}
                  </button>
                  <button className="primary" onClick={move}>
                    {back ? <Undo2 /> : <Archive />}
                    {back ? t("Hoàn lại") : t("Chuyển vào Vault")}
                  </button>
                </div>
              </>
            )}
          </div>
        )}
        {error && (
          <div className="row end">
            <button className="soft" onClick={close}>
              {t("Đóng")}
            </button>
          </div>
        )}
      </Modal>
    )
  );
  return {
    reserved,
    entries,
    live,
    begin,
    dialog,
    reload,
    scanning: scanning || automatic,
    automatic,
    batch,
  };
}
export type Vault = ReturnType<typeof useVault>;

export function archiveReason(i: Item, vault: Vault) {
  if (!vault.reserved) return t("Hãy chọn ổ Vault trong Cài đặt.");
  const entry = vault.live.get(i.path.toLowerCase());
  const protectedPath =
    /\\(appdata|windows|program files( \(x86\))?|programdata|\.git|\.ssh|node_modules|recovery|efi|boot|\$recycle\.bin|system volume information|windowsapps|windows\.old)\\/i.test(
      i.path,
    );
  return vault.scanning
    ? t("Chờ quét xong để chuyển tệp")
    : entry
      ? ""
      : i.path.toUpperCase().startsWith(vault.reserved)
        ? t("Tệp đã ở trên ổ Vault")
        : protectedPath ||
            /\\models\\blobs\\sha256-[a-f\d]{64}$/i.test(i.path) ||
            i.issue ||
            i.tag === "blocked" ||
            i.kind === "system" ||
            [
              "protected",
              "installed",
              "appdata",
              "readonly",
              "hardlink",
            ].includes(i.why)
          ? t("Tệp được bảo vệ, ứng dụng đang dùng hoặc thiếu quyền truy cập")
          : "";
}
export function ArchiveAction({ i, vault }: { i: Item; vault: Vault }) {
  if (i.dir) return <span />;
  const entry = vault.live.get(i.path.toLowerCase());
  const reason = archiveReason(i, vault);
  return (
    <span
      title={
        reason ||
        (entry ? t("Trả tệp về vị trí cũ") : t("Chuyển tệp sang Vault"))
      }
    >
      <button
        className={"archive-btn " + (entry ? "restore" : "")}
        disabled={!!reason}
        aria-label={(entry ? t("Hoàn lại ") : "Archive ") + i.name}
        onClick={() =>
          entry ? vault.begin(null, entry.token) : vault.begin(i.id, null)
        }
      >
        {entry ? <Undo2 size={15} /> : <Archive size={15} />}
        {entry ? t("Hoàn lại") : "Archive"}
      </button>
    </span>
  );
}

export function VaultPage({ vault, drive }: { vault: Vault; drive?: Drive }) {
  const [past, setPast] = useState(false),
    [query, setQuery] = useState(""),
    [copied, setCopied] = useState(""),
    [limit, setLimit] = useState(50);
  const active = vault.entries.filter((e) => e.state !== "restored");
  const bytes = active.reduce((sum, e) => sum + e.size, 0);
  const rows = vault.entries.filter(
    (e) =>
      (e.state === "restored") === past &&
      e.original.toLowerCase().includes(query.toLowerCase().trim()),
  );
  const files = rows
    .map((e) => ({ ...e, path: e.original }))
    .filter((e) => e.state === (past ? "restored" : "archived"));
  const pick = useSelection(
    JSON.stringify([
      past,
      query,
      vault.entries.map((e) => [e.token, e.state, e.job, e.due]),
    ]),
    files,
    vault.scanning,
  );
  const act = (action: Operation) =>
    vault.batch({
      files: action === "cancel" ? pick.files.filter((i) => i.job) : pick.files,
      action,
      clear: pick.clear,
    });
  const ratio = useRise(true);
  const jobName: Record<string, string> = {
    restore: t("Hoàn lại"),
    erase: t("Xóa bản lưu"),
    forget: t("Xóa lịch sử"),
  };
  return (
    <section className="vault">
      <div className="surface vault-total">
        <div className="disk-icon">
          <HardDrive size={25} />
        </div>
        <div className="vault-path">
          <b>
            {vault.reserved ? vault.reserved + "Sift Vault" : t("Chỉ quét")}
          </b>
          <small>
            {drive
              ? risingSize(drive.free, ratio) + t(" còn trống")
              : vault.reserved
                ? t("Ổ Vault chưa sẵn sàng")
                : t("Hãy chọn ổ Vault trong Cài đặt.")}
          </small>
        </div>
        <div>
          <b>{risingSize(bytes, ratio)}</b>
          <small>
            {fmt(active.length * ratio)}
            {t(" tệp đang lưu", active.length * ratio)}
          </small>
        </div>
      </div>
      <div className="row spread vault-tools">
        <div className="mode-switch inset">
          <button onClick={() => setPast(false)} aria-pressed={!past}>
            {t("Đang lưu")}
          </button>
          <button onClick={() => setPast(true)} aria-pressed={past}>
            {t("Đã hoàn lại")}
          </button>
        </div>
        <label className="inset search">
          <Search />
          <input
            type="search"
            aria-label={t("Tìm trong Vault")}
            placeholder={t("Tìm tên hoặc vị trí gốc")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      </div>
      {vault.automatic && (
        <p className="row">
          <LoaderCircle className="spin" />
          {t("Đang thực hiện lịch Vault…")}
        </p>
      )}
      {rows.length === 0 ? (
        <Empty>
          {past ? <ArchiveRestore /> : <Archive />}
          <h2>
            {query
              ? t("Không có mục phù hợp")
              : past
                ? t("Chưa hoàn lại tệp nào")
                : t("Vault đang trống")}
          </h2>
          {!query && !past && !!vault.reserved && (
            <p>
              {t(
                "Chọn Archive ở cuối dòng tệp trong Kết quả quét để chuyển tệp vào Vault.",
              )}
            </p>
          )}
        </Empty>
      ) : (
        <>
          <div className="surface vault-list" key={String(past)}>
            <Toolbar
              selection={pick}
              prefix={pick.header(t("Chọn tất cả tệp phù hợp"))}
            >
              {!past && (
                <button
                  className="soft"
                  disabled={vault.scanning}
                  onClick={() => act("restore")}
                >
                  <Undo2 />
                  {t("Hoàn lại")}
                </button>
              )}
              <button
                className="soft warning"
                disabled={vault.scanning}
                onClick={() => act(past ? "forget" : "erase")}
              >
                <Trash2 />
                {past ? t("Xóa lịch sử") : t("Xóa")}
              </button>
              {pick.files.some((i) => i.job) && (
                <button
                  className="plain"
                  disabled={vault.scanning}
                  onClick={() => act("cancel")}
                >
                  <CalendarOff />
                  {t("Hủy lịch")}
                </button>
              )}
            </Toolbar>
            {!pick.files.length && (
              <div className="vault-head row">
                {pick.header(t("Chọn tất cả tệp phù hợp"))}
                <b>{t("Chọn tất cả")}</b>
                <small>
                  {fmt(files.length)}{" "}
                  {past ? t("bản ghi", files.length) : t("tệp", files.length)}
                </small>
              </div>
            )}
            {rows.slice(0, limit).map((e) => (
              <div
                className={
                  "vault-row" +
                  (pick.has({ ...e, path: e.original }) ? " picked" : "")
                }
                key={e.token}
              >
                {pick.check(
                  { ...e, path: e.original },
                  !["archived", "restored"].includes(e.state),
                )}
                <File size={22} />
                <div className="vault-name">
                  <b>{e.original.split("\\").pop()}</b>
                  <small title={e.original}>{e.original}</small>
                  <small>{date(e.updated)}</small>
                  {e.job && e.due && (
                    <>
                      <small className="row scheduled">
                        <Clock3 size={14} />
                        {jobName[e.job]} · {date(e.due)}
                        <button
                          className="plain"
                          disabled={vault.scanning}
                          onClick={() =>
                            vault.batch({
                              action: "cancel",
                              files: [{ ...e, path: e.original }],
                              clear: pick.clear,
                            })
                          }
                        >
                          {t("Hủy lịch")}
                        </button>
                      </small>
                      {e.failure && (
                        <small className="warning">
                          {t("Lịch đã dừng. ")}
                          {t(e.failure)}
                        </small>
                      )}
                    </>
                  )}
                  {e.state === "both" && (
                    <small className="warning">
                      {t(
                        "Cả hai vị trí đều có tệp. Kiểm tra bản gốc trước khi hoàn lại.",
                      )}
                    </small>
                  )}
                  {["prepared", "returning"].includes(e.state) && (
                    <small className="warning">
                      {t("Chuyển tệp bị gián đoạn. Kiểm tra cả hai vị trí.")}
                    </small>
                  )}
                  {!past && (
                    <details>
                      <summary>{t("Đường dẫn trong Vault")}</summary>
                      <small>{e.stored}</small>
                      <button
                        className="plain"
                        onClick={() =>
                          navigator.clipboard
                            .writeText(e.stored)
                            .then(() => setCopied(e.token))
                            .catch(() => setCopied("failed"))
                        }
                      >
                        {copied === e.token ? <Check /> : <Copy />}
                        {copied === e.token
                          ? t("Đã sao chép")
                          : copied === "failed"
                            ? t("Không thể sao chép")
                            : t("Sao chép")}
                      </button>
                    </details>
                  )}
                </div>
                <b>{size(e.size)}</b>
                {!past ? (
                  <button
                    className="soft"
                    disabled={vault.scanning || !drive}
                    onClick={() => vault.begin(null, e.token)}
                  >
                    <Undo2 />
                    {t("Hoàn lại")}
                  </button>
                ) : (
                  <small className="clean">{t("Đã hoàn lại")}</small>
                )}
              </div>
            ))}
          </div>
          {rows.length > limit && (
            <button className="plain" onClick={() => setLimit(limit + 50)}>
              {t("Xem thêm")}
            </button>
          )}
        </>
      )}
    </section>
  );
}
