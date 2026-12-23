import { t, catalog, language } from "./lang";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
export const native = isTauri();
export const win = native ? getCurrentWindow() : null;
export const call = <T = void>(
  cmd: string,
  args?: Record<string, unknown>,
): Promise<T> =>
  native
    ? invoke<T>(cmd, args).catch((err: unknown) => {
        throw t(String(err));
      })
    : Promise.reject(t("Hãy mở Sift.exe để kết nối Windows."));
export type Drive = {
  root: string;
  name: string;
  kind: string;
  fs: string;
  system: boolean;
  total: number;
  free: number;
};
export type Scan = {
  id: number;
  roots: string[];
  excludes: string[];
  ts: number;
  files: number;
  dirs: number;
  bytes: number;
  errors: number;
  skipped: number;
  state: string;
  elapsed: number;
};
export type Progress = Omit<Scan, "roots" | "ts" | "excludes"> & {
  current: string;
  message: string;
};
export type Item = {
  id: number;
  name: string;
  path: string;
  size: number;
  dir: boolean;
  tag: string;
  trust: number;
  app: string;
  kind: string;
  why: string;
  modified: number;
  issue: string;
  children: number;
  change: number | null;
};
export type Stats = {
  groups: { tag: string; count: number; bytes: number }[];
  apps: string[];
  kinds: string[];
};
export type Page = { items: Item[]; total: number };
export type View =
  "home" | "scan" | "results" | "history" | "settings" | "vault";
const buildFormats = (locale: string) =>
  [0, 1, 2].map(
    (maximumFractionDigits) =>
      new Intl.NumberFormat(locale, { maximumFractionDigits }),
  );
const formats = { vi: buildFormats("vi-VN"), en: buildFormats("en-US") };
export const fmt = (n: number, digits = 0) =>
  (formats[language()][digits] ?? formats[language()][0]).format(n);
export function size(n: number, digits = 1) {
  const level =
    n > 0 ? Math.min(5, Math.floor(Math.log(n) / Math.log(1024))) : 0;
  return (
    fmt(n / 1024 ** level, digits) +
    " " +
    ["B", "KB", "MB", "GB", "TB", "PB"][level]
  );
}
export function date(ts: number) {
  return new Date(ts * 1000).toLocaleString(
    language() === "en" ? "en-US" : "vi-VN",
    {
      hour: "2-digit",
      minute: "2-digit",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    },
  );
}
export function time(n: number) {
  return [Math.floor(n / 3600), Math.floor(n / 60) % 60, n % 60]
    .map((v) => String(v).padStart(2, "0"))
    .join(":");
}
export const tags: Record<string, string> = catalog(() => ({
  clean: t("Nên xóa"),
  review: t("Có thể xóa"),
  keep: t("Không nên xóa"),
  blocked: t("Không thể xóa"),
  unknown: t("Chưa xác định"),
}));
export const trust = catalog(() => [t("Thấp"), t("Trung bình"), t("Cao")]);
export const states: Record<string, string> = catalog(() => ({
  running: t("Đang quét"),
  paused: t("Đã tạm dừng"),
  partial: t("Quét một phần"),
  done: t("Hoàn tất"),
  cancelled: t("Đã hủy"),
  interrupted: t("Bị gián đoạn"),
  failed: t("Gặp lỗi"),
}));
export const kinds: Record<string, [string, string]> = catalog(() => ({
  folder: [
    t("Thư mục"),
    t("Chứa tệp và thư mục con. Dung lượng chỉ bao gồm những tệp đã đọc được."),
  ],
  program: [t("Chương trình"), t("Dùng để chạy hoặc cài đặt phần mềm.")],
  system: [
    t("Thư viện, trình điều khiển"),
    t("Cung cấp mã hoặc thành phần hỗ trợ cho Windows và phần mềm."),
  ],
  image: [t("Hình ảnh"), t("Lưu hình ảnh hoặc dữ liệu đồ họa.")],
  video: ["Video", t("Lưu hình ảnh chuyển động, có thể kèm âm thanh.")],
  audio: [t("Âm thanh"), t("Lưu nhạc hoặc bản ghi âm.")],
  archive: [
    t("Gói lưu trữ"),
    t("Có thể chứa nhiều tài liệu, bộ cài hoặc bản sao dữ liệu."),
  ],
  document: [
    t("Tài liệu"),
    t("Chứa văn bản, bảng tính, bản trình bày hoặc dữ liệu cá nhân."),
  ],
  code: [
    t("Mã nguồn"),
    t("Dùng để xây dựng chương trình, giao diện hoặc chạy tác vụ."),
  ],
  backup: [
    t("Sao lưu, đĩa ảo"),
    t("Có thể dùng để phục hồi dữ liệu hoặc chứa cả một hệ thống."),
  ],
  data: [
    t("Dữ liệu, cấu hình"),
    t("Có thể chứa tùy chọn, dữ liệu tài khoản hoặc cơ sở dữ liệu phần mềm."),
  ],
  temp: [
    t("Tệp tạm"),
    t("Thường là dữ liệu trung gian trong lúc ứng dụng làm việc."),
  ],
  log: [t("Nhật ký, chẩn đoán"), t("Ghi lại sự kiện để điều tra sự cố.")],
  cache: [
    t("Bộ nhớ đệm"),
    t("Giúp phần mềm tải lại tài nguyên đã dùng nhanh hơn."),
  ],
  other: [
    t("Loại khác"),
    t("Chưa có đủ thông tin để xác định công dụng từ siêu dữ liệu."),
  ],
}));
export const reasons: Record<string, [string, string]> = catalog(() => ({
  model_blob: [
    t(
      "Tên SHA-256 và vị trí models\\blobs cho thấy đây là một khối dữ liệu của kho mô hình. Nhiều mô hình có thể cùng tham chiếu đến nó.",
    ),
    t(
      "Xóa hoặc chuyển riêng khối này có thể làm hỏng liên kết trong tệp mô tả (manifest). Không thể suy ra tên mô hình hay khẳng định đây là trọng số chỉ từ mã băm.",
    ),
  ],
  unknown: [
    t("Chưa có đủ bằng chứng để khuyên dọn mục này."),
    t("Có thể mất dữ liệu chưa nhận diện được. Hãy giữ lại."),
  ],
  protected: [
    t("Thuộc khu vực được bảo vệ hoặc mang thuộc tính hệ thống."),
    t("Windows hay phần mềm có thể không khởi động được."),
  ],
  installed: [
    t("Đường dẫn nằm trong thư mục cài đặt đã đăng ký trên máy."),
    t(
      "Phần mềm có thể không hoạt động. Hãy dùng chức năng gỡ cài đặt của Windows.",
    ),
  ],
  folder: [
    t("Thư mục có thể chứa dữ liệu thuộc nhiều nhóm khác nhau."),
    t("Xóa thư mục sẽ ảnh hưởng tới tất cả mục con, kể cả phần chưa quét."),
  ],
  readonly: [
    t("Windows đánh dấu mục này là chỉ đọc."),
    t("Có thể mất bản gốc hoặc phá vỡ cấu hình."),
  ],
  valuable: [
    t("Loại tệp hoặc vị trí cho thấy đây có thể là dữ liệu cần giữ."),
    t("Có thể mất nội dung cá nhân, bản sao hoặc thành phần ứng dụng."),
  ],
  temp: [
    t(
      "Tệp .tmp nằm trực tiếp trong thư mục tạm của tài khoản, chưa sửa ít nhất 14 ngày. Không phát hiện chặn quyền xóa khi kiểm tra.",
    ),
    t(
      "Chỉ cân nhắc sau khi đóng ứng dụng và lưu công việc. Có thể mất dữ liệu phục hồi phiên.",
    ),
  ],
  log: [
    t("Nhật ký trong thư mục tạm, chưa sửa ít nhất 30 ngày."),
    t("Có thể mất thông tin cần để điều tra lỗi."),
  ],
  cache: [
    t(
      "Vị trí và cấu trúc tên phù hợp bộ nhớ đệm đã biết, chưa sửa ít nhất 7 ngày.",
    ),
    t(
      "Tài nguyên có thể phải tải hoặc biên dịch lại. Ưu tiên công cụ dọn dẹp của ứng dụng.",
    ),
  ],
  hardlink: [
    t("Nhiều tên tệp cùng trỏ đến dữ liệu này."),
    t(
      "Xóa một tên chưa chắc giải phóng dung lượng và có thể làm hỏng tham chiếu.",
    ),
  ],
  appdata: [
    t("Thuộc vùng dữ liệu ứng dụng và chưa đủ bằng chứng để dọn."),
    t("Có thể mất tùy chọn, phiên làm việc hoặc dữ liệu cục bộ."),
  ],
  denied: [
    t("Windows đã từ chối quyền truy cập cần thiết khi kiểm tra."),
    t(
      "Khả năng xóa chưa được xác minh đầy đủ. Không thay đổi quyền để dọn tệp.",
    ),
  ],
  locked: [
    t("Windows báo xung đột chia sẻ hoặc khóa tệp tại thời điểm kiểm tra."),
    t("Có thể làm gián đoạn tác vụ đang chạy. Hãy lưu công việc trước."),
  ],
  gone: [
    t("Không tìm thấy mục khi kiểm tra."),
    t("Dữ liệu có thể đã thay đổi trong lúc quét."),
  ],
  error: [
    t("Không đọc được siêu dữ liệu hoặc không kiểm tra được trạng thái."),
    t("Chưa thể đánh giá ảnh hưởng. Hãy giữ lại."),
  ],
  excluded: [
    t("Nằm trong phạm vi loại trừ hoặc vùng dữ liệu riêng của Sift."),
    t("Sift không phân tích nội dung này."),
  ],
  link: [
    t("Điểm chuyển hướng, liên kết hoặc mục đồng bộ đám mây."),
    t("Sift bỏ qua để tránh đi ra ngoài phạm vi quét."),
  ],
  limit: [
    t("Độ sâu hoặc tên mục vượt giới hạn xử lý an toàn."),
    t("Không có đánh giá cho phần đã bỏ qua."),
  ],
}));
