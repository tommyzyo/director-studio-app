import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { Eye, Image as ImageIcon, Loader2, Video } from 'lucide-react';
import { transport } from '../lib/transport';
import { useI18n } from '../lib/i18n';

const previewDataUrlCache = new Map<string, string>();
const inFlightPreviews = new Map<string, Promise<string | null>>();

export async function loadCspSafePreview(urlOrPath: string): Promise<string | null> {
  const key = urlOrPath.trim();
  if (!key) return null;
  if (key.startsWith('data:image/')) return key;

  const cached = previewDataUrlCache.get(key);
  if (cached) return cached;

  const existing = inFlightPreviews.get(key);
  if (existing) return existing;

  const req = transport
    .callTool<{ dataUrl?: string; error?: string }>('app_studio_media_preview', { urlOrPath: key })
    .then((res) => {
      if (res?.dataUrl && res.dataUrl.startsWith('data:image/')) {
        previewDataUrlCache.set(key, res.dataUrl);
        return res.dataUrl;
      }
      return null;
    })
    .catch(() => null)
    .finally(() => {
      inFlightPreviews.delete(key);
    });

  inFlightPreviews.set(key, req);
  return req;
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

  const cleanKey = urlOrPath?.trim() || '';
  const [dataUrl, setDataUrl] = useState<string | null>(() => {
    if (!cleanKey) return null;
    if (cleanKey.startsWith('data:image/')) return cleanKey;
    return previewDataUrlCache.get(cleanKey) ?? null;
  });
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (!cleanKey) {
      setDataUrl(null);
      setFailed(false);
      return;
    }
    if (cleanKey.startsWith('data:image/')) {
      setDataUrl(cleanKey);
      setFailed(false);
      return;
    }
    const hit = previewDataUrlCache.get(cleanKey);
    if (hit) {
      setDataUrl(hit);
      setFailed(false);
      return;
    }
    if (!autoLoad) return;

    setLoading(true);
    setFailed(false);
    void loadCspSafePreview(cleanKey).then((resolved) => {
      if (cancelled) return;
      setLoading(false);
      if (resolved) {
        setDataUrl(resolved);
      } else {
        setFailed(true);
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
      resolved = await loadCspSafePreview(cleanKey);
      setLoading(false);
      if (resolved) {
        setDataUrl(resolved);
        setFailed(false);
      } else {
        setFailed(true);
      }
    }
    if (resolved && dialogRef.current && !dialogRef.current.open) {
      dialogRef.current.showModal();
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

  return (
    <>
      <div
        className="ds-thumb"
        style={{
          position: 'relative',
          cursor: dataUrl ? 'zoom-in' : undefined,
          ...style,
        }}
        onClick={() => {
          if (dataUrl) void openLightbox();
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
              {failed ? t('无可用缩略图', 'NO PREVIEW') : kind.toUpperCase()}
            </span>
          </div>
        )}
      </div>

      <dialog
        ref={dialogRef}
        className="ds-dialog"
        style={{ width: 'min(920px, calc(100vw - 24px))' }}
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
          <h1 id={titleId} className="ds-dialog-title" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {alt}
          </h1>
          <button type="button" className="ds-btn" autoFocus onClick={closeLightbox}>
            {t('关闭预览', 'Close')}
          </button>
        </div>
        {dataUrl && (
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
              src={dataUrl}
              alt={alt}
              style={{ maxWidth: '100%', maxHeight: 'calc(100vh - 140px)', objectFit: 'contain', display: 'block' }}
            />
          </div>
        )}
      </dialog>
    </>
  );
}
