"use client";

import { ChevronLeft, ChevronRight, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { API_URL, apiOrError } from "@/lib/api";
import { useLang } from "@/lib/i18n";

type Page = { page: number; content: string };

/** Scanned pages of one document: the page image beside the text the AI copied, which the student can correct. */
export function PageTextModal({ doc, onClose }: { doc: { id: string; name: string } | null; onClose: () => void }) {
  const { tr } = useLang();
  const [pages, setPages] = useState<Page[] | null>(null);
  const [at, setAt] = useState(0);
  // Unsaved text per page number, so moving between pages loses nothing.
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<number | null>(null);
  const [leaving, setLeaving] = useState(false);
  // Keep the last document while the dialog animates out.
  const [shown, setShown] = useState(doc);
  const id = doc?.id;

  useEffect(() => {
    if (!doc) return;
    setShown(doc);
    setPages(null);
    setAt(0);
    setDrafts({});
    setError(null);
    setSaved(null);
    setLeaving(false);
    let off = false;
    void apiOrError<{ pages: Page[] }>(`/documents/${doc.id}/text`).then(({ data, error }) => {
      if (off) return;
      setPages(data?.pages ?? []);
      if (!data) setError(error ?? tr("Không tải được chữ của tài liệu.", "Could not load the text."));
    });
    return () => {
      off = true;
    };
    // Reload only when another document is opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const current = pages?.[at];
  const value = current ? (drafts[current.page] ?? current.content) : "";
  const dirty = (p: Page) => drafts[p.page] !== undefined && drafts[p.page] !== p.content;
  const unsaved = pages?.filter(dirty).length ?? 0;

  async function save() {
    if (!shown || !current) return;
    const page = current.page;
    setSaving(true);
    setError(null);
    const { data, error } = await apiOrError<Page>(`/documents/${shown.id}/text/${page}`, { method: "PUT", body: { content: value } });
    setSaving(false);
    if (!data) return setError(error ?? tr("Chưa lưu được. Hãy thử lại.", "Could not save. Please try again."));
    setPages((list) => list?.map((p) => (p.page === page ? { page, content: data.content } : p)) ?? null);
    setSaved(page);
  }

  function close() {
    if (unsaved && !leaving) return setLeaving(true);
    onClose();
  }

  function go(to: number) {
    setAt(to);
    setSaved(null);
    setError(null);
  }

  return (
    <Modal
      open={doc !== null}
      onClose={close}
      size="xl"
      fill
      title={tr("Kiểm tra chữ đọc từ ảnh", "Check the text read from images")}
      description={shown?.name}
      footer={
        current && (
          <>
            <button type="button" className="btn-secondary" onClick={close}>
              {leaving && unsaved ? tr("Bỏ thay đổi và đóng", "Discard and close") : tr("Đóng", "Close")}
            </button>
            <button type="button" className="btn-primary" onClick={() => void save()} disabled={saving || !dirty(current)}>
              {saving ? tr("Đang lưu…", "Saving…") : tr(`Lưu trang ${current.page}`, `Save page ${current.page}`)}
            </button>
          </>
        )
      }
    >
      <p className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        {tr(
          "AI đọc chữ từ ảnh nên có thể sai, nhất là công thức, số, ký hiệu và chữ nhỏ. Hỏi đáp và câu hỏi luyện tập dùng phần chữ này: hãy đối chiếu với trang gốc và sửa chỗ sai.",
          "AI read this text from images, so it may be wrong, especially formulas, numbers, symbols and small print. Q&A and practice questions use this text: compare it with the page and fix mistakes.",
        )}
      </p>
      {pages === null && <p className="py-8 text-center text-sm text-ink-500">{tr("Đang tải…", "Loading…")}</p>}
      {pages?.length === 0 && !error && <p className="py-8 text-center text-sm text-ink-500">{tr("Tài liệu này không có trang nào đọc từ ảnh.", "No page of this document was read from an image.")}</p>}
      {current && shown && pages && (
        <>
          <div className="mt-3 flex items-center justify-between gap-2">
            <button type="button" className="btn-secondary" onClick={() => go(at - 1)} disabled={at === 0 || saving}>
              <ChevronLeft className="h-4 w-4" aria-hidden />
              {tr("Trang trước", "Previous")}
            </button>
            <label className="flex items-center gap-2 text-sm text-ink-700">
              {tr("Trang", "Page")}
              <select className="focus-ring rounded-lg border border-line bg-white px-2 py-1.5" value={at} onChange={(e) => go(Number(e.target.value))} disabled={saving}>
                {pages.map((p, i) => (
                  <option key={p.page} value={i}>
                    {p.page}
                    {dirty(p) ? " •" : ""}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className="btn-secondary" onClick={() => go(at + 1)} disabled={at === pages.length - 1 || saving}>
              {tr("Trang sau", "Next")}
              <ChevronRight className="h-4 w-4" aria-hidden />
            </button>
          </div>
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            <div className="max-h-[50vh] overflow-auto rounded-lg border border-line bg-slate-50">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img key={current.page} src={`${API_URL}/api/documents/${shown.id}/page/${current.page}?width=1100`} alt={tr(`Trang ${current.page} của ${shown.name}`, `Page ${current.page} of ${shown.name}`)} className="block h-auto w-full" />
            </div>
            <textarea
              aria-label={tr(`Chữ của trang ${current.page}`, `Text of page ${current.page}`)}
              className="focus-ring h-[50vh] min-h-[220px] w-full resize-none rounded-lg border border-line px-3 py-2 text-sm leading-6 text-ink-900"
              value={value}
              maxLength={8000}
              disabled={saving}
              onChange={(e) => {
                setDrafts((d) => ({ ...d, [current.page]: e.target.value }));
                setSaved(null);
                setLeaving(false);
              }}
            />
          </div>
          <p className="mt-2 min-h-[20px] text-sm" role="status">
            {error ? (
              <span className="font-medium text-rose-600">{error}</span>
            ) : leaving && unsaved ? (
              <span className="font-medium text-amber-700">{tr(`Còn ${unsaved} trang chưa lưu.`, `${unsaved} pages are not saved.`)}</span>
            ) : saved === current.page ? (
              <span className="font-medium text-emerald-700">{tr("Đã lưu và lập chỉ mục lại.", "Saved and re-indexed.")}</span>
            ) : null}
          </p>
        </>
      )}
      {pages?.length === 0 && error && <p className="py-4 text-center text-sm font-medium text-rose-600">{error}</p>}
    </Modal>
  );
}
