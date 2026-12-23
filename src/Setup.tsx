import { useEffect, useState, useCallback } from "react";
import {
  Archive,
  ArrowRight,
  Check,
  HardDrive,
  Languages,
  LoaderCircle,
  Minus,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import { call, size, win, type Drive } from "./api";
import { t, language, setLanguage, type Language } from "./lang";
import { Intro } from "./motion";
import { Modal } from "./ui";
export type Profile = { drive: string; serial: number | null };

export function LanguagePicker() {
  return (
    <label className="row language">
      <Languages size={18} />
      <select
        aria-label={t("Ngôn ngữ")}
        value={language()}
        onChange={(e) => setLanguage(e.target.value as Language)}
      >
        <option value="vi">Tiếng Việt</option>
        <option value="en">English</option>
      </select>
    </label>
  );
}
export function Boot({
  open,
}: {
  open: (profile: Profile) => React.ReactNode;
}) {
  const [intro, showIntro] = useState(true);
  const [profile, save] = useState<Profile | null>(),
    [error, fail] = useState("");
  const finish = useCallback(() => showIntro(false), []);
  const check = () => {
    fail("");
    call<Profile | null>("profile")
      .then(save)
      .catch((e) => fail(String(e)));
  };
  useEffect(check, []);
  if (intro) return <Intro done={finish} />;
  if (profile) return open(profile);
  return (
    <div className="welcome">
      <div className="titlebar" data-tauri-drag-region>
        <button aria-label={t("Thu nhỏ")} onClick={() => win?.minimize()}>
          <Minus />
        </button>
        <button
          className="exit"
          aria-label={t("Đóng")}
          onClick={() => win?.close()}
        >
          <X />
        </button>
      </div>
      <div className="welcome-top row spread">
        <div className="row">
          <img src="/sift.svg" alt="" />
          Sift
        </div>
        <LanguagePicker />
      </div>
      <div className="setup-wrap">
        {error ? (
          <div className="surface setup-card">
            <p className="warning">{error}</p>
            <button className="soft" onClick={check}>
              {t("Thử lại")}
            </button>
          </div>
        ) : profile === null ? (
          <Setup save={save} />
        ) : (
          <LoaderCircle className="spin" />
        )}
      </div>
    </div>
  );
}

function Setup({
  save,
  existing,
  close,
}: {
  save: (s: Profile) => void;
  existing?: Profile;
  close?: () => void;
}) {
  const [stage, go] = useState(existing ? 1 : 0);
  const [drives, update] = useState<Drive[]>([]),
    [chosen, choose] = useState(existing?.drive ?? "");
  const [error, fail] = useState(""),
    [busy, loading] = useState(false);
  const choices = drives.filter(
    (d) =>
      d.fs.toUpperCase() === "NTFS" &&
      !d.system &&
      d.kind !== "Ổ RAM" &&
      d.free >= 1048576,
  );
  const recommended = [...choices].sort(
    (a, b) =>
      Number(a.kind === "Ổ rời") - Number(b.kind === "Ổ rời") ||
      b.free - a.free,
  )[0];
  const detect = async () => {
    go(1);
    loading(true);
    fail("");
    try {
      const ds = await call<Drive[]>("drives");
      update(ds);
      choose(
        existing?.drive &&
          ds.some(
            (d) =>
              d.root === existing.drive &&
              !d.system &&
              d.fs.toUpperCase() === "NTFS",
          )
          ? existing.drive
          : "",
      );
      if (existing) go(2);
    } catch (e) {
      fail(String(e));
    } finally {
      loading(false);
    }
  };
  useEffect(() => {
    if (existing) detect();
  }, []);
  const configure = async () => {
    loading(true);
    fail("");
    try {
      const result = await call<Profile>("configure", { drive: chosen });
      save(result);
    } catch (e) {
      fail(String(e));
    } finally {
      loading(false);
    }
  };
  const titles = [
    t("Cho phép Sift tìm ổ đĩa?"),
    t("Ổ đĩa trên máy"),
    t("Chọn ổ lưu trữ"),
  ];
  const content = (
    <>
      {!existing && (
        <div className="step-nav" aria-label={t("Thiết lập")}>
          <span>
            {t("Bước")} {stage + 1} / 3
          </span>
          <div>
            {titles.map((s, i) => (
              <i key={s} className={i <= stage ? "filled" : ""} />
            ))}
          </div>
        </div>
      )}
      {!existing && <h1>{titles[stage]}</h1>}
      {stage === 0 ? (
        <>
          <p>
            {t(
              "Sift cần xem tên, dung lượng và chỗ trống của các ổ trên máy để gợi ý nơi lưu tệp.",
            )}
          </p>
          <div className="access-facts">
            <div className="row">
              <ShieldCheck />
              <span>
                {t("Sift dùng quyền của tài khoản Windows hiện tại.")}
              </span>
            </div>
            <div className="row">
              <HardDrive />
              <span>
                {t("Bạn tự chọn nơi quét. Kết quả được lưu trên máy.")}
              </span>
            </div>
            <div className="row">
              <Archive />
              <span>{t("Sift chỉ chuyển tệp khi bạn xác nhận.")}</span>
            </div>
          </div>
        </>
      ) : stage === 1 ? (
        <>
          {busy ? (
            <p className="row">
              <LoaderCircle className="spin" />
              {t("Đang tìm ổ đĩa…")}
            </p>
          ) : (
            <>
              <p>
                {drives.length
                  ? t("Kiểm tra danh sách trước khi chọn nơi lưu tệp.")
                  : t("Không tìm thấy ổ đĩa sẵn sàng.")}
              </p>
              <div className="setup-drives">
                {drives.map((d) => (
                  <div className="drive-overview row" key={d.root}>
                    <HardDrive />
                    <b className="truncate">
                      {d.name || t("Ổ đĩa")} ({d.root.slice(0, 2)})
                    </b>
                    <small>{d.fs}</small>
                    <span>
                      {size(d.free)} {t("trống")} / {size(d.total)}
                    </span>
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      ) : (
        <>
          <p>
            {recommended
              ? t(
                  "Sift dành riêng ổ đã chọn cho Vault và loại ổ đó khỏi phạm vi quét.",
                )
              : t(
                  "Chưa có ổ NTFS phù hợp ngoài ổ hệ thống. Bạn vẫn có thể quét và chọn Vault sau.",
                )}
          </p>
          <div
            className="setup-drives"
            role="radiogroup"
            aria-label={t("Ổ lưu trữ")}
          >
            {choices.map((d) => (
              <button
                role="radio"
                aria-checked={chosen === d.root}
                key={d.root}
                className="drive-choice row"
                onClick={() => choose(d.root)}
                disabled={busy}
              >
                <HardDrive />
                <span>
                  <b>{d.root}Sift Vault</b>
                  <small>
                    {size(d.free)} {t("trống")} · {t(d.kind)}
                  </small>
                </span>
                {d === recommended && <strong>{t("Đề xuất")}</strong>}
                <i className="check">
                  {chosen === d.root && <Check size={14} />}
                </i>
              </button>
            ))}
            <button
              role="radio"
              aria-checked={!chosen}
              className="drive-choice row"
              onClick={() => choose("")}
              disabled={busy}
            >
              <ShieldCheck />
              <span>
                <b>{t("Chỉ quét")}</b>
                <small>{t("Bạn có thể chọn ổ Vault trong Cài đặt.")}</small>
              </span>
              <i className="check">{!chosen && <Check size={14} />}</i>
            </button>
          </div>
          {recommended && (
            <small>
              {t(
                "Ưu tiên ổ NTFS nội bộ ngoài ổ hệ thống có nhiều chỗ trống nhất.",
              )}
            </small>
          )}
        </>
      )}
      {error && (
        <p className="warning" role="alert">
          {error}
        </p>
      )}
      <div className="row setup-foot">
        <button
          className="plain"
          disabled={busy}
          onClick={() =>
            existing ? close?.() : stage ? go(stage - 1) : win?.close()
          }
        >
          {existing ? t("Hủy") : stage ? t("Quay lại") : t("Thoát")}
        </button>
        {stage === 1 && (
          <button
            className="soft"
            aria-label={t("Tìm lại")}
            disabled={busy}
            onClick={detect}
          >
            <RefreshCw />
            {t("Tìm lại")}
          </button>
        )}
        <button
          className="primary"
          disabled={busy || (stage === 1 && (!drives.length || !!error))}
          onClick={() =>
            stage === 0
              ? detect()
              : stage === 1
                ? (choose(recommended?.root ?? ""), go(2))
                : configure()
          }
        >
          {busy ? (
            <LoaderCircle className="spin" />
          ) : stage === 0 ? (
            t("Cho phép và tìm ổ")
          ) : stage === 1 ? (
            t("Tiếp tục")
          ) : existing ? (
            t("Lưu")
          ) : (
            t("Đến Tổng quan")
          )}
          <ArrowRight />
        </button>
      </div>
    </>
  );
  if (existing)
    return (
      <Modal
        title={t("Chọn ổ lưu trữ")}
        busy={busy}
        close={() => {
          if (!busy) close?.();
        }}
      >
        {content}
      </Modal>
    );
  return (
    <section className="surface setup-card enter" key={stage}>
      {content}
    </section>
  );
}

export function StorageSettings({
  profile,
  locked,
  save,
}: {
  profile: Profile;
  locked: boolean;
  save: (s: Profile) => void;
}) {
  const [edit, show] = useState(false);
  return (
    <section className="surface storage-settings">
      <div className="row spread">
        <div>
          <h2>{t("Ổ lưu trữ")}</h2>
          <p>{profile.drive ? profile.drive + "Sift Vault" : t("Chỉ quét")}</p>
        </div>
        <button className="soft" disabled={locked} onClick={() => show(true)}>
          <Archive />
          {t("Chọn ổ")}
        </button>
      </div>
      {locked && (
        <small>
          {t("Hoàn tất quét và hoàn lại các tệp đang lưu trước khi đổi ổ.")}
        </small>
      )}
      {edit && (
        <Setup
          existing={profile}
          close={() => show(false)}
          save={(p) => {
            show(false);
            save(p);
          }}
        />
      )}
    </section>
  );
}
