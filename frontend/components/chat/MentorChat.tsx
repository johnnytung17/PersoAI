"use client";

import { ChevronUp, ImagePlus, Loader2, Lock, Send, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useToast } from "@/components/ui/Toast";
import { API_URL, api, apiOrError } from "@/lib/api";
import { currentLang, localeOf, translate, useLang } from "@/lib/i18n";

type Msg = {
  id: string;
  mine: boolean;
  body: string;
  image: boolean;
  createdAt: string;
  read: boolean;
  task: { id: string; title: string | null } | null;
  pending?: boolean;
  /** Local copy of the picture while the message is still being sent. */
  preview?: string;
};
type Page = { thread: { canSend: boolean; status: string; other: { name: string } }; hasMore: boolean; messages: Msg[] };

const MAX = 1000;
const POLL_MS = 8000;

const IMAGE_MAX_BYTES = 2 * 1024 * 1024; // same limit as the server
const IMAGE_SIDE = 1600;

/**
 * Shrinks a picked picture to at most 1600 px and re-encodes it as JPEG, so a phone photo fits the 2 MB limit.
 * Re-encoding also drops the EXIF block (GPS position, camera) and turns SVG/GIF into a plain still picture.
 */
async function prepareImage(file: File): Promise<string> {
  const tr = translate;
  if (!file.type.startsWith("image/")) throw new Error(tr("Chỉ gửi được file ảnh.", "Only image files can be sent."));
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, no) => {
      const el = new Image();
      el.onload = () => ok(el);
      el.onerror = () => no(new Error(tr("Không đọc được ảnh này. Hãy thử ảnh JPG, PNG hoặc WebP.", "Could not read this image. Try a JPG, PNG or WebP.")));
      el.src = url;
    });
    for (const [side, quality] of [[IMAGE_SIDE, 0.88], [IMAGE_SIDE, 0.7], [1200, 0.7], [800, 0.6]] as const) {
      const scale = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error(tr("Trình duyệt không xử lý được ảnh.", "The browser cannot process images."));
      ctx.fillStyle = "#fff"; // JPEG has no transparency
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL("image/jpeg", quality);
      if (Math.floor(((data.length - data.indexOf(",") - 1) * 3) / 4) <= IMAGE_MAX_BYTES) return data;
    }
    throw new Error(tr("Ảnh quá lớn, hãy chọn ảnh nhỏ hơn.", "The image is too large; choose a smaller one."));
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Message ids are bigint strings: compare by length, then lexically (no BigInt needed). */
function idBefore(a: string, b: string) {
  return a.length !== b.length ? a.length < b.length : a < b;
}

const imageUrl = (linkId: string, messageId: string) => `${API_URL}/api/chat/${encodeURIComponent(linkId)}/messages/${messageId}/image`;

function stamp(iso: string) {
  const d = new Date(iso);
  const time = d.toLocaleTimeString(localeOf(currentLang()), { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString(localeOf(currentLang()), { day: "2-digit", month: "2-digit" })} ${time}`;
}

/**
 * Chat between a mentor and a student (one thread per mentor link). Both sides use this component.
 * Messages are plain text: React escapes them, nothing is rendered as HTML.
 * It polls every 8 s while the tab is visible; there is no real-time socket.
 */
export function MentorChat({ linkId, otherName, onGone }: { linkId: string; otherName: string; /** The conversation can no longer be read (the student stopped sharing). */ onGone?: () => void }) {
  const { tr } = useLang();
  const toast = useToast();
  const [messages, setMessages] = useState<Msg[] | null>(null);
  const [canSend, setCanSend] = useState(true);
  const [revoked, setRevoked] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [picked, setPicked] = useState<string | null>(null); // data URL of the picture waiting to be sent
  const [preparing, setPreparing] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true); // keep the view at the bottom while the user has not scrolled up
  const lastIdRef = useRef("");
  const loadedRef = useRef(false);
  const onGoneRef = useRef(onGone);
  onGoneRef.current = onGone;

  /** Merges the newest page into what is on screen (by id), keeps older pages already loaded and any message still being sent. */
  const refresh = useCallback(async () => {
    const r = await apiOrError<Page>(`/chat/${encodeURIComponent(linkId)}/messages?limit=30`);
    if (r.error || !r.data) {
      setError(r.status === 404 ? tr("Cuộc trò chuyện này không còn nữa.", "This conversation no longer exists.") : r.error);
      if (r.status === 404) {
        setMessages([]); // what was read before must not stay on screen
        setCanSend(false);
        setHasMore(false);
        onGoneRef.current?.();
      }
      return;
    }
    const page = r.data;
    setError(null);
    setCanSend(page.thread.canSend);
    setRevoked(page.thread.status === "revoked");
    if (!loadedRef.current) {
      loadedRef.current = true;
      setHasMore(page.hasMore);
    }
    setMessages((prev) => {
      if (prev === null) return page.messages;
      const firstNew = page.messages[0]?.id;
      const older = firstNew === undefined ? [] : prev.filter((m) => !m.pending && idBefore(m.id, firstNew));
      return [...older, ...page.messages, ...prev.filter((m) => m.pending)];
    });
    if (page.messages.some((m) => !m.mine && !m.read) && document.visibilityState === "visible") {
      void api(`/chat/${encodeURIComponent(linkId)}/read`, { method: "POST", body: {} });
    }
  }, [linkId]);

  useEffect(() => {
    loadedRef.current = false;
    setMessages(null);
    void refresh();
    const t = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, POLL_MS);
    const onVisible = () => document.visibilityState === "visible" && void refresh();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  // Scroll to the newest message when one arrives, unless the user is reading older ones.
  useEffect(() => {
    const el = listRef.current;
    const last = messages?.at(-1)?.id ?? "";
    if (el && last !== lastIdRef.current && stickRef.current) el.scrollTop = el.scrollHeight;
    lastIdRef.current = last;
  }, [messages]);

  async function older() {
    if (!messages?.length || loadingOlder) return;
    const oldest = messages.find((m) => !m.pending);
    if (!oldest) return;
    setLoadingOlder(true);
    stickRef.current = false;
    const r = await apiOrError<Page>(`/chat/${encodeURIComponent(linkId)}/messages?limit=30&before=${oldest.id}`);
    setLoadingOlder(false);
    if (r.error || !r.data) return toast.fail(r.error ?? tr("Không tải được tin cũ.", "Could not load older messages."));
    setHasMore(r.data.hasMore);
    setMessages((prev) => [...r.data!.messages, ...(prev ?? [])]);
  }

  async function pick(file: File | undefined) {
    if (!file || preparing) return;
    setPreparing(true);
    try {
      setPicked(await prepareImage(file));
    } catch (e) {
      toast.fail((e as Error).message);
    } finally {
      setPreparing(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function send() {
    const body = text.trim();
    const image = picked;
    if ((!body && !image) || sending || preparing || !canSend) return;
    const temp: Msg = { id: `tmp-${Date.now()}`, mine: true, body, image: !!image, preview: image ?? undefined, createdAt: new Date().toISOString(), read: false, task: null, pending: true };
    stickRef.current = true;
    setSending(true);
    setText("");
    setPicked(null);
    setMessages((prev) => [...(prev ?? []), temp]);
    const r = await apiOrError<Msg>(`/chat/${encodeURIComponent(linkId)}/messages`, { method: "POST", body: { body, ...(image ? { image } : {}) } });
    setSending(false);
    if (r.error || !r.data) {
      // Put the text and the picture back so nothing the user prepared is lost.
      setMessages((prev) => (prev ?? []).filter((m) => m.id !== temp.id));
      setText(body);
      setPicked(image);
      toast.fail(r.error ?? tr("Không gửi được tin nhắn.", "Could not send the message."));
      if (r.status === 400) void refresh();
      return;
    }
    const saved = r.data;
    setMessages((prev) => (prev ?? []).map((m) => (m.id === temp.id ? saved : m)));
  }

  return (
    <div className="flex flex-col rounded-lg border border-line bg-white" aria-label={tr(`Trò chuyện với ${otherName}`, `Chat with ${otherName}`)}>
      <div ref={listRef} onScroll={(e) => { const el = e.currentTarget; stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }} className="max-h-[55vh] min-h-[160px] space-y-2 overflow-y-auto p-3" role="log" aria-live="polite">
        {hasMore && (
          <button type="button" onClick={older} disabled={loadingOlder} className="focus-ring mx-auto flex items-center gap-1 rounded text-xs font-semibold text-indigo-600 hover:underline">
            {loadingOlder ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <ChevronUp className="h-3.5 w-3.5" aria-hidden />}
            {tr("Xem tin cũ hơn", "See older messages")}
          </button>
        )}
        {error && <p className="text-center text-sm text-rose-700">{error}</p>}
        {messages === null && !error && <p className="text-center text-sm text-ink-500">{tr("Đang tải…", "Loading…")}</p>}
        {messages?.length === 0 && !error && <p className="py-6 text-center text-sm text-ink-500">{tr("Chưa có tin nhắn nào. Hãy gửi lời chào đầu tiên.", "No messages yet. Say hello.")}</p>}
        {messages?.map((m) => (
          <div key={m.id} className={`flex ${m.mine ? "justify-end" : "justify-start"}`}>
            <div className={`max-w-[85%] rounded-lg px-3 py-2 text-sm ${m.mine ? "bg-indigo-600 text-white" : "bg-slate-100 text-ink-900"} ${m.pending ? "opacity-60" : ""}`}>
              {m.task && <p className={`mb-1 text-[11px] font-semibold ${m.mine ? "text-indigo-100" : "text-indigo-700"}`}>{tr("Về nhiệm vụ:", "About task:")} {m.task.title ?? `#${m.task.id}`}</p>}
              {m.image && (
                <a
                  href={m.preview ?? imageUrl(linkId, m.id)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`focus-ring mb-1 block overflow-hidden rounded ${m.pending ? "pointer-events-none" : ""}`}
                  aria-label={tr("Mở ảnh đính kèm ở tab mới", "Open the attachment in a new tab")}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- served by the API with the session cookie, so next/image cannot fetch it */}
                  <img src={m.preview ?? imageUrl(linkId, m.id)} alt={tr("Ảnh đính kèm", "Attached image")} loading="lazy" className="max-h-60 max-w-full rounded object-contain" />
                </a>
              )}
              {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
              <p className={`mt-1 text-[11px] ${m.mine ? "text-indigo-100" : "text-ink-500"}`}>
                {m.pending ? tr("Đang gửi…", "Sending…") : stamp(m.createdAt)}
                {m.mine && !m.pending && (m.read ? tr(" · đã xem", " · seen") : "")}
              </p>
            </div>
          </div>
        ))}
      </div>
      {canSend ? (
        <form
          className="border-t border-line p-3"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <label htmlFor={`chat-${linkId}`} className="sr-only">
            {tr("Tin nhắn gửi", "Message to")} {otherName}
          </label>
          {(picked || preparing) && (
            <div className="mb-2 flex items-center gap-2 rounded-lg bg-slate-50 p-2">
              {picked ? (
                // eslint-disable-next-line @next/next/no-img-element -- local data URL, not a remote file
                <img src={picked} alt={tr("Ảnh sẽ gửi", "Image to send")} className="h-16 w-16 rounded object-cover" />
              ) : (
                <span className="grid h-16 w-16 place-items-center rounded bg-slate-100">
                  <Loader2 className="h-5 w-5 animate-spin text-ink-500" aria-hidden />
                </span>
              )}
              <span className="min-w-0 flex-1 text-xs text-ink-500">{picked ? tr("Ảnh sẽ được gửi cùng tin nhắn. Ảnh được thu nhỏ và bỏ thông tin vị trí trước khi gửi.", "The image is sent with your message. It is shrunk and location data is removed first.") : tr("Đang xử lý ảnh…", "Processing the image…")}</span>
              {picked && (
                <button type="button" onClick={() => setPicked(null)} className="focus-ring grid h-8 w-8 place-items-center rounded-full text-ink-500 hover:bg-slate-100" aria-label={tr("Bỏ ảnh đã chọn", "Remove the image")}>
                  <X className="h-4 w-4" aria-hidden />
                </button>
              )}
            </div>
          )}
          <div className="flex items-end gap-2">
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={(e) => void pick(e.target.files?.[0])} />
            <button type="button" className="btn-secondary px-3 sm:px-4" onClick={() => fileRef.current?.click()} disabled={sending || preparing} aria-label={tr("Đính kèm ảnh", "Attach an image")}>
              <ImagePlus className="h-4 w-4" aria-hidden />
            </button>
            <textarea
              id={`chat-${linkId}`}
              rows={2}
              maxLength={MAX}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onPaste={(e) => {
                const f = [...e.clipboardData.files].find((x) => x.type.startsWith("image/"));
                if (f) {
                  e.preventDefault();
                  void pick(f);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void send();
                }
              }}
              placeholder={tr("Nhập tin nhắn…", "Type a message…")}
              className="focus-ring min-w-0 flex-1 resize-none rounded-lg border border-line-strong p-2 text-sm"
            />
            <button type="submit" className="btn-primary px-3 sm:px-4" disabled={sending || preparing || (!text.trim() && !picked)}>
              {sending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Send className="h-4 w-4" aria-hidden />}
              <span className="sr-only sm:not-sr-only">{tr("Gửi", "Send")}</span>
            </button>
          </div>
          <p className="mt-1 flex justify-between text-[11px] text-ink-400">
            <span>{tr(`Enter để gửi, Shift+Enter xuống dòng. Bạn và ${otherName} cùng thấy cuộc trò chuyện này.`, `Enter to send, Shift+Enter for a new line. You and ${otherName} both see this chat.`)}</span>
            <span>
              {text.length}/{MAX}
            </span>
          </p>
        </form>
      ) : (
        <p className="flex items-center gap-1.5 border-t border-line bg-slate-50 px-3 py-2.5 text-xs text-ink-500">
          <Lock className="h-3.5 w-3.5" aria-hidden />
          {revoked ? tr("Bạn đã ngừng chia sẻ với mentor này nên chỉ xem lại được lịch sử, không gửi thêm.", "You stopped sharing with this mentor, so you can only read the history.") : tr("Không gửi thêm tin nhắn được.", "No more messages can be sent.")}
        </p>
      )}
    </div>
  );
}
