import { t, catalog } from "./lang";
import { useState, useRef, type ReactNode } from "react";
import { X, CalendarClock, LoaderCircle, TriangleAlert } from "lucide-react";
import { call, date, fmt, size } from "./api";
import { Modal } from "./ui";
export type Target = {
  path: string;
  size: number;
  id?: number;
  token?: string;
  job?: string | null;
};
export type Operation = "archive" | "restore" | "erase" | "forget" | "cancel";
export type Request = { action: Operation; files: Target[]; clear: () => void };
export type Outcome = { token: string; error: string | null };

const label = catalog(() => ({
  archive: "Archive",
  restore: t("Hoàn lại"),
  erase: t("Xóa bản lưu"),
  forget: t("Xóa lịch sử"),
  cancel: t("Hủy lịch"),
}));
const key = (i: Target) => i.token ?? String(i.id);
export function Tick({
  checked,
  partial,
  disabled,
  onChange,
  title,
}: {
  checked: boolean;
  partial?: boolean;
  disabled?: boolean;
  onChange: () => void;
  title: string;
}) {
  return (
    <label className="tickbox" title={title}>
      <input
        type="checkbox"
        aria-label={title}
        checked={checked}
        ref={(n) => {
          if (n) n.indeterminate = !!partial;
        }}
        disabled={disabled}
        onChange={onChange}
      />
    </label>
  );
}
export function useSelection(scope: string, items: Target[], disabled = false) {
  const [saved, save] = useState<{ scope: string; set: Map<string, Target> }>({
    scope,
    set: new Map(),
  });
  if (saved.scope !== scope) save({ scope, set: new Map() });
  const set = saved.scope === scope ? saved.set : new Map<string, Target>();
  const count = items.reduce((n, i) => n + Number(set.has(key(i))), 0);
  const full = !!items.length && count === items.length;
  const choose = (list: Target[]) =>
    save({ scope, set: new Map(list.map((i) => [key(i), i])) });
  const clear = () => choose([]);
  const toggle = (list: Target[], remove: boolean) => {
    const next = new Map(set);
    for (const i of list) {
      if (remove) next.delete(key(i));
      else next.set(key(i), i);
    }
    save({ scope, set: next });
  };
  const has = (i: Target) => set.has(key(i));
  const check = (i: Target, inactive = false) => (
    <Tick
      checked={has(i)}
      disabled={disabled || inactive}
      title={t("Chọn ") + i.path.split("\\").pop()}
      onChange={() => toggle([i], has(i))}
    />
  );
  const header = (title: string) => (
    <Tick
      title={title}
      checked={full}
      partial={count > 0 && !full}
      disabled={disabled || !items.length}
      onChange={() => toggle(items, full)}
    />
  );
  return { has, choose, clear, files: [...set.values()], header, check };
}
export function Toolbar({
  selection,
  prefix,
  children,
}: {
  selection: ReturnType<typeof useSelection>;
  prefix?: ReactNode;
  children: ReactNode;
}) {
  const { files, clear } = selection;
  if (!files.length) return null;
  return (
    <div
      className="batch-bar row"
      role="group"
      aria-label={t("Thao tác hàng loạt")}
    >
      {prefix}
      <b role="status">
        {t("Đã chọn ")}
        {fmt(files.length)}
        {t(" tệp", files.length)}
      </b>
      <small>{size(files.reduce((n, i) => n + i.size, 0))}</small>
      <div className="row bulk-actions">
        {children}
        <button
          className="icon"
          title={t("Bỏ chọn tất cả")}
          aria-label={t("Bỏ chọn tất cả")}
          onClick={clear}
        >
          <X />
        </button>
      </div>
    </div>
  );
}
const notes = catalog(() => ({
  archive: t(
    "Sift kiểm tra từng tệp, xác minh bản sao rồi gỡ tệp khỏi nơi cũ. Lối tắt có thể mất liên kết.",
  ),
  restore: t(
    "Trả tệp về thư mục gốc rồi gỡ bản trong Vault. Sift bỏ qua đường dẫn đã có tệp trùng tên.",
  ),
  erase: t(
    "Xóa vĩnh viễn tệp trong Vault, bỏ qua Thùng rác. Đây có thể là bản duy nhất còn lại. Sau khi xóa bạn không thể hoàn lại.",
  ),
  forget: t(
    "Chỉ bỏ bản ghi trong danh sách Đã hoàn lại. Tệp ở vị trí gốc vẫn được giữ nguyên.",
  ),
  cancel: t("Gỡ lịch đã đặt cho các mục này và giữ nguyên tệp."),
}));
type Totals = { done: number; errors: string[]; skipped: number };
export function Batch({
  request,
  finish,
  close,
  markBusy,
  destination,
  available,
}: {
  request: Request;
  finish: () => Promise<void>;
  close: () => void;
  markBusy: (v: boolean) => void;
  destination: string;
  available?: number;
}) {
  const { files, action, clear } = request;
  const [showCount, show] = useState(100);
  const [when, setWhen] = useState("0"),
    [custom, setCustom] = useState("14"),
    [accepted, accept] = useState(false);
  const [index, step] = useState(-1),
    [status, setStatus] = useState<Totals>();
  const [stop, stopping] = useState(false);
  const stopped = useRef(false);
  const busy = index >= 0 && !status;
  const days = Number(when === "custom" ? custom : when);
  const valid =
    when !== "custom" || (Number.isInteger(days) && days >= 1 && days <= 3650);
  const total = files.reduce((n, i) => n + i.size, 0);
  const noSpace =
    action === "archive" &&
    (available === undefined || total + 1048576 > available);
  const review = action === "erase";
  const run = async () => {
    if (busy || !valid || noSpace || (review && !accepted)) return;
    markBusy(true);
    step(0);
    const result: Totals = { done: 0, errors: [], skipped: 0 };
    const block = days || action === "forget" || action === "cancel" ? 100 : 1;
    try {
      for (let first = 0; first < files.length; first += block) {
        if (stopped.current) {
          result.skipped = files.length - first;
          break;
        }
        const group = files.slice(first, first + block);
        step(first);
        try {
          if (!days && (action === "archive" || action === "restore")) {
            const i = group[0];
            const preview = await call<{ original: string; size: number }>(
              "vault_preview",
              { item: i.id ?? null, token: i.token ?? null },
            );
            if (preview.original !== i.path || preview.size !== i.size)
              throw new Error(t("Dữ liệu đã thay đổi, hãy chọn lại."));
            await call("vault_move", { preview });
            result.done++;
          } else {
            const rows = await call<Outcome[]>("vault_action", {
              tokens: group.map((f) => f.token),
              action,
              days,
            });
            rows.forEach((r, j) => {
              if (r.error)
                result.errors.push(group[j].path + " — " + t(r.error));
              else result.done++;
            });
          }
        } catch (e) {
          for (const i of group) result.errors.push(i.path + " — " + String(e));
        }
      }
    } finally {
      await finish();
      markBusy(false);
      clear();
      setStatus(result);
    }
  };
  const title =
    label[action] + " · " + fmt(files.length) + t(" tệp", files.length);
  return (
    <Modal
      title={title}
      busy={busy}
      close={() => {
        if (!busy) close();
      }}
    >
      {status ? (
        <>
          <h3>
            {days ? t("Đã đặt lịch") : t("Đã xử lý")} {fmt(status.done)} /{" "}
            {fmt(files.length)}
            {t(" tệp", files.length)}
          </h3>
          {status.skipped > 0 && (
            <p>
              {t("Còn ")}
              {fmt(status.skipped)}
              {t(" tệp chưa xử lý.", status.skipped)}
            </p>
          )}
          {status.errors.length > 0 && (
            <>
              <p className="warning">
                {fmt(status.errors.length)}
                {t(" mục gặp lỗi", status.errors.length)}
              </p>
              <div className="batch-names inset">
                {status.errors.slice(0, 100).map((e, i) => (
                  <small key={i}>{e}</small>
                ))}
                {status.errors.length > 100 && (
                  <small>{t("Chỉ hiện 100 lỗi đầu tiên.")}</small>
                )}
              </div>
            </>
          )}
          <div className="row end">
            <button className="primary" onClick={close}>
              Xong
            </button>
          </div>
        </>
      ) : busy ? (
        <div className="transfer-progress">
          <div className="row">
            <LoaderCircle className="spin" />
            <b>
              {days ? t("Đang đặt lịch") : t("Đang xử lý")} {fmt(index + 1)} /{" "}
              {fmt(files.length)}
            </b>
          </div>
          <p className="wrap-path">{files[index]?.path}</p>
          <progress value={index} max={files.length} />
          <div className="row end">
            <button
              className="soft"
              disabled={stop}
              onClick={() => {
                stopped.current = true;
                stopping(true);
              }}
            >
              {stop ? t("Đang dừng…") : t("Dừng sau mục hiện tại")}
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="row spread">
            <b>{size(total)}</b>
            {action === "archive" && (
              <small>
                {destination}
                {t(" · Còn trống")}{" "}
                {available !== undefined ? size(available) : t("chưa xác định")}
              </small>
            )}
          </div>
          <div className="batch-names inset">
            {files.slice(0, showCount).map((i) => (
              <small key={key(i)}>{i.path}</small>
            ))}
            {files.length > showCount && (
              <button className="plain" onClick={() => show(showCount + 100)}>
                {t("Xem thêm · còn ")}
                {fmt(files.length - showCount)}
                {t(" tệp", files.length - showCount)}
              </button>
            )}
          </div>
          <p className={review ? "warning" : ""}>{notes[action]}</p>
          {action !== "cancel" && action !== "archive" && (
            <>
              <div className="row when">
                <CalendarClock size={19} />
                <select
                  aria-label={t("Thời điểm thực hiện")}
                  value={when}
                  onChange={(e) => {
                    setWhen(e.target.value);
                    accept(false);
                  }}
                >
                  <option value="0">{t("Ngay bây giờ")}</option>
                  <option value="7">{t("Sau 7 ngày")}</option>
                  <option value="30">{t("Sau 30 ngày")}</option>
                  <option value="custom">{t("Tùy chọn số ngày")}</option>
                </select>
                {when === "custom" && (
                  <>
                    <input
                      className="inset"
                      type="number"
                      aria-label={t("Số ngày")}
                      min={1}
                      max={3650}
                      value={custom}
                      onChange={(e) => {
                        setCustom(e.target.value);
                        accept(false);
                      }}
                    />{" "}
                    {t("ngày")}
                  </>
                )}
              </div>
              {!valid ? (
                <p className="warning">
                  {t("Nhập số ngày nguyên từ 1 đến 3.650.")}
                </p>
              ) : (
                days > 0 && (
                  <p>
                    {t("Dự kiến ")}
                    {date(Math.floor(Date.now() / 1000) + days * 86400)}
                    {t(
                      ". Nếu Sift đang tắt, lịch chạy khi mở lại. Có thể hủy trước hạn.",
                    )}
                  </p>
                )
              )}
              {files.some((i) => i.job) && (
                <p className="warning">
                  {t(
                    "Thao tác thành công sẽ thay thế lịch cũ của các mục này.",
                  )}
                </p>
              )}
            </>
          )}
          {review && (
            <label className="row acknowledge">
              <input
                type="checkbox"
                checked={accepted}
                onChange={(e) => accept(e.target.checked)}
              />
              {t("Tôi hiểu bản lưu sẽ bị xóa vĩnh viễn.")}
            </label>
          )}
          {noSpace && (
            <p className="warning">
              <TriangleAlert size={16} />
              {t(" Ổ Vault chưa sẵn sàng hoặc không đủ chỗ trống.")}
            </p>
          )}
          <div className="row end">
            <button className="soft" onClick={close}>
              {t("Quay lại")}
            </button>
            <button
              className={review ? "primary dangerous" : "primary"}
              disabled={noSpace || !valid || (review && !accepted)}
              onClick={run}
            >
              {days > 0 ? t("Đặt lịch") : label[action]}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
