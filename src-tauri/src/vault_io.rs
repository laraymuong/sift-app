//! Windows primitives for transferring one regular file between NTFS volumes.
use crate::platform::{extended, wide};
use sha2::{Digest, Sha256};
use std::{
    ffi::c_void,
    fs::{File, OpenOptions},
    io::{self, Read},
    mem::{offset_of, size_of},
    os::windows::{
        ffi::OsStrExt,
        fs::{MetadataExt, OpenOptionsExt},
        io::AsRawHandle,
    },
    path::Path,
    ptr::null_mut,
    sync::atomic::{AtomicU64, Ordering::Relaxed},
};
use windows_sys::Win32::{
    Foundation::*,
    Security::{Authorization::*, *},
    Storage::FileSystem::*,
    System::Threading::*,
};

pub type Result<T> = std::result::Result<T, String>;
fn system(op: &str) -> String {
    format!("{op} ({})", io::Error::last_os_error())
}
fn wide_path(p: &Path) -> Vec<u16> {
    extended(p).as_os_str().encode_wide().chain([0]).collect()
}

// Only the current Windows user, SYSTEM and local administrators inherit access.
// Never change ACLs of existing directories.
pub fn private_dir(p: &Path) -> Result<()> {
    let mut token = null_mut();
    let mut buf = [0u64; 128];
    let mut needed = 0;
    let mut sid = null_mut();
    unsafe {
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 {
            return Err(system("Không đọc được tài khoản Windows"));
        }
        let ok = GetTokenInformation(
            token,
            TokenUser,
            buf.as_mut_ptr().cast(),
            size_of_val(&buf) as u32,
            &mut needed,
        );
        CloseHandle(token);
        if ok == 0
            || ConvertSidToStringSidW((*(buf.as_ptr().cast::<TOKEN_USER>())).User.Sid, &mut sid)
                == 0
        {
            return Err("Không xác định được tài khoản Windows.".into());
        }
        let mut n = 0;
        while *sid.add(n) != 0 {
            n += 1
        }
        let user = String::from_utf16_lossy(std::slice::from_raw_parts(sid, n));
        LocalFree(sid.cast());
        let acl = wide(&format!(
            "D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FA;;;{user})"
        ));
        let mut descriptor = null_mut();
        if ConvertStringSecurityDescriptorToSecurityDescriptorW(
            acl.as_ptr(),
            SDDL_REVISION_1,
            &mut descriptor,
            null_mut(),
        ) == 0
        {
            return Err(system("Không tạo được quyền riêng cho Vault"));
        }
        let attrs = SECURITY_ATTRIBUTES {
            nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: descriptor,
            bInheritHandle: 0,
        };
        let result = if CreateDirectoryW(wide_path(p).as_ptr(), &attrs) == 0 {
            Err(system("Không tạo được thư mục Vault"))
        } else {
            Ok(())
        };
        LocalFree(descriptor);
        result
    }
}

pub fn volume(p: &Path) -> Result<(u64, u32)> {
    let text = p.to_str().ok_or("Đường dẫn không hợp lệ.")?;
    crate::platform::normalized(text)?;
    let w = wide(text.get(..3).ok_or("Thiếu ký tự ổ đĩa.")?);
    let mut available = 0;
    let mut serial = 0;
    let mut fs = [0u16; 32];
    unsafe {
        if GetVolumeInformationW(
            w.as_ptr(),
            null_mut(),
            0,
            &mut serial,
            null_mut(),
            null_mut(),
            fs.as_mut_ptr(),
            32,
        ) == 0
            || GetDiskFreeSpaceExW(w.as_ptr(), &mut available, null_mut(), null_mut()) == 0
        {
            return Err("Ổ đĩa không khả dụng. Kiểm tra lại kết nối ổ.".into());
        }
    }
    if !fs.starts_with(&wide("NTFS")) {
        return Err("Archive hiện chỉ hỗ trợ NTFS để giữ nguyên các luồng dữ liệu của tệp.".into());
    }
    Ok((available, serial))
}
pub fn open(p: &Path, access: u32, share: u32) -> Result<File> {
    OpenOptions::new().access_mode(access).share_mode(share).custom_flags(FILE_FLAG_OPEN_REPARSE_POINT|FILE_FLAG_SEQUENTIAL_SCAN)
        .open(extended(p)).map_err(|_|"Tệp không còn ở vị trí này, đang được dùng hoặc không đủ quyền. Hãy đóng ứng dụng liên quan và thử lại.".into())
}
pub fn fingerprint(f: &File) -> Result<String> {
    let mut i = BY_HANDLE_FILE_INFORMATION::default();
    if unsafe { GetFileInformationByHandle(f.as_raw_handle(), &mut i) } == 0 {
        return Err(system("Không đọc được mã tệp"));
    }
    let flags = FILE_ATTRIBUTE_DIRECTORY
        | FILE_ATTRIBUTE_SYSTEM
        | FILE_ATTRIBUTE_ENCRYPTED
        | FILE_ATTRIBUTE_READONLY
        | FILE_ATTRIBUTE_REPARSE_POINT
        | FILE_ATTRIBUTE_OFFLINE
        | FILE_ATTRIBUTE_SPARSE_FILE
        | FILE_ATTRIBUTE_HIDDEN;
    if i.nNumberOfLinks != 1 || i.dwFileAttributes & flags != 0 {
        return Err("Chỉ hỗ trợ tệp thông thường, không bị bảo vệ hoặc liên kết.".into());
    }
    let m = f.metadata().map_err(|_| "Không đọc được thông tin tệp.")?;
    Ok(format!(
        "{}-{}-{}-{}-{}-{}",
        i.dwVolumeSerialNumber,
        i.nFileIndexHigh,
        i.nFileIndexLow,
        m.creation_time(),
        m.last_write_time(),
        m.len()
    ))
}
unsafe extern "system" fn progress(
    _: i64,
    done: i64,
    _: i64,
    _: i64,
    _: u32,
    _: u32,
    _: HANDLE,
    _: HANDLE,
    data: *const c_void,
) -> u32 {
    let counter = &*data.cast::<AtomicU64>();
    counter.store(done.max(0) as u64, Relaxed);
    PROGRESS_CONTINUE
}
pub fn copy(from: &Path, to: &Path, bytes: &AtomicU64) -> Result<()> {
    // CopyFileEx is synchronous, so the callback cannot outlive this reference.
    if unsafe {
        CopyFileExW(
            wide_path(from).as_ptr(),
            wide_path(to).as_ptr(),
            Some(progress),
            std::ptr::from_ref(bytes).cast(),
            null_mut(),
            COPY_FILE_FAIL_IF_EXISTS | COPY_FILE_COPY_SYMLINK,
        )
    } == 0
    {
        return Err(system("Không sao chép được. Bản nguồn vẫn còn nguyên"));
    }
    Ok(())
}

fn streams(f: &File) -> Result<Vec<(String, u64)>> {
    let mut buf = [0u64; 8192];
    if unsafe {
        GetFileInformationByHandleEx(
            f.as_raw_handle(),
            FileStreamInfo,
            buf.as_mut_ptr().cast(),
            size_of_val(&buf) as u32,
        )
    } == 0
    {
        return Err(system("Không thể xác minh luồng dữ liệu NTFS"));
    }
    let mut at = 0usize;
    let mut result = Vec::new();
    let fail = "Không thể xác minh tên luồng NTFS.";
    loop {
        if !at.is_multiple_of(8) || at + size_of::<FILE_STREAM_INFO>() > size_of_val(&buf) {
            return Err(fail.into());
        }
        let row = unsafe { &*buf.as_ptr().add(at / 8).cast::<FILE_STREAM_INFO>() };
        let len = row.StreamNameLength as usize;
        let offset = at + offset_of!(FILE_STREAM_INFO, StreamName);
        if !len.is_multiple_of(2)
            || len == 0
            || offset + len > size_of_val(&buf)
            || row.StreamSize < 0
        {
            return Err(fail.into());
        }
        let name = String::from_utf16(unsafe {
            std::slice::from_raw_parts(buf.as_ptr().cast::<u8>().add(offset).cast::<u16>(), len / 2)
        })
        .map_err(|_| fail)?;
        if !name.starts_with(':') || !name.ends_with(":$DATA") || name.contains(['\\', '/', '\0']) {
            return Err(fail.into());
        }
        result.push((name, row.StreamSize as u64));
        if row.NextEntryOffset == 0 {
            break;
        }
        at += row.NextEntryOffset as usize;
    }
    result.sort();
    if !result.iter().any(|(name, _)| name == "::$DATA") {
        return Err(fail.into());
    }
    Ok(result)
}
pub fn digest(file: &File, path: &Path, progress: &AtomicU64) -> Result<String> {
    // Frame each named stream separately so a different set of streams cannot
    // validate as the same payload. Include Zone.Identifier on downloaded files.
    let list = streams(file)?;
    let mut hash = Sha256::new();
    let mut buffer = vec![0u8; 1024 * 1024];
    for (name, expected) in &list {
        hash.update((name.len() as u64).to_le_bytes());
        hash.update(name.as_bytes());
        hash.update(expected.to_le_bytes());
        let aux;
        let mut source = if name == "::$DATA" {
            file
        } else {
            let mut stream = path.as_os_str().to_owned();
            stream.push(name);
            aux = open(
                Path::new(&stream),
                GENERIC_READ,
                FILE_SHARE_DELETE | FILE_SHARE_READ,
            )?;
            &aux
        };
        let mut len = 0;
        loop {
            let count = source
                .read(&mut buffer)
                .map_err(|_| "Lỗi đọc trong khi xác minh. Giữ lại bản nguồn.")?;
            if count == 0 {
                break;
            }
            len += count as u64;
            hash.update(&buffer[..count]);
            progress.store(len, Relaxed);
        }
        if len != *expected {
            return Err("Tệp đã thay đổi khi đang chuyển.".into());
        }
    }
    if streams(file)? != list {
        return Err("Các luồng dữ liệu đã thay đổi khi đang chuyển.".into());
    }
    Ok(format!("{:x}", hash.finalize()))
}

pub fn publish(file: &File, to: &Path) -> Result<()> {
    let path = wide_path(to);
    let bytes = (path.len() - 1) * 2;
    let length = size_of::<FILE_RENAME_INFO>() + bytes;
    let mut buf = vec![0u64; length.div_ceil(8)];
    unsafe {
        let info = buf.as_mut_ptr().cast::<FILE_RENAME_INFO>();
        // Zero-filled ReplaceIfExists is false. Never replace a file that was
        // recreated at the original path while a restore was being verified.
        (*info).FileNameLength = bytes as u32;
        std::ptr::copy_nonoverlapping(
            path.as_ptr(),
            buf.as_mut_ptr()
                .cast::<u8>()
                .add(offset_of!(FILE_RENAME_INFO, FileName))
                .cast::<u16>(),
            path.len(),
        );
        if SetFileInformationByHandle(
            file.as_raw_handle(),
            FileRenameInfo,
            info.cast(),
            length as u32,
        ) == 0
        {
            return Err(system(
                "Không thể đặt tên tệp đích. Sift không ghi đè tệp có sẵn",
            ));
        }
    }
    Ok(())
}
pub fn retire(file: &File) -> Result<()> {
    let info = FILE_DISPOSITION_INFO { DeleteFile: true };
    if unsafe {
        SetFileInformationByHandle(
            file.as_raw_handle(),
            FileDispositionInfo,
            std::ptr::from_ref(&info).cast(),
            size_of::<FILE_DISPOSITION_INFO>() as u32,
        )
    } == 0
    {
        return Err(system(
            "Đã giữ cả hai bản vì Windows không cho phép dời tệp nguồn",
        ));
    }
    Ok(())
}
