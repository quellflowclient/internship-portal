"use client";

/**
 * Save PDF (docs/23 §15). Chrome/Edge: the File System Access API writes the PDF straight into
 * <records folder>\<type folder>\ (e.g. Hiring\Offer Letters\; the admin picks the records folder once; the handle is kept in
 * IndexedDB) and ticks "PDF saved". Other browsers, or when the admin cancels the picker: a normal download.
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import { Download, FolderOpen } from "lucide-react";
import { Button } from "@/components/ui";
import { useToast } from "@/components/toast";
import { markPdfSavedById } from "@/server/actions/documents";

type Perm = "granted" | "denied" | "prompt";
type DirHandle = FileSystemDirectoryHandle & {
  queryPermission?: (d: { mode: "readwrite" }) => Promise<Perm>;
  requestPermission?: (d: { mode: "readwrite" }) => Promise<Perm>;
};
type PickerWindow = Window & {
  showDirectoryPicker?: (o?: { id?: string; mode?: "read" | "readwrite"; startIn?: string }) => Promise<DirHandle>;
};

/* ---------- the picked folder, kept in IndexedDB (a handle cannot go in localStorage) ---------- */
const DB = "quellflow-files";
const STORE = "handles";
const KEY = "documents-root";

function idb<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const req = run(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => {
        resolve(req.result as T);
        db.close();
      };
      req.onerror = () => {
        reject(req.error);
        db.close();
      };
    };
  });
}
const loadRoot = () => idb<DirHandle | undefined>("readonly", (s) => s.get(KEY)).catch(() => undefined);
const storeRoot = (h: DirHandle) => idb("readwrite", (s) => s.put(h, KEY));
const forgetRoot = () => idb("readwrite", (s) => s.delete(KEY)).catch(() => undefined);

const picker = () => (typeof window === "undefined" ? undefined : (window as PickerWindow).showDirectoryPicker);

/** At most one browser prompt (Chrome offers "Allow on every visit": choose it and later saves need no prompt). */
async function canWrite(h: DirHandle): Promise<boolean> {
  if (!h.queryPermission || !h.requestPermission) return true;
  const now = await h.queryPermission({ mode: "readwrite" });
  if (now === "granted") return true;
  if (now === "denied") return false;
  return (await h.requestPermission({ mode: "readwrite" })) === "granted";
}

/** "<number>_<Name>.pdf" from Content-Disposition, else the name the page already knows. */
function nameFrom(res: Response, fallback: string): string {
  const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(res.headers.get("Content-Disposition") ?? "");
  const n = m ? decodeURIComponent(m[1]).trim() : "";
  return n && !/[\\/:*?"<>|]/.test(n) ? n : fallback;
}

/** A plain sentence for what went wrong. */
function problem(e: unknown): string {
  const name = e instanceof Error || e instanceof DOMException ? e.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "The browser did not allow access to the folder. Try again and click Allow.";
  if (name === "NotFoundError") return "The folder was moved or deleted. Pick the documents folder again.";
  if (name === "NoModificationAllowedError" || name === "InvalidModificationError")
    return "The file could not be written. Close it if it is open in another app, then try again.";
  if (name === "QuotaExceededError") return "The disk is full. Free some space and try again.";
  if (name === "TypeError") return "Could not reach the portal. Check the internet and try again.";
  return e instanceof Error && e.message ? e.message : "Could not save the PDF. Try again.";
}

class Failed extends Error {}

export function SavePdfButton({
  id,
  fileName,
  segments,
  rootHint,
}: {
  id: string;
  /** Used when the response has no Content-Disposition name. */
  fileName: string;
  /** Sub-folders under the documents folder, e.g. ["2026-27", "QF-2627-0016_Riya-Shah"]. */
  segments: string[];
  /** The documents folder from Settings, shown when the admin picks it. */
  rootHint?: string;
}) {
  const toast = useToast();
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [supported, setSupported] = React.useState(false);
  const [rootName, setRootName] = React.useState<string | null>(null);
  const href = `/api/documents/${id}/pdf?download=1`;

  React.useEffect(() => {
    if (!picker()) return;
    setSupported(true);
    loadRoot().then((h) => setRootName(h?.name ?? null));
  }, []);

  const download = (message: string) => {
    const a = document.createElement("a");
    a.href = href;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    toast(message);
  };

  /** Opens the folder picker. Returns null when the admin cancels. */
  const pick = async (): Promise<DirHandle | null> => {
    const show = picker();
    if (!show) return null;
    try {
      const h = await show({ id: "qf-documents", mode: "readwrite", startIn: "documents" });
      await storeRoot(h).catch(() => undefined);
      setRootName(h.name);
      return h;
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return null;
      throw e;
    }
  };

  const save = async () => {
    if (!picker()) return download("Downloading the PDF. Move it into its folder (e.g. Hiring\\Offer Letters), then tick the box.");
    setBusy(true);
    try {
      // Folder and permission first: the browser only allows them right after the click.
      // Picked once and kept; afterwards at most one "Allow" prompt, never a second picker.
      const root = (await loadRoot()) ?? (await pick());
      if (!root) return download("No folder picked, so the PDF is downloading instead.");
      if (!(await canWrite(root))) {
        return download(
          "The browser did not allow the folder, so the PDF is downloading instead. Next time click Allow (Chrome: “Allow on every visit”).",
        );
      }

      const res = await fetch(href, { credentials: "same-origin", cache: "no-cache" }); // revalidates by ETag: an unchanged PDF is not printed again
      if (!res.ok) throw new Failed((await res.text().catch(() => "")).slice(0, 200) || "The PDF could not be made. Try again.");
      const name = nameFrom(res, fileName);
      const blob = await res.blob();

      // If the admin picked the year or student folder itself, do not nest it again.
      const at = segments.lastIndexOf(root.name);
      const subs = at >= 0 ? segments.slice(at + 1) : segments;
      let dir: FileSystemDirectoryHandle = root;
      for (const s of subs) dir = await dir.getDirectoryHandle(s, { create: true });
      const file = await dir.getFileHandle(name, { create: true });
      const out = await file.createWritable();
      await out.write(blob);
      await out.close();

      const where = [root.name, ...subs, name].join("\\");
      const r = await markPdfSavedById(id);
      if (r && !r.ok) toast(`Saved to ${where}, but “PDF saved” was not ticked: ${r.message}`, { tone: "error" });
      else toast(`Saved to ${where}`);
      router.refresh();
    } catch (e) {
      if (e instanceof DOMException && e.name === "NotFoundError") {
        await forgetRoot();
        setRootName(null);
      }
      toast(problem(e), { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const change = async () => {
    try {
      const h = await pick();
      if (h) toast(`Documents folder: ${h.name}`);
    } catch (e) {
      toast(problem(e), { tone: "error" });
    }
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Button type="button" variant="primary" onClick={save} disabled={busy} className="w-full md:w-fit">
          <Download aria-hidden />
          {busy ? "Saving…" : supported ? "Save PDF" : "Download PDF"}
        </Button>
        {supported ? (
          <button
            type="button"
            onClick={change}
            disabled={busy}
            className="inline-flex min-h-11 items-center gap-1.5 text-xs font-semibold text-accent-ink hover:underline disabled:opacity-50 md:min-h-8 [&_svg]:size-3.5"
          >
            <FolderOpen aria-hidden />
            {rootName ? "Change folder" : "Pick folder"}
          </button>
        ) : null}
      </div>
      <p className="text-xs text-fg-3">
        {supported
          ? rootName
            ? `Saves into ${[rootName, ...segments].join("\\")}\\`
            : `First time: pick the records folder${rootHint ? ` (${rootHint})` : ""} and click Allow (Chrome: “Allow on every visit”). After that one click saves into ${segments.join("\\")}\\.`
          : "This browser downloads the file. Chrome or Edge can save it straight into the folder."}
      </p>
    </div>
  );
}
