"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { API_URL } from "@/lib/api";
import { Modal } from "./Modal";
import { useLang } from "@/lib/i18n";

/** A place in a document: what a citation or a quiz explanation points at. */
export type SourceRef = { documentId?: number | null; doc: string; page: number | null; pageLabel?: string; quote: string };

/** Shows the cited passage and, for a PDF, the page it is on, so the student can check the claim against the original. */
export function SourceModal({ source, onClose }: { source: SourceRef | null; onClose: () => void }) {
  const { tr } = useLang();
  const [host, setHost] = useState<HTMLElement | null>(null);
  // Keep the last source while the dialog animates out.
  const [shown, setShown] = useState(source);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!source) return;
    setHost((document.fullscreenElement as HTMLElement | null) ?? document.body); // only the full-screen element's subtree is visible
    setShown(source);
    setFailed(false);
  }, [source]);
  if (!host || !shown) return null;
  const hasPage = !!shown.documentId && !!shown.page;
  return createPortal(
    <Modal open={source !== null} onClose={onClose} size="lg" title={tr("Nguồn trong tài liệu", "Source in the material")} description={[shown.doc, shown.page ? tr(`trang ${shown.page}`, `page ${shown.page}`) : shown.pageLabel].filter(Boolean).join(" · ")}>
      <blockquote className="max-h-40 overflow-y-auto rounded-lg border-l-4 border-indigo-600 bg-indigo-50 px-4 py-3 text-sm text-ink-900">{shown.quote}</blockquote>
      {hasPage && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={`${shown.documentId}-${shown.page}`}
          src={`${API_URL}/api/documents/${shown.documentId}/page/${shown.page}?width=1100`}
          alt={tr(`Trang ${shown.page} của ${shown.doc}`, `Page ${shown.page} of ${shown.doc}`)}
          className="mt-4 block h-auto min-h-[120px] w-full rounded-lg border border-line"
          onError={() => setFailed(true)}
        />
      ) : (
        <p className="mt-3 text-sm text-ink-500">{failed ? tr("Không tải được ảnh trang này.", "Could not load this page image.") : tr("Tài liệu này không có ảnh trang, chỉ có đoạn trích ở trên.", "This document has no page image, only the quote above.")}</p>
      )}
    </Modal>,
    host,
  );
}
