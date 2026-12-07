import { useEffect, useState } from 'react';
import { CheckCircle2, Layers, Package, Sparkles } from 'lucide-react';
import type { ColdStartState } from '../types';
import { useI18n } from '../lib/i18n';

interface ColdStartCapsuleCardProps {
  coldStart?: ColdStartState | null;
  focusedTemplateId?: string | null;
  busy?: boolean;
  onActivate: (templateId: string) => Promise<void>;
}

export function ColdStartCapsuleCard({
  coldStart,
  focusedTemplateId,
  busy = false,
  onActivate,
}: ColdStartCapsuleCardProps) {
  const { t } = useI18n();
  const capsules = coldStart?.capsules ?? [];
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(
    focusedTemplateId || coldStart?.activeTemplateId || capsules[0]?.templateId || '',
  );

  useEffect(() => {
    if (focusedTemplateId && capsules.some((c) => c.templateId === focusedTemplateId)) {
      setSelectedTemplateId(focusedTemplateId);
      return;
    }
    if (coldStart?.activeTemplateId && capsules.some((c) => c.templateId === coldStart.activeTemplateId)) {
      setSelectedTemplateId((prev) =>
        prev && capsules.some((c) => c.templateId === prev) ? prev : coldStart.activeTemplateId,
      );
    }
  }, [focusedTemplateId, coldStart?.activeTemplateId, capsules]);

  const currentCapsule =
    capsules.find((c) => c.templateId === selectedTemplateId) ||
    capsules.find((c) => c.templateId === coldStart?.activeTemplateId) ||
    capsules[0] ||
    null;

  const isActiveCapsule = Boolean(
    currentCapsule && coldStart?.activeTemplateId === currentCapsule.templateId,
  );

  return (
    <section className="ds-card ds-stack">
      <div className="ds-card-header">
        <div className="ds-row">
          <h2 className="ds-card-title">
            <Package size={15} aria-hidden="true" />
            <span>{t('Colab 工作流冷启动模型依赖胶囊', 'Colab Workflow Cold-Start Capsules')}</span>
          </h2>
          {currentCapsule && (
            <span className="ds-badge" data-tone={currentCapsule.targetRuntime === 'colab_cuda_g4' ? 'lime' : 'info'}>
              {t('底座', 'Base')}: {currentCapsule.baseArchiveName}
            </span>
          )}
          {isActiveCapsule && (
            <span className="ds-badge" data-tone="ok">
              <CheckCircle2 size={11} aria-hidden="true" />
              <span>{t('当前激活胶囊', 'ACTIVE')}</span>
            </span>
          )}
        </div>

        <div className="ds-row" style={{ flex: '1 1 300px', justifyContent: 'flex-end' }}>
          <label htmlFor="coldstart-capsule-select" className="visually-hidden">
            {t('选择工作流冷启动胶囊', 'Select Cold-Start Capsule')}
          </label>
          <select
            id="coldstart-capsule-select"
            className="ds-select"
            style={{ width: 'auto', minWidth: 230, maxWidth: '100%' }}
            value={currentCapsule?.templateId ?? ''}
            onChange={(e) => setSelectedTemplateId(e.target.value)}
          >
            {capsules.map((cap) => (
              <option key={cap.templateId} value={cap.templateId}>
                [{cap.targetRuntime === 'colab_cuda_g4' ? 'Colab G4' : 'Local ROCm'}] {cap.templateName}
                {coldStart?.activeTemplateId === cap.templateId ? ' ★' : ''}
              </option>
            ))}
          </select>

          {currentCapsule && (
            <button
              type="button"
              className="ds-btn ds-btn-lime"
              disabled={busy}
              onClick={() => onActivate(currentCapsule.templateId)}
            >
              <Sparkles size={13} aria-hidden="true" />
              <span>
                {busy
                  ? t('切换中...', 'Activating...')
                  : isActiveCapsule
                    ? t('同步当前胶囊', 'Sync Capsule')
                    : t('激活此冷启动胶囊', 'Activate Capsule')}
              </span>
            </button>
          )}
        </div>
      </div>

      {!currentCapsule ? (
        <p className="ds-muted">{t('暂无冷启动胶囊数据。', 'No cold-start capsule metadata available.')}</p>
      ) : (
        <>
          <div className="ds-row">
            <span className="ds-badge" data-tone={currentCapsule.targetRuntime === 'colab_cuda_g4' ? 'lime' : 'info'}>
              {currentCapsule.targetRuntime === 'colab_cuda_g4'
                ? t('目标运行时: Colab CUDA G4 (96G)', 'Runtime: Colab CUDA G4')
                : t('目标运行时: 本地工作站 ROCm (24G)', 'Runtime: Local ROCm (24G)')}
            </span>
            <span className="ds-badge">
              {t('预估冷启动耗时', 'Est. Cold-Start')}: ~{currentCapsule.bootSec}s
            </span>
            <span className="ds-badge">
              {t('权重总体积', 'Weight Size')}: {currentCapsule.weightGb.toFixed(1)} GB
            </span>
            <span className="ds-badge">
              {t('依赖权重', 'Weights')}: {currentCapsule.models.length}
            </span>
            {currentCapsule.preloadProfile && (
              <span className="ds-badge ds-mono">profile: {currentCapsule.preloadProfile}</span>
            )}
          </div>

          <div
            tabIndex={0}
            role="region"
            aria-label={t('冷启动依赖胶囊列表', 'Cold-Start Model Dependencies Table')}
            className="ds-table-wrap"
          >
            <table className="ds-table">
              <thead>
                <tr>
                  <th>{t('类型', 'Role')}</th>
                  <th>{t('权重文件 (.safetensors)', 'Weight File')}</th>
                  <th>{t('节点加载器', 'Node Loader')}</th>
                  <th>{t('缓存状态', 'Manifest')}</th>
                </tr>
              </thead>
              <tbody>
                {currentCapsule.models.map((m) => (
                  <tr key={`${m.role}-${m.filename}-${m.classType}`}>
                    <td>
                      <span className="ds-badge" data-tone={m.role === 'unet' ? 'lime' : undefined}>
                        {m.role.toUpperCase()}
                      </span>
                    </td>
                    <td className="ds-mono" style={{ fontSize: 11.5, wordBreak: 'break-all' }}>
                      {m.filename}
                    </td>
                    <td className="ds-mono ds-muted" style={{ fontSize: 11.5, wordBreak: 'break-all' }}>
                      {m.classType}
                    </td>
                    <td>
                      <span className="ds-badge" data-tone={m.inManifest ? 'ok' : 'warn'}>
                        {m.inManifest ? t('已缓存', 'CACHED') : t('按需拉取', 'FETCH')}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {currentCapsule.customNodeClasses.length > 0 && (
            <div className="ds-subcard ds-stack" style={{ gap: 6 }}>
              <div className="ds-row">
                <Layers size={13} aria-hidden="true" />
                <span className="ds-label">
                  {t('所需 ComfyUI 自定义节点类', 'Required Custom Node Classes')} ({currentCapsule.customNodeClasses.length})
                </span>
              </div>
              <div className="ds-chip-row">
                {currentCapsule.customNodeClasses.map((cls) => (
                  <span key={cls} className="ds-badge ds-mono">
                    {cls}
                  </span>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
