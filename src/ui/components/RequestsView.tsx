import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Cloud, ExternalLink, Play, Send, Sparkles, Volume2, XCircle } from 'lucide-react';
import type { HostCapabilities, RequestsData, StudioRequestItem } from '../types';
import { useI18n } from '../lib/i18n';

interface RequestsViewProps {
  data: RequestsData | null;
  capabilities: HostCapabilities;
  focusId?: string;
  onCancel: (id: string, kind?: 'request' | 'task') => Promise<void>;
  onOpenResource: (target: { id?: string; url?: string; localPath?: string; label?: string }) => Promise<void>;
  onSendAgentMessage: (text: string) => Promise<void>;
  onUpdateAgentContext: (text: string) => Promise<void>;
}

function statusTone(status: string): 'ok' | 'warn' | 'err' | 'info' | 'lime' | undefined {
  if (status === 'succeeded' || status === 'completed') return 'ok';
  if (status === 'running') return 'lime';
  if (status === 'queued') return 'info';
  if (status === 'failed') return 'err';
  if (status === 'cancelled') return 'warn';
  return undefined;
}

export function RequestsView({
  data,
  capabilities,
  focusId,
  onCancel,
  onOpenResource,
  onSendAgentMessage,
  onUpdateAgentContext,
}: RequestsViewProps) {
  const { t } = useI18n();
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [productFilter, setProductFilter] = useState<string>('all');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>(() =>
    focusId ? { [focusId]: true } : {},
  );

  const requests = data?.requests ?? [];
  const tasks = data?.tasks ?? [];

  const products = useMemo(() => {
    const set = new Set(requests.map((r) => r.product).filter(Boolean));
    return ['all', ...Array.from(set)];
  }, [requests]);

  const filteredRequests = useMemo(() => {
    return requests.filter((req) => {
      if (statusFilter !== 'all' && req.status !== statusFilter) return false;
      if (productFilter !== 'all' && req.product !== productFilter) return false;
      return true;
    });
  }, [requests, statusFilter, productFilter]);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const formatSummaryForAgent = (req: StudioRequestItem) =>
    `[Director Studio Request ${req.id}] product=${req.product} model=${req.model || 'n/a'} status=${req.status}${
      req.error ? ` error="${req.error}"` : ''
    }${req.prompt ? ` prompt="${req.prompt}"` : ''}. Please inspect or suggest next action.`;

  return (
    <div className="ds-stack">
      <section className="ds-card ds-stack">
        <div className="ds-card-header">
          <h2 className="ds-card-title">{t('统一推理队列与成片记录', 'Unified Render Queue & Requests')}</h2>
          <div className="ds-row">
            <label htmlFor="req-status-filter" className="visually-hidden">
              {t('按状态筛选', 'Filter by status')}
            </label>
            <select
              id="req-status-filter"
              className="ds-select"
              style={{ width: 'auto' }}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="all">{t('全部状态', 'All Status')}</option>
              <option value="running">{t('运行中', 'Running')}</option>
              <option value="queued">{t('排队中', 'Queued')}</option>
              <option value="succeeded">{t('已完成', 'Succeeded')}</option>
              <option value="failed">{t('失败', 'Failed')}</option>
              <option value="cancelled">{t('已取消', 'Cancelled')}</option>
            </select>

            <label htmlFor="req-product-filter" className="visually-hidden">
              {t('按产品线筛选', 'Filter by product')}
            </label>
            <select
              id="req-product-filter"
              className="ds-select"
              style={{ width: 'auto' }}
              value={productFilter}
              onChange={(e) => setProductFilter(e.target.value)}
            >
              {products.map((prod) => (
                <option key={prod} value={prod}>
                  {prod === 'all' ? t('全部产品线', 'All Products') : prod}
                </option>
              ))}
            </select>
          </div>
        </div>

        {!filteredRequests.length ? (
          <p className="ds-muted">{t('暂无匹配的请求记录。', 'No matching requests found.')}</p>
        ) : (
          <div className="ds-stack">
            {filteredRequests.map((req) => {
              const expanded = Boolean(expandedIds[req.id]);
              const canCancel = req.status === 'queued' || req.status === 'running';
              return (
                <article key={req.id} className="ds-subcard ds-stack" style={{ gap: 8 }}>
                  <div className="ds-between">
                    <div className="ds-row">
                      <button
                        type="button"
                        className="ds-btn ds-btn-ghost ds-btn-icon"
                        aria-expanded={expanded}
                        aria-label={t('展开详情', 'Toggle details')}
                        onClick={() => toggleExpand(req.id)}
                      >
                        {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      </button>
                      <span className="ds-mono" style={{ fontWeight: 700 }}>{req.id}</span>
                      <span className="ds-badge" data-tone={statusTone(req.status)}>{req.status.toUpperCase()}</span>
                      <span className="ds-badge">{req.product}</span>
                      {req.model && <span className="ds-badge">{req.model}</span>}
                      {req.storageLocation === 'google_drive' && (
                        <span className="ds-badge" data-tone="info" title={req.drivePath || 'Google Drive'}>
                          <Cloud size={11} aria-hidden="true" style={{ marginRight: 3 }} />
                          Google Drive
                        </span>
                      )}
                    </div>

                    <div className="ds-row">
                      {(req.openUrl || req.outputPath) && req.status === 'succeeded' && (
                        <button
                          type="button"
                          className="ds-btn ds-btn-lime"
                          style={{ minBlockSize: 30 }}
                          onClick={() =>
                            void onOpenResource({
                              id: req.id,
                              url: req.openUrl,
                              localPath: req.outputPath,
                              label: req.id,
                            })
                          }
                        >
                          {req.modality === 'video' || req.product.includes('obvpm') ? (
                            <Play size={13} aria-hidden="true" />
                          ) : req.modality === 'audio' ? (
                            <Volume2 size={13} aria-hidden="true" />
                          ) : (
                            <ExternalLink size={13} aria-hidden="true" />
                          )}
                          <span>
                            {req.storageLocation === 'google_drive' || req.openUrl?.includes('drive.google.com')
                              ? req.modality === 'video' || req.modality === 'audio' || req.product.includes('obvpm')
                                ? t('云端 Drive 播放', 'Play in Google Drive')
                                : t('打开云端 Drive', 'Open in Google Drive')
                              : t('打开本地文件', 'Open Local File')}
                          </span>
                        </button>
                      )}
                      {typeof req.progress === 'number' && req.status === 'running' && (
                        <span className="ds-badge ds-mono" data-tone="lime">{req.progress}%</span>
                      )}
                      {canCancel && (
                        <button
                          type="button"
                          className="ds-btn ds-btn-danger"
                          onClick={() => onCancel(req.id, 'request')}
                        >
                          <XCircle size={13} aria-hidden="true" />
                          <span>{t('取消', 'Cancel')}</span>
                        </button>
                      )}
                      {capabilities.updateModelContext && (
                        <button
                          type="button"
                          className="ds-btn"
                          onClick={() => onUpdateAgentContext(formatSummaryForAgent(req))}
                        >
                          <Sparkles size={13} aria-hidden="true" />
                          <span>{t('附加上下文', 'Attach Context')}</span>
                        </button>
                      )}
                      {capabilities.message && (
                        <button
                          type="button"
                          className="ds-btn ds-btn-lime"
                          style={{ minBlockSize: 32 }}
                          onClick={() => onSendAgentMessage(formatSummaryForAgent(req))}
                        >
                          <Send size={13} aria-hidden="true" />
                          <span>{t('发给当前 Agent', 'Send to Agent')}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {req.prompt && <div style={{ color: 'var(--text-2)', fontSize: 12.5 }}>{req.prompt}</div>}
                  {req.error && (
                    <div className="ds-badge" data-tone="err" style={{ alignSelf: 'flex-start', borderRadius: 6 }}>
                      {req.error}
                    </div>
                  )}

                  {!expanded && req.outputUrl?.startsWith('data:image/') && (
                    <div
                      className="ds-thumb"
                      role={req.openUrl || req.outputPath ? 'button' : undefined}
                      tabIndex={req.openUrl || req.outputPath ? 0 : undefined}
                      title={
                        req.storageLocation === 'google_drive'
                          ? t('点击在 Google Drive 打开云端原文件 / 在线播放', 'Click to open / play in Google Drive')
                          : t('点击打开本地原文件', 'Click to open local file')
                      }
                      style={{
                        maxWidth: 240,
                        cursor: req.openUrl || req.outputPath ? 'pointer' : undefined,
                        position: 'relative',
                      }}
                      onClick={() => {
                        if (req.openUrl || req.outputPath) {
                          void onOpenResource({
                            id: req.id,
                            url: req.openUrl,
                            localPath: req.outputPath,
                            label: req.id,
                          });
                        }
                      }}
                      onKeyDown={(e) => {
                        if ((e.key === 'Enter' || e.key === ' ') && (req.openUrl || req.outputPath)) {
                          e.preventDefault();
                          void onOpenResource({
                            id: req.id,
                            url: req.openUrl,
                            localPath: req.outputPath,
                            label: req.id,
                          });
                        }
                      }}
                    >
                      <img src={req.outputUrl} alt={`${req.id} preview`} />
                    </div>
                  )}

                  {expanded && (
                    <div className="ds-stack" style={{ gap: 8 }}>
                      {req.outputUrl && (
                        <div
                          className="ds-thumb"
                          style={{
                            maxWidth: 360,
                            cursor: req.openUrl || req.outputPath ? 'pointer' : undefined,
                          }}
                          onClick={() => {
                            if (req.openUrl || req.outputPath) {
                              void onOpenResource({
                                id: req.id,
                                url: req.openUrl,
                                localPath: req.outputPath,
                                label: req.id,
                              });
                            }
                          }}
                        >
                          <img src={req.outputUrl} alt={`${req.id} preview`} />
                        </div>
                      )}
                      <pre className="ds-pre">
                        {JSON.stringify(
                          req,
                          (_k, v) =>
                            typeof v === 'string' && v.startsWith('data:image/')
                              ? `${v.slice(0, 32)}... [inline thumbnail]`
                              : v,
                          2,
                        )}
                      </pre>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Background Tasks */}
      <section className="ds-card ds-stack">
        <div className="ds-card-header">
          <h2 className="ds-card-title">{t('后台流水线任务', 'Workspace Tasks')}</h2>
          <span className="ds-badge">{tasks.length}</span>
        </div>
        {!tasks.length ? (
          <p className="ds-muted">{t('暂无后台任务。', 'No workspace tasks.')}</p>
        ) : (
          <div className="ds-stack">
            {tasks.map((task) => (
              <div key={task.id} className="ds-subcard ds-between">
                <div className="ds-stack" style={{ gap: 3 }}>
                  <div className="ds-row">
                    <span className="ds-mono" style={{ fontWeight: 700 }}>{task.title}</span>
                    <span className="ds-badge" data-tone={statusTone(task.status)}>{task.status.toUpperCase()}</span>
                    {task.backend && <span className="ds-badge">{task.backend}</span>}
                  </div>
                  <span className="ds-muted ds-mono" style={{ fontSize: 11 }}>{task.id} · {task.kind}</span>
                </div>
                {(task.status === 'queued' || task.status === 'running') && (
                  <button type="button" className="ds-btn ds-btn-danger" onClick={() => onCancel(task.id, 'task')}>
                    {t('取消', 'Cancel')}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
