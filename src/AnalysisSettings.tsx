import { t, catalog } from "./lang";
import { useEffect, useState } from "react";
import {
  Check,
  KeyRound,
  LoaderCircle,
  Monitor,
  ListChecks,
  PlugZap,
  ShieldCheck,
} from "lucide-react";
import { call } from "./api";
type Protocol = "chat" | "responses" | "messages";
type Custom = { custom: { base: string; protocol: Protocol } };
type Endpoint = "llama" | "desktop" | "server" | Custom;
const targets = {
  llama: "llama.cpp",
  desktop: "FreeLLMAPI Desktop",
  server: "FreeLLMAPI Server",
};
const protocols = {
  chat: "Chat Completions",
  responses: "Responses",
  messages: "Messages",
};
export type Analysis = { endpoint: Endpoint; model: string } | null;
export const providerName = ({ endpoint: e }: NonNullable<Analysis>) =>
  typeof e === "string" ? targets[e] : e.custom.base;
const id = (e: Endpoint) =>
  typeof e === "string" ? e : e.custom.protocol + "|" + e.custom.base;
const valid = (e: Endpoint) =>
  typeof e === "string"
    ? Object.hasOwn(targets, e)
    : !!e?.custom &&
      typeof e.custom.base === "string" &&
      e.custom.base.startsWith("https://") &&
      Object.hasOwn(protocols, e.custom.protocol);
function read<T>(key: string, init: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") ?? init;
  } catch {
    return init;
  }
}
export function preference(): Analysis {
  const s = read<Analysis>("sift-analysis", null);
  return s && valid(s.endpoint) && typeof s.model === "string" && s.model
    ? s
    : null;
}
function profiles() {
  const saved = read<Endpoint[]>("sift-endpoints", []);
  return Array.isArray(saved)
    ? saved.filter((e) => valid(e) && e !== "llama")
    : [];
}
const tabs = catalog(
  () =>
    [
      { key: "rules", label: t("Quy tắc"), Icon: ListChecks },
      { key: "local", label: "Local AI", Icon: Monitor },
      { key: "key", label: "API key", Icon: KeyRound },
    ] as const,
);
type Mode = (typeof tabs)[number]["key"];
export function AnalysisSettings({
  selection,
  apply,
}: {
  selection: Analysis;
  apply: (s: Analysis) => void;
}) {
  const [mode, setMode] = useState<Mode>(
    !selection ? "rules" : selection.endpoint === "llama" ? "local" : "key",
  );
  const [saved, remember] = useState(profiles);
  const [api, changeApi] = useState<Endpoint | "new">(() =>
    selection && selection.endpoint !== "llama"
      ? selection.endpoint
      : (saved.find((e) => id(e) === localStorage.getItem("sift-last-api")) ??
        saved[0] ??
        "new"),
  );
  const [base, url] = useState(""),
    [protocol, format] = useState<Protocol>("chat");
  const [error, fail] = useState("");
  const choose = (e: Endpoint | "new") => {
    fail("");
    changeApi(e);
    if (e !== "new") localStorage.setItem("sift-last-api", id(e));
  };
  const register = (e: Endpoint, remove = false) => {
    const next = saved.filter((x) => id(x) !== id(e));
    if (!remove) next.push(e);
    localStorage.setItem("sift-endpoints", JSON.stringify(next));
    remember(next);
    if (remove) {
      localStorage.removeItem("sift-last-api");
      choose("new");
    }
  };
  const update = (s: Analysis) => {
    localStorage.setItem("sift-analysis", JSON.stringify(s));
    apply(s);
  };
  const options: Endpoint[] = [...saved];
  if (api !== "new" && !options.some((e) => id(e) === id(api)))
    options.unshift(api);
  const configure = () => {
    try {
      const address = base.trim().replace(/\/+$/, "");
      if (
        protocol === "chat" &&
        ["http://127.0.0.1:31415/v1", "http://127.0.0.1:3001/v1"].includes(
          address,
        )
      ) {
        choose(address.includes(":31415/") ? "desktop" : "server");
        url("");
        return;
      }
      if (!base.trim().startsWith("https://") || /[?#@\\\s]/.test(base.trim()))
        throw Error();
      const parsed = new URL(base.trim());
      if (
        parsed.username ||
        parsed.password ||
        parsed.protocol !== "https:" ||
        /\/(models|chat\/completions|messages|responses)\/?$/i.test(
          parsed.pathname,
        )
      )
        throw Error();
      choose({
        custom: { base: parsed.toString().replace(/\/+$/, ""), protocol },
      });
      url("");
    } catch {
      fail(
        t(
          "Nhập URL gốc HTTPS, không kèm thông tin đăng nhập, tham số hay tên lệnh.",
        ),
      );
    }
  };
  const endpoint = mode === "local" ? "llama" : api;
  return (
    <section className="surface analysis">
      <h2>{t("Phân tích tệp")}</h2>
      <div
        className="mode-switch inset"
        role="group"
        aria-label={t("Chế độ phân tích")}
      >
        {tabs.map(({ key, label, Icon }) => (
          <button
            key={key}
            aria-pressed={mode === key}
            onClick={() => {
              setMode(key);
              if (key === "rules") update(null);
            }}
          >
            <Icon size={18} />
            {label}
          </button>
        ))}
      </div>
      {mode === "rules" ? (
        <p>
          {t(
            "Sift phân loại bằng quy tắc trên máy và đối chiếu với Windows. Không cần mô hình hay kết nối mạng.",
          )}
        </p>
      ) : (
        <>
          {mode === "key" && (
            <div className="api-host">
              {!options.length ? (
                <h3>{t("Thêm nhà cung cấp")}</h3>
              ) : (
                <div className="row spread">
                  <label htmlFor="api-preset">{t("Nhà cung cấp")}</label>
                  <select
                    id="api-preset"
                    value={api === "new" ? "new" : id(api)}
                    onChange={(e) =>
                      choose(
                        options.find((x) => id(x) === e.target.value) ?? "new",
                      )
                    }
                  >
                    <option value="new">{t("Thêm nhà cung cấp…")}</option>
                    {options.map((e) => (
                      <option value={id(e)} key={id(e)}>
                        {typeof e === "string"
                          ? targets[e]
                          : e.custom.base +
                            " · " +
                            protocols[e.custom.protocol]}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {api === "new" && (
                <>
                  <p>
                    {t(
                      "Nhập URL gốc của dịch vụ bạn tin cậy. Chọn giao thức phù hợp với API của dịch vụ đó.",
                    )}
                  </p>
                  <div className="row api-url">
                    <input
                      className="inset"
                      type="url"
                      aria-label={t("URL gốc API")}
                      placeholder="https://api.example.com/v1"
                      spellCheck={false}
                      value={base}
                      maxLength={512}
                      onChange={(e) => url(e.target.value)}
                    />
                    <select
                      value={protocol}
                      aria-label={t("Giao thức API")}
                      onChange={(e) => format(e.target.value as Protocol)}
                    >
                      {Object.entries(protocols).map(([k, v]) => (
                        <option value={k} key={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                    <button
                      className="soft"
                      disabled={!base.trim()}
                      onClick={configure}
                    >
                      {t("Tiếp tục")}
                    </button>
                  </div>
                  {error && (
                    <p className="warning" role="alert">
                      {error}
                    </p>
                  )}
                  <small>
                    {protocol === "messages"
                      ? t("Messages dùng x-api-key.")
                      : t("Dùng khóa Bearer.")}{" "}
                    {t("Dịch vụ có thể tính phí theo yêu cầu.")}
                  </small>
                </>
              )}
            </div>
          )}
          {endpoint !== "new" && (
            <Connection
              key={id(endpoint)}
              {...{ endpoint, selection, update, register }}
            />
          )}
        </>
      )}
      <div className="active-analysis row">
        <ShieldCheck size={18} />
        <span>
          {t("Đang dùng")}{" "}
          <b>
            {selection
              ? providerName(selection) + " · " + selection.model
              : t("quy tắc trên máy")}
          </b>
        </span>
      </div>
    </section>
  );
}
function Connection({
  endpoint,
  selection,
  update,
  register,
}: {
  endpoint: Endpoint;
  selection: Analysis;
  update: (s: Analysis) => void;
  register: (e: Endpoint, remove?: boolean) => void;
}) {
  const local = endpoint === "llama",
    custom = typeof endpoint === "object";
  const target = id(endpoint);
  const active =
    selection && id(selection.endpoint) === target ? selection : null;
  const catalogKey = "sift-catalog-" + target,
    modelKey = "sift-model-" + target;
  const [key, input] = useState(""),
    [has, setHas] = useState(false),
    [editing, edit] = useState(false),
    [busy, start] = useState(false);
  const [options, list] = useState<string[]>(() => {
    const rows = read<string[]>(catalogKey, []);
    return Array.isArray(rows) ? rows.filter((x) => typeof x === "string") : [];
  });
  const [model, pick] = useState(
    active?.model ?? localStorage.getItem(modelKey) ?? "",
  );
  const [manual, type] = useState(
    !!custom && !!model && !options.includes(model),
  );
  const [error, fail] = useState(""),
    [status, note] = useState(""),
    [ready, loaded] = useState(local);
  useEffect(() => {
    if (local) return;
    let live = true;
    call<boolean>("key_status", { endpoint })
      .then((s) => {
        if (live) {
          setHas(s);
          loaded(true);
        }
      })
      .catch((e) => {
        if (live) fail(String(e));
      });
    return () => {
      live = false;
    };
  }, [target]);
  const perform = async (fn: () => Promise<void>) => {
    start(true);
    fail("");
    note("");
    try {
      await fn();
    } catch (e) {
      fail(String(e));
    } finally {
      start(false);
    }
  };
  const save = (value: string) =>
    perform(async () => {
      await call("set_key", { endpoint, key: value });
      input("");
      edit(false);
      setHas(!!value);
      if (!value) {
        localStorage.removeItem(catalogKey);
        localStorage.removeItem(modelKey);
        list([]);
        pick("");
        type(false);
        if (active) update(null);
      }
      register(endpoint, !value);
      note(
        value
          ? t("Đã lưu khóa trong Windows Credential Manager.")
          : t("Đã xóa khóa và danh sách mô hình."),
      );
    });
  const check = () =>
    perform(async () => {
      const models = await call<string[]>("check_ai", { endpoint });
      list(models);
      type(false);
      const next = models.includes(model)
        ? model
        : models.length === 1
          ? models[0]
          : "";
      pick(next);
      if (active && !models.includes(active.model)) update(null);
      localStorage.setItem(catalogKey, JSON.stringify(models));
      note(
        t("Đã nhận ") +
          models.length +
          t(" mô hình. Chọn mô hình hội thoại rồi bấm Áp dụng.", models.length),
      );
    });
  const use = () => {
    const name = model.trim();
    if (!name || (!manual && !options.includes(name) && name !== active?.model))
      return;
    localStorage.setItem(modelKey, name);
    update({ endpoint, model: name });
    note(t("Đã lưu. Mở chi tiết tệp để đặt câu hỏi."));
    fail("");
  };
  const visible = (local || has) && (options.length > 0 || !!active || manual);
  const masked = has && !editing;
  return (
    <div className="connection">
      <div className="row spread">
        <h3>
          {local
            ? t("Máy chủ llama.cpp")
            : custom
              ? protocols[endpoint.custom.protocol]
              : targets[endpoint]}
        </h3>
        <code>
          {custom
            ? endpoint.custom.base
            : "127.0.0.1:" +
              (local ? "8080" : endpoint === "desktop" ? "31415" : "3001") +
              "/v1"}
        </code>
      </div>
      <p>
        {local
          ? t(
              "Dùng mô hình hội thoại đang chạy trên máy, không cần khóa. Chọn mô hình có hỗ trợ tiếng Việt và JSON.",
            )
          : custom
            ? t(
                "Kiểm tra đúng tên miền trước khi lưu khóa. Nhà cung cấp có thể tính phí cho yêu cầu AI.",
              )
            : t(
                "Dùng khóa chung của FreeLLMAPI. Bộ định tuyến có thể chuyển tiếp yêu cầu ra ngoài máy và phát sinh chi phí.",
              )}
      </p>
      {!local && (
        <>
          <label className="row" htmlFor="sift-key">
            <KeyRound size={16} />
            API key {has && <small className="clean">{t("Đã lưu")}</small>}
          </label>
          <div className="row keys">
            <input
              className="inset"
              id="sift-key"
              type="password"
              autoComplete="off"
              spellCheck={false}
              maxLength={2048}
              readOnly={masked}
              disabled={busy || !ready}
              value={masked ? "••••••••••••••••" : key}
              onChange={(e) => input(e.target.value)}
              placeholder={ready ? t("Nhập API key") : t("Đang kiểm tra…")}
            />
            {masked ? (
              <button
                className="soft"
                disabled={busy}
                onClick={() => edit(true)}
              >
                {t("Đổi khóa")}
              </button>
            ) : (
              <button
                className="soft"
                disabled={!key.trim() || busy || !ready}
                onClick={() => save(key.trim())}
              >
                {t("Lưu khóa")}
              </button>
            )}
            {has && (
              <button
                className="plain"
                disabled={busy}
                onClick={() => {
                  if (editing) {
                    edit(false);
                    input("");
                  } else save("");
                }}
              >
                {editing ? t("Hủy") : t("Xóa khóa")}
              </button>
            )}
          </div>
          <small>
            {t(
              "Khóa được lưu riêng cho địa chỉ này trong Windows Credential Manager.",
            )}
          </small>
        </>
      )}
      <div className="row connect-actions">
        <button
          className="soft"
          disabled={busy || (!local && !masked)}
          onClick={check}
        >
          {busy ? <LoaderCircle className="spin" /> : <PlugZap />}
          {t("Kiểm tra kết nối")}
        </button>
        {custom && has && (
          <button
            className="plain"
            disabled={busy}
            onClick={() => {
              type(!manual);
              pick(manual ? (active?.model ?? "") : "");
            }}
          >
            {manual ? t("Chọn từ danh sách") : t("Nhập mã mô hình")}
          </button>
        )}
      </div>
      {visible && (
        <div className="row model-choose">
          {manual ? (
            <input
              maxLength={256}
              placeholder={t("Mã mô hình do dịch vụ cung cấp")}
              className="inset"
              aria-label={t("Mã mô hình")}
              value={model}
              onChange={(e) => pick(e.target.value)}
            />
          ) : (
            <select
              aria-label={t("Mô hình")}
              disabled={busy}
              value={model}
              onChange={(e) => pick(e.target.value)}
            >
              <option value="">{t("Chọn mô hình")}</option>
              {[
                ...new Set(
                  options.length ? options : active ? [active.model] : [],
                ),
              ].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          )}
          <button
            className="primary"
            disabled={
              busy ||
              !model.trim() ||
              editing ||
              (!manual && !options.includes(model) && model !== active?.model)
            }
            onClick={use}
          >
            <Check />
            {t("Áp dụng")}
          </button>
        </div>
      )}
      {(error || status) && (
        <p role="status" className={error ? "warning" : ""}>
          {error || status}
        </p>
      )}
    </div>
  );
}
