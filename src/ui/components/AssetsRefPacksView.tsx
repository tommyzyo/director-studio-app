import { useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  ExternalLink,
  Eye,
  FolderPlus,
  HardDrive,
  Image as ImageIcon,
  Play,
  Search,
  Sparkles,
  Trash2,
  Users,
  Volume2,
  Wand2,
} from 'lucide-react';
import type { AssetsData, HostCapabilities, MediaPreviewResult } from '../types';
import { useI18n } from '../lib/i18n';

interface AssetsRefPacksViewProps {
  data: AssetsData | null;
  capabilities: HostCapabilities;
  onAction: (action: string, payload?: Record<string, unknown>) => Promise<void>;
  onOpenResource: (target: { id?: string; url?: string; localPath?: string; label?: string }) => Promise<void>;
  onPreviewMedia: (urlOrPath: string) => Promise<MediaPreviewResult>;
  onAttachSelectedToAgent: (summaryText: string) => Promise<void>;
}

type AssetSubTab = 'library' | 'refpacks' | 'loras' | 'storage';

function formatBytes(bytes?: number): string {
  if (!bytes) return '--';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function AssetsRefPacksView({
  data,
  capabilities,
  onAction,
  onOpenResource,
  onPreviewMedia,
  onAttachSelectedToAgent,
}: AssetsRefPacksViewProps) {
  const { t } = useI18n();
  const [subTab, setSubTab] = useState<AssetSubTab>('library');
  const [query, setQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<string>('all');
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [zoomItem, setZoomItem] = useState<{ title: string; src: string } | null>(null);
  const zoomDialogRef = useRef<HTMLDialogElement | null>(null);
  const pressedOutsideRef = useRef(false);
  const [newAssetName, setNewAssetName] = useState('');
  const [newAssetKind, setNewAssetKind] = useState<'image' | 'video' | 'audio' | 'ref'>('image');

  const assets = data?.assets ?? [];
  const refpacks = data?.refpacks ?? [];
  const loras = data?.loras ?? [];
  const storage = data?.storage;

  const filteredAssets = useMemo(() => {
    const q = query.trim().toLowerCase();
    return assets.filter((item) => {
      if (kindFilter !== 'all' && item.kind !== kindFilter) return false;
      if (q) {
        const hay = `${item.name} ${item.path ?? ''} ${(item.tags ?? []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [assets, query, kindFilter]);

  const selectedAssets = useMemo(
    () => assets.filter((a) => selectedIds[a.id]),
    [assets, selectedIds],
  );

  const handleToggleSelect = (id: string) => {
    setSelectedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const openZoomModal = (title: string, src: string) => {
    setZoomItem({ title, src });
    window.requestAnimationFrame(() => {
      if (zoomDialogRef.current && !zoomDialogRef.current.open) {
        zoomDialogRef.current.showModal();
      }
    });
  };

  const closeZoomModal = () => {
    if (zoomDialogRef.current?.open) {
      zoomDialogRef.current.returnValue = '';
      zoomDialogRef.current.close();
    }
  };

  const handlePreview = async (id: string, name: string, urlOrPath?: string) => {
    if (!urlOrPath) return;
    if (urlOrPath.startsWith('data:')) {
      setPreviews((prev) => ({ ...prev, [id]: urlOrPath }));
      openZoomModal(name, urlOrPath);
      return;
    }
    const cleanRef = urlOrPath.includes('/workspace/')
      ? urlOrPath.slice(urlOrPath.indexOf('/workspace/') + 1)
      : urlOrPath;
    const res = await onPreviewMedia(cleanRef);
    if (res.dataUrl) {
      setPreviews((prev) => ({ ...prev, [id]: res.dataUrl! }));
      openZoomModal(name, res.dataUrl);
    }
  };

  const handleAttachSelected = async () => {
    if (!selectedAssets.length) return;
    const lines = selectedAssets.map(
      (a) => `- [${a.kind}] ${a.name} (${a.id})${a.path ? ` path=${a.path}` : ''}`,
    );
    await onAttachSelectedToAgent(
      `Selected Director Studio assets (${selectedAssets.length}):\n${lines.join('\n')}`,
    );
  };

  const handleCreateAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newAssetName.trim();
    if (!name) return;
    await onAction('upload', { name, kind: newAssetKind });
    setNewAssetName('');
  };

  return (
    <div className="ds-stack">
      <div className="ds-between">
        <div className="ds-subtabs" role="tablist" aria-label={t('资产子视图', 'Asset Views')}>
          <button type="button" role="tab" aria-selected={subTab === 'library'} className="ds-subtab" onClick={() => setSubTab('library')}>
            {t('素材库', 'Library')} ({assets.length})
          </button>
          <button type="button" role="tab" aria-selected={subTab === 'refpacks'} className="ds-subtab" onClick={() => setSubTab('refpacks')}>
            {t('角色 RefPacks', 'RefPacks')} ({refpacks.length})
          </button>
          <button type="button" role="tab" aria-selected={subTab === 'loras'} className="ds-subtab" onClick={() => setSubTab('loras')}>
            {t('LoRA 资产', 'LoRAs')} ({loras.length})
          </button>
          <button type="button" role="tab" aria-selected={subTab === 'storage'} className="ds-subtab" onClick={() => setSubTab('storage')}>
            {t('存储缓存', 'Storage')}
          </button>
        </div>

        {(capabilities.updateModelContext || capabilities.message) && selectedAssets.length > 0 && (
          <button type="button" className="ds-btn ds-btn-lime" onClick={handleAttachSelected}>
            <Sparkles size={13} aria-hidden="true" />
            <span>
              {t(`附加选中素材给 Agent (${selectedAssets.length})`, `Attach Selected to Agent (${selectedAssets.length})`)}
            </span>
          </button>
        )}
      </div>

      {subTab === 'library' && (
        <section className="ds-card ds-stack">
          <div className="ds-between">
            <div className="ds-row" style={{ flex: 1, minWidth: 200 }}>
              <div style={{ position: 'relative', flex: 1, minWidth: 160 }}>
                <Search size={13} aria-hidden="true" style={{ position: 'absolute', left: 10, top: 10, color: 'var(--text-3)' }} />
                <label htmlFor="asset-search" className="visually-hidden">{t('搜索素材', 'Search assets')}</label>
                <input
                  id="asset-search"
                  className="ds-input"
                  style={{ paddingLeft: 28 }}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t('按名称 / 路径 / 标签搜索...', 'Search name, path, tags...')}
                />
              </div>

              <label htmlFor="asset-kind-filter" className="visually-hidden">{t('素材类型', 'Asset kind')}</label>
              <select
                id="asset-kind-filter"
                className="ds-select"
                style={{ width: 'auto' }}
                value={kindFilter}
                onChange={(e) => setKindFilter(e.target.value)}
              >
                <option value="all">{t('全部类型', 'All Kinds')}</option>
                <option value="image">{t('图像', 'Image')}</option>
                <option value="ref">{t('参考图', 'Reference')}</option>
                <option value="video">{t('视频', 'Video')}</option>
                <option value="audio">{t('音频', 'Audio')}</option>
              </select>
            </div>

            <form onSubmit={handleCreateAsset} className="ds-row">
              <label htmlFor="new-asset-name" className="visually-hidden">{t('新素材文件名', 'New asset filename')}</label>
              <input
                id="new-asset-name"
                className="ds-input"
                style={{ width: 170 }}
                value={newAssetName}
                onChange={(e) => setNewAssetName(e.target.value)}
                placeholder={t('登记素材名称...', 'Register asset name...')}
              />
              <select
                aria-label={t('新素材类型', 'New asset kind')}
                className="ds-select"
                style={{ width: 'auto' }}
                value={newAssetKind}
                onChange={(e) => setNewAssetKind(e.target.value as 'image' | 'video' | 'audio' | 'ref')}
              >
                <option value="image">Image</option>
                <option value="ref">Ref</option>
                <option value="video">Video</option>
                <option value="audio">Audio</option>
              </select>
              <button type="submit" className="ds-btn" disabled={!newAssetName.trim()}>
                <FolderPlus size={13} aria-hidden="true" />
                <span>{t('新建素材', 'Add')}</span>
              </button>
            </form>
          </div>

          {!filteredAssets.length ? (
            <p className="ds-muted">{t('未找到匹配素材。', 'No matching assets.')}</p>
          ) : (
            <div className="ds-grid-cards">
              {filteredAssets.map((asset) => {
                const previewSrc = previews[asset.id] || (asset.url?.startsWith('data:') ? asset.url : undefined);
                const checked = Boolean(selectedIds[asset.id]);
                const isDrive =
                  asset.storageLocation === 'google_drive' || Boolean(asset.openUrl?.includes('drive.google.com'));
                const canOpen = Boolean(asset.openUrl || asset.path || (asset.url && !asset.url.startsWith('data:')));
                const openTarget = () => {
                  if (canOpen) {
                    void onOpenResource({
                      id: asset.id,
                      url: asset.openUrl || (!asset.url?.startsWith('data:') ? asset.url : undefined),
                      localPath: asset.path,
                      label: asset.name,
                    });
                  } else if (previewSrc) {
                    openZoomModal(asset.name, previewSrc);
                  }
                };
                return (
                  <article key={asset.id} className="ds-subcard ds-stack" style={{ gap: 8 }}>
                    <div
                      className="ds-thumb"
                      role={canOpen || previewSrc ? 'button' : undefined}
                      tabIndex={canOpen || previewSrc ? 0 : undefined}
                      title={
                        isDrive
                          ? t('点击在 Google Drive 打开云端原文件 / 在线播放音视频', 'Click to open / play in Google Drive')
                          : canOpen
                            ? t('点击打开本地原文件', 'Click to open local file')
                            : undefined
                      }
                      style={{
                        cursor: canOpen ? 'pointer' : previewSrc ? 'zoom-in' : undefined,
                        position: 'relative',
                      }}
                      onClick={openTarget}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          openTarget();
                        }
                      }}
                    >
                      {previewSrc ? (
                        <img src={previewSrc} alt={asset.name} />
                      ) : (
                        <div className="ds-stack" style={{ alignItems: 'center', gap: 4 }}>
                          {asset.kind === 'video' ? (
                            <Play size={22} aria-hidden="true" />
                          ) : asset.kind === 'audio' ? (
                            <Volume2 size={22} aria-hidden="true" />
                          ) : (
                            <ImageIcon size={22} aria-hidden="true" />
                          )}
                          <span className="ds-mono" style={{ fontSize: 11 }}>{asset.kind.toUpperCase()}</span>
                        </div>
                      )}
                    </div>

                    <div className="ds-between">
                      <label className="ds-row" style={{ cursor: 'pointer', minWidth: 0, flex: 1 }}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => handleToggleSelect(asset.id)}
                        />
                        <span style={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {asset.name}
                        </span>
                      </label>
                      <div className="ds-row" style={{ gap: 4 }}>
                        {isDrive && (
                          <span className="ds-badge" data-tone="info" title={asset.drivePath || 'Google Drive'}>
                            <Cloud size={11} aria-hidden="true" style={{ marginRight: 2 }} />
                            Drive
                          </span>
                        )}
                        <span className="ds-badge">{formatBytes(asset.sizeBytes)}</span>
                      </div>
                    </div>

                    {asset.tags && asset.tags.length > 0 && (
                      <div className="ds-chip-row">
                        {asset.tags.map((tag) => (
                          <span key={tag} className="ds-badge">#{tag}</span>
                        ))}
                      </div>
                    )}

                    <div className="ds-between" style={{ gap: 6 }}>
                      <div className="ds-row" style={{ gap: 6 }}>
                        {canOpen && (
                          <button
                            type="button"
                            className="ds-btn ds-btn-lime"
                            style={{ minBlockSize: 30 }}
                            onClick={openTarget}
                          >
                            {asset.kind === 'video' ? (
                              <Play size={13} aria-hidden="true" />
                            ) : asset.kind === 'audio' ? (
                              <Volume2 size={13} aria-hidden="true" />
                            ) : (
                              <ExternalLink size={13} aria-hidden="true" />
                            )}
                            <span>
                              {isDrive
                                ? asset.kind === 'video' || asset.kind === 'audio'
                                  ? t('Drive 播放', 'Play Drive')
                                  : t('打开 Drive', 'Open Drive')
                                : asset.kind === 'video' || asset.kind === 'audio'
                                  ? t('播放', 'Play')
                                  : t('打开', 'Open')}
                            </span>
                          </button>
                        )}
                        {previewSrc && (
                          <button
                            type="button"
                            className="ds-btn"
                            title={t('放大本地缓存预览图', 'Zoom cached thumbnail')}
                            onClick={() => handlePreview(asset.id, asset.name, previewSrc)}
                          >
                            <Eye size={13} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                      <button
                        type="button"
                        className="ds-btn ds-btn-danger"
                        onClick={() => onAction('delete', { id: asset.id })}
                      >
                        <Trash2 size={13} aria-hidden="true" />
                        <span>{t('删除', 'Delete')}</span>
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {subTab === 'refpacks' && (
        <section className="ds-card ds-stack">
          <div className="ds-card-header">
            <h2 className="ds-card-title">
              <Users size={15} aria-hidden="true" />
              <span>{t('角色连续性 RefPacks', 'Character Continuity RefPacks')}</span>
            </h2>
            <span className="ds-badge">{refpacks.length}</span>
          </div>

          <div className="ds-grid-cards">
            {refpacks.map((rp) => (
              <article key={rp.id} className="ds-subcard ds-stack" style={{ gap: 8 }}>
                {rp.previewUrl && (
                  <div
                    className="ds-thumb"
                    style={{ cursor: rp.openUrl ? 'pointer' : undefined }}
                    onClick={() => {
                      if (rp.openUrl) {
                        void onOpenResource({ id: rp.id, url: rp.openUrl, label: rp.name });
                      }
                    }}
                  >
                    <img src={rp.previewUrl} alt={`${rp.character} ${rp.state}`} />
                  </div>
                )}
                <div className="ds-between">
                  <strong style={{ fontSize: 13 }}>{rp.name}</strong>
                  <div className="ds-row" style={{ gap: 4 }}>
                    {(rp.storageLocation === 'google_drive' || rp.openUrl?.includes('drive.google.com')) && (
                      <span className="ds-badge" data-tone="info">
                        <Cloud size={11} aria-hidden="true" style={{ marginRight: 2 }} />
                        Drive
                      </span>
                    )}
                    <span
                      className="ds-badge"
                      data-tone={rp.status === 'ready' ? 'ok' : rp.status === 'building' ? 'warn' : undefined}
                    >
                      {rp.status.toUpperCase()}
                    </span>
                  </div>
                </div>
                <div className="ds-muted" style={{ fontSize: 12 }}>
                  {rp.character} · {rp.state} · {rp.imageCount} {t('张参考图', 'refs')}
                </div>
                {rp.anchorPrompt && (
                  <div className="ds-pre" style={{ maxHeight: 72 }}>{rp.anchorPrompt}</div>
                )}
                <div className="ds-row">
                  {rp.openUrl && (
                    <button
                      type="button"
                      className="ds-btn"
                      onClick={() => void onOpenResource({ id: rp.id, url: rp.openUrl, label: rp.name })}
                    >
                      <ExternalLink size={13} aria-hidden="true" />
                      <span>{t('在 Google Drive 查看', 'Open in Google Drive')}</span>
                    </button>
                  )}
                  {rp.status !== 'ready' && (
                    <button
                      type="button"
                      className="ds-btn"
                      onClick={() => onAction('refpacks_action', { op: 'mark_ready', refpackId: rp.id })}
                    >
                      <CheckCircle2 size={13} aria-hidden="true" />
                      <span>{t('标记为就绪', 'Mark Ready')}</span>
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {subTab === 'loras' && (
        <section className="ds-card ds-stack">
          <div className="ds-card-header">
            <h2 className="ds-card-title">
              <Wand2 size={15} aria-hidden="true" />
              <span>{t('LoRA 权重库', 'LoRA Weights Index')}</span>
            </h2>
            <button type="button" className="ds-btn ds-btn-lime" style={{ minBlockSize: 32 }} onClick={() => onAction('scan_loras')}>
              <span>{t('扫描 .safetensors', 'Scan .safetensors')}</span>
            </button>
          </div>

          <div className="ds-stack">
            {loras.map((lora) => (
              <div key={lora.id} className="ds-subcard ds-between">
                <div className="ds-stack" style={{ gap: 4 }}>
                  <div className="ds-row">
                    <strong>{lora.name}</strong>
                    {lora.baseModel && <span className="ds-badge" data-tone="info">{lora.baseModel}</span>}
                    {!!lora.sizeMb && <span className="ds-badge">{lora.sizeMb} MB</span>}
                  </div>
                  <span className="ds-mono ds-muted" style={{ fontSize: 11.5 }}>{lora.filename}</span>
                  {lora.triggerWords && lora.triggerWords.length > 0 && (
                    <div className="ds-chip-row">
                      {lora.triggerWords.map((w) => (
                        <span key={w} className="ds-badge" data-tone="lime">{w}</span>
                      ))}
                    </div>
                  )}
                </div>
                <span className="ds-badge" data-tone="ok">{(lora.status || 'indexed').toUpperCase()}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {subTab === 'storage' && (
        <section className="ds-card ds-stack">
          <div className="ds-card-header">
            <h2 className="ds-card-title">
              <HardDrive size={15} aria-hidden="true" />
              <span>{t('共享资产存储与缓存', 'Shared Storage & Cache')}</span>
            </h2>
            <button type="button" className="ds-btn ds-btn-danger" onClick={() => onAction('cache_cleanup')}>
              <Trash2 size={13} aria-hidden="true" />
              <span>{t('清理临时缓存', 'Clean Temp Cache')}</span>
            </button>
          </div>

          <div className="ds-subcard ds-row" style={{ gap: 8, fontSize: 12.5 }}>
            <Cloud size={15} aria-hidden="true" />
            <span>
              {t(
                'Colab 云端直存已开启：云端生成的原图、音视频与 OBVPM .mctx 母带直接保存在默认登录账号挂载的 Google Drive 中，本机仅存 ~25KB 轻量预览缩略图；点击任意资源卡片即可打开 Google Drive 在线播放。',
                'Colab Google Drive Direct Storage active: cloud images, audio/video, and OBVPM .mctx masters remain on your mounted Google Drive while local disk stores only ~25KB preview thumbnails. Click any item to play in Google Drive.',
              )}
            </span>
          </div>

          {storage ? (
            <div className="ds-kpi-grid">
              <div className="ds-kpi">
                <span className="ds-kpi-label">{t('已用存储', 'Used Storage')}</span>
                <span className="ds-kpi-value">{storage.usedGb.toFixed(1)} GB</span>
                <span className="ds-kpi-sub">/ {storage.totalGb} GB</span>
              </div>
              <div className="ds-kpi">
                <span className="ds-kpi-label">{t('可清理缓存', 'Reclaimable Cache')}</span>
                <span className="ds-kpi-value">{storage.cacheGb.toFixed(1)} GB</span>
                <span className="ds-kpi-sub">FFmpeg / VAE tmp</span>
              </div>
              <div className="ds-kpi">
                <span className="ds-kpi-label">{t('资产条目数', 'Library Items')}</span>
                <span className="ds-kpi-value">{storage.itemsCount}</span>
                <span className="ds-kpi-sub">{t('索引健康', 'Healthy')}</span>
              </div>
            </div>
          ) : (
            <p className="ds-muted">{t('暂无存储统计。', 'No storage telemetry.')}</p>
          )}
        </section>
      )}

      <dialog
        ref={zoomDialogRef}
        className="ds-dialog"
        style={{ width: 'min(860px, calc(100vw - 24px))' }}
        aria-labelledby="asset-zoom-dialog-title"
        {...({ closedby: 'any' } as Record<string, unknown>)}
        onPointerDown={(e) => {
          if (typeof HTMLDialogElement !== 'undefined' && !('closedBy' in HTMLDialogElement.prototype)) {
            const r = e.currentTarget.getBoundingClientRect();
            pressedOutsideRef.current =
              e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
          }
        }}
        onPointerUp={(e) => {
          if (
            typeof HTMLDialogElement !== 'undefined' &&
            !('closedBy' in HTMLDialogElement.prototype) &&
            pressedOutsideRef.current
          ) {
            const r = e.currentTarget.getBoundingClientRect();
            const outside =
              e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
            if (outside) closeZoomModal();
          }
          pressedOutsideRef.current = false;
        }}
      >
        <div className="ds-between">
          <h1 id="asset-zoom-dialog-title" className="ds-dialog-title">
            {zoomItem?.title || t('素材预览', 'Asset Preview')}
          </h1>
          <button type="button" className="ds-btn" autoFocus onClick={closeZoomModal}>
            {t('关闭', 'Close')}
          </button>
        </div>
        {zoomItem?.src && (
          <div style={{ display: 'grid', placeItems: 'center', background: '#050507', borderRadius: 8, overflow: 'hidden' }}>
            <img
              src={zoomItem.src}
              alt={zoomItem.title}
              style={{ maxWidth: '100%', maxHeight: 'calc(100vh - 140px)', objectFit: 'contain', display: 'block' }}
            />
          </div>
        )}
      </dialog>
    </div>
  );
}
