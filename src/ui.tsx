import { t } from "./lang";
import { useEffect, useRef, type ReactNode } from "react";
import {
  X,
  FileQuestion,
  ShieldCheck,
  LockKeyhole,
  CheckCircle2,
  AlertCircle,
  Folder,
  FileText,
  File,
  FileAudio,
  FileVideo,
  FileImage,
  FileArchive,
  FileCode2,
  Settings2,
  Database,
  FileClock,
} from "lucide-react";
import { tags } from "./api";
export function Modal({
  title,
  close,
  children,
  side = false,
  busy = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  side?: boolean;
  busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      className={side ? "drawer" : ""}
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="inner">
        <div className="row spread">
          <h2>{title}</h2>
          <button
            aria-label={t("Đóng")}
            className="icon"
            onClick={close}
            disabled={busy}
          >
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
export function Tag({ tag }: { tag: string }) {
  const Icon =
    {
      unknown: FileQuestion,
      clean: CheckCircle2,
      keep: ShieldCheck,
      blocked: LockKeyhole,
      review: AlertCircle,
    }[tag] || FileQuestion;
  return (
    <span className={"tag " + tag}>
      <Icon size={16} />
      {tags[tag]}
    </span>
  );
}
export function Kind({ kind }: { kind: string }) {
  const I =
    {
      folder: Folder,
      document: FileText,
      video: FileVideo,
      image: FileImage,
      audio: FileAudio,
      archive: FileArchive,
      code: FileCode2,
      system: Settings2,
      data: Database,
      temp: FileClock,
    }[kind] || File;
  return <I className={"kind " + kind} size={22} />;
}
export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}
