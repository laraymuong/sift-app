# Đăng Sift 1.3.0 lên GitHub

Đã có commit `fe848fc` trên nhánh `main` và thẻ `v1.3.0`. Chưa có kho từ xa nào được liên kết. Hướng dẫn này chỉ để trên máy.

## 1. Tạo kho trống

Vào [GitHub New](https://github.com/new), chọn tài khoản `laraymuong` và đặt tên `Sift`. Chọn **Public** nếu muốn mọi người tải. Để trống README, .gitignore và license rồi bấm **Create repository**.

## 2. Đẩy mã nguồn và thẻ

Mở PowerShell trong thư mục dự án và chạy lần lượt các lệnh dưới đây. Dùng trình duyệt để đăng nhập GitHub nếu Git yêu cầu.

```powershell
Set-Location -LiteralPath 'C:\Users\Admin\Documents\ChatGPT\Sift - File Controll'
git remote add origin https://github.com/laraymuong/Sift.git
git push -u origin main
git push origin v1.3.0
```

Nếu đã thêm `origin`, dùng `git remote -v` để kiểm tra địa chỉ và bỏ qua lệnh thêm. Nếu đặt tên khác, dùng địa chỉ HTTPS GitHub hiển thị trong kho mới. Nếu kho có sẵn commit, đừng ép ghi đè.

## 3. Đăng bộ cài

Vào [tạo bản phát hành](https://github.com/laraymuong/Sift/releases/new), chọn thẻ `v1.3.0`, đặt tên **Sift 1.3.0 · Windows x64**. Dùng mô tả bên dưới và đính kèm đúng 5 tệp cùng thư mục với hướng dẫn này.

- `Sift-Setup-x64.exe` là bộ cài.
- `Sift.exe` chạy trực tiếp.
- `SHA256SUMS.txt` chứa mã kiểm tra bốn tệp.
- `THIRD_PARTY_NOTICES.txt` ghi thông tin thư viện.
- `Sift-1.3.0-source.zip` là bản mã nguồn đã đối chiếu với dự án.

Bấm **Publish release**. Mở [trang Releases](https://github.com/laraymuong/Sift/releases) để kiểm tra các tệp tải xuống. Không tải cả thư mục làm việc lên GitHub.

## Mô tả gợi ý cho bản phát hành

> **Tiếng Việt**  
> Sift giúp tìm tệp lớn và chuyển tệp sang ổ khác trên Windows x64. Bản 1.3 thêm thiết lập lần đầu, gợi ý ổ Vault, giao diện Anh/Việt và chuyển động chậm hơn. Chạy Sift.exe hoặc cài bằng Sift-Setup-x64.exe.  
> Khi nâng cấp, hãy đóng Sift cũ và giữ nguyên dữ liệu ứng dụng cùng thư mục Sift Vault. Xóa bản lưu trong Vault là vĩnh viễn.
>
> **English**  
> Sift finds large files and moves selected files to another drive on Windows x64. Version 1.3 adds guided setup, a recommended Vault drive, English and Vietnamese interfaces, and slower animations. Run Sift.exe directly or use Sift-Setup-x64.exe.  
> Close the previous version before upgrading. Keep your Sift app data and Sift Vault folder. Vault deletion is permanent.
>
> Requires WebView2. Unsigned Windows builds. Archive requires NTFS source and destination drives.

Tài liệu GitHub về [đẩy mã nguồn có sẵn](https://docs.github.com/en/migrations/importing-source-code/using-the-command-line-to-import-source-code/adding-locally-hosted-code-to-github) và [đính kèm bộ cài vào Releases](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository).
