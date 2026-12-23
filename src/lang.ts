import { en } from "./en";
export type Language = "vi" | "en";
const key = "sift-language";
let current: Language = localStorage.getItem(key) === "en" ? "en" : "vi";
document.documentElement.lang = current;
const listeners = new Set<() => void>();
const refresh: Array<() => void> = [];
export const language = () => current;
export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function setLanguage(next: Language) {
  if (current === next) return;
  current = next;
  document.documentElement.lang = next;
  localStorage.setItem(key, next);
  refresh.forEach((update) => update());
  listeners.forEach((notify) => notify());
}
// For fixed-shape module-level label tables. Preserve references on locale change.
export function catalog<T extends object>(make: () => T): T {
  const labels = make();
  refresh.push(() => Object.assign(labels, make()));
  return labels;
}
const singular: Record<string, string> = {
  tệp: "file",
  "tệp ·": "file ·",
  "thư mục ·": "folder ·",
  "tệp đang lưu": "stored file",
  "bản ghi": "record",
  giây: "second",
  mục: "item",
  "vị trí": "location",
  "tệp chưa xử lý.": "unprocessed file.",
  "mục gặp lỗi": "item failed",
  "mục ra CSV.": "item to CSV.",
  "mô hình. Chọn mô hình hội thoại rồi bấm Áp dụng.":
    "model. Choose a chat model and click Apply.",
};
export function t(message: string, count?: number) {
  if (current === "vi") return message;
  const text = message.trim();
  if (
    count !== undefined &&
    Math.round(count) === 1 &&
    Object.hasOwn(singular, text)
  )
    return message.replace(text, () => singular[text]);
  if (Object.hasOwn(en, text)) return message.replace(text, () => en[text]);
  const prefix = text.split(" (")[0];
  if (prefix !== text && Object.hasOwn(en, prefix))
    return message.replace(prefix, () => en[prefix]);
  return message
    .replace(/^Máy chủ trả về lỗi (\d+)\./, "Server error $1.")
    .replace(
      /^Hãy đóng ứng dụng đang dùng tệp trước khi chuyển\. /,
      "Close the app using this file before moving it. ",
    );
}
