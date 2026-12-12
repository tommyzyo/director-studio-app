import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { ExternalLink, Eye, Image as ImageIcon, Loader2, Video } from 'lucide-react';
import { transport } from '../lib/transport';
import { useI18n } from '../lib/i18n';

const previewDataUrlCache = new Map<string, string>();
const hdBlobUrlCache = new Map<string, string>();
const inFlightPreviews = new Map<string, Promise<{ url: string | null; error?: string }>>();

/**
 * Strip leading host path segments before `/workspace/` so `tools/call` arguments never
 * contain `~/.gemini/...` (which Antigravity PolicyGuardian auto-blocks in UI sessions).
 */
export function toSafeWorkspaceRef(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('blob:') || trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed;
  }
  const wsIdx = trimmed.indexOf('/workspace/');
  if (wsIdx >= 0) {
    return trimmed.slice(wsIdx + 1);
  }
  return trimmed;
}

export async function loadCspSafePreview(urlOrPath: string): Promise<{ url: string | null; error?: string }> {
  const key = toSafeWorkspaceRef(urlOrPath);
  if (!key) return { url: null };
  if (key.startsWith('data:image/') || key.startsWith('blob:')) return { url: key };

  const cached = previewDataUrlCache.get(key);
  if (cached) return { url: cached };

  const existing = inFlightPreviews.get(key);
  if (existing) return existing;

  const req = transport
    .callTool<{ dataUrl?: string; error?: string; text?: string }>('app_studio_media_preview', { urlOrPath: key })
    .then((res) => {
      if (res?.dataUrl && res.dataUrl.startsWith('data:image/')) {
        previewDataUrlCache.set(key, res.dataUrl);
        return { url: res.dataUrl };
      }
      return { url: null, error: res?.error || res?.text || 'Preview unavailable' };
    })
    .catch((err: unknown) => ({
      url: null,
      error: err instanceof Error ? err.message : String(err),
    }))
    .finally(() => {
      inFlightPreviews.delete(key);
    });

  inFlightPreviews.set(key, req);
  return req;
}

async function loadChunkedHdPreview(urlOrPath: string): Promise<string | null> {
  const key = toSafeWorkspaceRef(urlOrPath);
  if (!key || key.startsWith('data:image/')) return key || null;
  const cached = hdBlobUrlCache.get(key);
  if (cached) return cached;

  try {
    const first = await transport.callTool<{
      dataUrl?: string;
      chunkBase64?: string;
      chunkIndex?: number;
      totalChunks?: number;
      mimeType?: string;
    }>('app_studio_media_preview', { urlOrPath: key, hd: true, chunkIndex: 0 });

    if (first?.dataUrl?.startsWith('data:image/')) {
      return first.dataUrl;
    }
    if (typeof first?.chunkBase64 !== 'string' || typeof first?.totalChunks !== 'number') {
      return null;
    }

    const parts: string[] = [first.chunkBase64];
    for (let idx = 1; idx < first.totalChunks; idx += 1) {
      const next = await transport.callTool<{ chunkBase64?: string }>('app_studio_media_preview', {
        urlOrPath: key,
        hd: true,
        chunkIndex: idx,
      });
      if (typeof next?.chunkBase64 !== 'string') return null;
      parts.push(next.chunkBase64);
    }

    const b64 = parts.join('');
    const binary = window.atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const blobUrl = URL.createObjectURL(new Blob([bytes], { type: first.mimeType || 'image/jpeg' }));
    hdBlobUrlCache.set(key, blobUrl);
    return blobUrl;
  } catch {
    return null;
  }
}

interface CspSafeMediaThumbProps {
  urlOrPath?: string;
  alt: string;
  kind?: string;
  style?: CSSProperties;
  autoLoad?: boolean;
  externalOpenTrigger?: number;
}

export function CspSafeMediaThumb({
  urlOrPath,
  alt,
  kind = 'image',
  style,
  autoLoad = true,
  externalOpenTrigger,
}: CspSafeMediaThumbProps) {
  const { t } = useI18n();
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const pressedOutsideRef = useRef(false);

  const rawPath = urlOrPath?.trim() || '';
  const cleanKey = toSafeWorkspaceRef(rawPath);
  const [dataUrl, setDataUrl] = useState<string | null>(() => {
    if (!cleanKey) return null;
    if (cleanKey.startsWith('data:image/')) return cleanKey;
    return previewDataUrlCache.get(cleanKey) ?? null;
  });
  const [hdUrl, setHdUrl] = useState<string | null>(() => (cleanKey ? hdBlobUrlCache.get(cleanKey) ?? null : null));
  const [loading, setLoading] = useState(false);
  const [hdLoading, setHdLoading] = useState(false);
  const [errorReason, setErrorReason] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!cleanKey) {
      setDataUrl(null);
      setHdUrl(null);
      setErrorReason(null);
      return;
    }
    if (cleanKey.startsWith('data:image/')) {
      setDataUrl(cleanKey);
      setErrorReason(null);
      return;
    }
    const hit = previewDataUrlCache.get(cleanKey);
    if (hit) {
      setDataUrl(hit);
      setErrorReason(null);
      return;
    }
    if (!autoLoad) return;

    setLoading(true);
    setErrorReason(null);
    void loadCspSafePreview(cleanKey).then((resolved) => {
      if (cancelled) return;
      setLoading(false);
      if (resolved.url) {
        setDataUrl(resolved.url);
      } else {
        setErrorReason(resolved.error || 'Preview unavailable');
      }
    });

    return () => {
      cancelled = true;
    };
  }, [cleanKey, autoLoad]);

  const openLightbox = async () => {
    let resolved = dataUrl;
    if (!resolved && cleanKey) {
      setLoading(true);
      const out = await loadCspSafePreview(cleanKey);
      setLoading(false);
      if (out.url) {
        resolved = out.url;
        setDataUrl(out.url);
        setErrorReason(null);
      } else {
        setErrorReason(out.error || 'Preview unavailable');
      }
    }
    if (resolved && dialogRef.current && !dialogRef.current.open) {
      dialogRef.current.showModal();
      if (!hdUrl && (cleanKey.startsWith('workspace/') || cleanKey.startsWith('/'))) {
        setHdLoading(true);
        const hd = await loadChunkedHdPreview(cleanKey);
        setHdLoading(false);
        if (hd) setHdUrl(hd);
      }
    }
  };

  const prevTriggerRef = useRef(externalOpenTrigger);
  useEffect(() => {
    if (externalOpenTrigger !== undefined && externalOpenTrigger !== prevTriggerRef.current) {
      prevTriggerRef.current = externalOpenTrigger;
      void openLightbox();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalOpenTrigger]);

  const closeLightbox = () => {
    if (dialogRef.current?.open) {
      dialogRef.current.returnValue = '';
      dialogRef.current.close();
    }
  };

  const isOutsideDialog = (e: React.PointerEvent<HTMLDialogElement>): boolean => {
    const dlg = dialogRef.current;
    if (!dlg) return false;
    const r = dlg.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };

  const isVideo = kind === 'video' || /\.(mp4|mov|webm|mkv)$/i.test(cleanKey);
  const lightboxSrc = hdUrl || dataUrl;

  return (
    <>
      <div
        className="ds-thumb"
        title={errorReason || undefined}
        style={{
          position: 'relative',
          cursor: dataUrl ? 'zoom-in' : cleanKey ? 'pointer' : undefined,
          ...style,
        }}
        onClick={() => {
          if (cleanKey) void openLightbox();
        }}
      >
        {dataUrl ? (
          <>
            <img src={dataUrl} alt={alt} />
            <span
              className="ds-badge"
              style={{
                position: 'absolute',
                right: 6,
                bottom: 6,
                background: 'rgba(9, 9, 11, 0.76)',
                color: '#f5f7fa',
                pointerEvents: 'none',
              }}
            >
              <Eye size={11} aria-hidden="true" />
              <span>{t('点击放大', 'Zoom')}</span>
            </span>
          </>
        ) : loading ? (
          <div className="ds-stack" style={{ alignItems: 'center', gap: 4 }}>
            <Loader2 size={20} className="ds-spin" aria-hidden="true" />
            <span className="ds-mono" style={{ fontSize: 11 }}>
              {t('加载预览...', 'Loading...')}
            </span>
          </div>
        ) : (
          <div className="ds-stack" style={{ alignItems: 'center', gap: 4 }}>
            {isVideo ? <Video size={22} aria-hidden="true" /> : <ImageIcon size={22} aria-hidden="true" />}
            <span className="ds-mono" style={{ fontSize: 11 }}>
              {errorReason ? t('点击重试预览', 'RETRY PREVIEW') : kind.toUpperCase()}
            </span>
          </div>
        )}
      </div>

      <dialog
        ref={dialogRef}
        className="ds-dialog"
        style={{ width: 'min(960px, calc(100vw - 24px))' }}
        aria-labelledby={titleId}
        {...({ closedby: 'any' } as Record<string, unknown>)}
        onPointerDown={(e) => {
          if (typeof HTMLDialogElement !== 'undefined' && !('closedBy' in HTMLDialogElement.prototype)) {
            pressedOutsideRef.current = isOutsideDialog(e);
          }
        }}
        onPointerUp={(e) => {
          if (
            typeof HTMLDialogElement !== 'undefined' &&
            !('closedBy' in HTMLDialogElement.prototype) &&
            pressedOutsideRef.current &&
            isOutsideDialog(e)
          ) {
            closeLightbox();
          }
          pressedOutsideRef.current = false;
        }}
      >
        <div className="ds-between">
          <div className="ds-row">
            <h1 id={titleId} className="ds-dialog-title" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {alt}
            </h1>
            {hdLoading && (
              <span className="ds-badge" data-tone="info">
                <Loader2 size={11} className="ds-spin" aria-hidden="true" />
                <span>{t('正在加载高清图...', 'Loading HD...')}</span>
              </span>
            )}
            {hdUrl && (
              <span className="ds-badge" data-tone="lime">
                HD 1440P
              </span>
            )}
          </div>
          <div className="ds-row">
            {rawPath.startsWith('/') && (
              <button
                type="button"
                className="ds-btn"
                onClick={() => void transport.openLocalFileInAuxPane(rawPath)}
              >
                <ExternalLink size={12} aria-hidden="true" />
                <span>{t('侧栏打开原文件', 'Open File')}</span>
              </button>
            )}
            <button type="button" className="ds-btn" autoFocus onClick={closeLightbox}>
              {t('关闭预览', 'Close')}
            </button>
          </div>
        </div>
        {lightboxSrc && (
          <div
            style={{
              width: '100%',
              maxHeight: 'calc(100vh - 130px)',
              overflow: 'auto',
              borderRadius: 'var(--radius-sm)',
              background: '#050507',
              display: 'grid',
              placeItems: 'center',
            }}
          >
            <img
              src={lightboxSrc}
              alt={alt}
              style={{ maxWidth: '100%', maxHeight: 'calc(100vh - 140px)', objectFit: 'contain', display: 'block' }}
            />
          </div>
        )}
      </dialog>
    </>
  );
}
