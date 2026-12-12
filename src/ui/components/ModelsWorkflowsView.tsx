import { useEffect, useMemo, useState } from 'react';
import { Box, Cpu, Package, Play, Plus, Rocket, Search, Trash2, Zap } from 'lucide-react';
import type { ExecutionPolicy, StudioModelItem, WorkflowsData } from '../types';
import { useI18n } from '../lib/i18n';
import { ColdStartCapsuleCard } from './ColdStartCapsuleCard';

interface ModelsWorkflowsViewProps {
  data: WorkflowsData | null;
  onAction: (action: string, payload?: Record<string, unknown>) => Promise<void>;
}

type WorkflowSubTab = 'models' | 'templates' | 'deployments' | 'capsules';
type ModalityFilter = 'all' | 'video' | 'image' | 'audio';

function normalizeModality(category: string): 'video' | 'image' | 'audio' {
  const c = category.toLowerCase();
  if (c === 'image' || c === 't2i') return 'image';
  if (c === 'audio' || c === 'tts') return 'audio';
  return 'video';
}

export function ModelsWorkflowsView({ data, onAction }: ModelsWorkflowsViewProps) {
  const { t } = useI18n();
  const [subTab, setSubTab] = useState<WorkflowSubTab>('models');
  const [modalityFilter, setModalityFilter] = useState<ModalityFilter>('all');
  const [modelSearch, setModelSearch] = useState('');
  const [templateSearch, setTemplateSearch] = useState('');
  const [selectedModel, setSelectedModel] = useState<StudioModelItem | null>(null);
  const [paramValues, setParamValues] = useState<Record<string, string | number>>({});
  const [modelPolicy, setModelPolicy] = useState<ExecutionPolicy>('local_gpu');
  const [templatePolicies, setTemplatePolicies] = useState<Record<string, ExecutionPolicy>>({});
  const [newDepName, setNewDepName] = useState('');
  const [newDepModel, setNewDepModel] = useState('');
  const [focusedCapsuleTemplateId, setFocusedCapsuleTemplateId] = useState<string | null>(null);

  const models = data?.models ?? [];
  const templates = data?.templates ?? [];
  const deployments = data?.deployments ?? [];
  const capsules = data?.capsules ?? [];

  const filteredModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    return models.filter((m) => {
      if (modalityFilter !== 'all' && normalizeModality(m.category) !== modalityFilter) {
        return false;
      }
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.id.toLowerCase().includes(q) ||
        m.family.toLowerCase().includes(q) ||
        (m.technicalEngine ?? '').toLowerCase().includes(q) ||
        (m.tags ?? []).some((tag) => tag.toLowerCase().includes(q))
      );
    });
  }, [models, modalityFilter, modelSearch]);

  const filteredTemplates = useMemo(() => {
    const q = templateSearch.trim().toLowerCase();
    if (!q) return templates;
    return templates.filter(
      (tpl) =>
        tpl.name.toLowerCase().includes(q) ||
        tpl.id.toLowerCase().includes(q) ||
        tpl.category.toLowerCase().includes(q) ||
        tpl.description.toLowerCase().includes(q) ||
        (tpl.tags ?? []).some((tag) => tag.toLowerCase().includes(q)),
    );
  }, [templates, templateSearch]);

  const activeModel = selectedModel || filteredModels[0] || models[0] || null;

  useEffect(() => {
    if (!activeModel) return;
    setModelPolicy(activeModel.defaultBackend);
    const defaults: Record<string, string | number> = {};
    for (const f of activeModel.paramsSchema ?? []) {
      defaults[f.key] = f.defaultValue;
    }
    setParamValues(defaults);
  }, [activeModel?.id]);

  const openModelForm = (model: StudioModelItem) => {
    setSelectedModel(model);
    setModelPolicy(model.defaultBackend);
    const defaults: Record<string, string | number> = {};
    for (const f of model.paramsSchema ?? []) {
      defaults[f.key] = f.defaultValue;
    }
    setParamValues(defaults);
  };

  const handleRunModel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeModel) return;
    await onAction('run_model', {
      modelId: activeModel.id,
      policy: modelPolicy,
      params: paramValues,
    });
  };

  const handleCreateDeployment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDepName.trim()) return;
    await onAction('create_deployment', {
      name: newDepName.trim(),
      modelId: newDepModel || models[0]?.id || 'workflow/hybrid-selflift-2x',
    });
    setNewDepName('');
  };

  return (
    <div className="ds-stack">
      <div className="ds-subtabs" role="tablist" aria-label={t('模型与工作流子视图', 'Models and Workflows Views')}>
        <button type="button" role="tab" aria-selected={subTab === 'models'} className="ds-subtab" onClick={() => setSubTab('models')}>
          {t('H3 模型广场', 'Model Hub')} ({models.length})
        </button>
        <button type="button" role="tab" aria-selected={subTab === 'templates'} className="ds-subtab" onClick={() => setSubTab('templates')}>
          {t('典型工作流模板', 'Workflow Templates')} ({templates.length})
        </button>
        <button type="button" role="tab" aria-selected={subTab === 'deployments'} className="ds-subtab" onClick={() => setSubTab('deployments')}>
          {t('无服务器端点', 'Deployments')} ({deployments.length})
        </button>
        <button type="button" role="tab" aria-selected={subTab === 'capsules'} className="ds-subtab" onClick={() => setSubTab('capsules')}>
          {t('能力 & Colab 冷启动胶囊', 'Capsules & Cold-Start')} ({capsules.length + (data?.coldStart?.capsules.length ?? 0)})
        </button>
      </div>

      {subTab === 'models' && (
        <div className="ds-grid-2">
          <section className="ds-card ds-stack">
            <div className="ds-card-header">
              <h2 className="ds-card-title">{t('MiniMax-H3 与后处理模型目录', 'Director Studio Model Catalog')}</h2>
              <span className="ds-badge">{filteredModels.length} / {models.length}</span>
            </div>

            <div className="ds-row">
              {(['all', 'video', 'image', 'audio'] as const).map((mod) => (
                <button
                  key={mod}
                  type="button"
                  className="ds-chip"
                  aria-pressed={modalityFilter === mod}
                  onClick={() => setModalityFilter(mod)}
                >
                  {mod === 'all'
                    ? t('全部', 'All')
                    : mod === 'video'
                      ? t('视频', 'Video')
                      : mod === 'image'
                        ? t('图像', 'Image')
                        : t('音频', 'Audio')}
                </button>
              ))}
              <div style={{ flex: 1, minWidth: 160, position: 'relative' }}>
                <label htmlFor="model-search-input" className="visually-hidden">{t('搜索模型', 'Search models')}</label>
                <input
                  id="model-search-input"
                  className="ds-input"
                  value={modelSearch}
                  onChange={(e) => setModelSearch(e.target.value)}
                  placeholder={t('筛选模型名 / OBVPM / Hybrid / V8d / TenEros...', 'Filter models...')}
                />
              </div>
            </div>

            <div className="ds-stack" style={{ maxHeight: 560, overflowY: 'auto', paddingRight: 2 }}>
              {filteredModels.map((m) => {
                const isSelected = activeModel?.id === m.id;
                return (
                  <article key={m.id} className="ds-subcard ds-stack" style={{ gap: 6, borderColor: isSelected ? 'var(--accent)' : undefined }}>
                    <div className="ds-between">
                      <strong>{m.name}</strong>
                      <span className="ds-badge" data-tone="lime">{m.category.toUpperCase()}</span>
                    </div>
                    <div className="ds-row">
                      <span className="ds-badge ds-mono">{m.id}</span>
                      {!!m.vramRequiredGb && <span className="ds-badge">{m.vramRequiredGb} GB VRAM</span>}
                      <span className="ds-badge" data-tone={m.defaultBackend === 'local_gpu' ? 'ok' : 'info'}>
                        {m.defaultBackend === 'local_gpu' ? t('本地可跑', 'LOCAL GPU') : t('Colab G4', 'COLAB LIVE')}
                      </span>
                    </div>
                    {m.technicalEngine && (
                      <div className="ds-mono ds-muted" style={{ fontSize: 11 }}>{m.technicalEngine}</div>
                    )}
                    <p style={{ margin: 0, color: 'var(--text-2)', fontSize: 12 }}>{m.description}</p>
                    {m.tags && m.tags.length > 0 && (
                      <div className="ds-chip-row">
                        {m.tags.slice(0, 4).map((tag) => (
                          <span key={tag} className="ds-badge">{tag}</span>
                        ))}
                      </div>
                    )}
                    <div className="ds-row">
                      <button type="button" className="ds-btn" onClick={() => openModelForm(m)}>
                        <Cpu size={13} aria-hidden="true" />
                        <span>{t('配置并运行', 'Configure & Run')}</span>
                      </button>
                      {m.backingTemplateId && (
                        <button
                          type="button"
                          className="ds-btn"
                          onClick={() => {
                            setFocusedCapsuleTemplateId(m.backingTemplateId!);
                            setSubTab('capsules');
                          }}
                        >
                          <Package size={13} aria-hidden="true" />
                          <span>{t('冷启动依赖', 'Cold-Start')}</span>
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          </section>

          <section className="ds-card ds-stack" style={{ alignSelf: 'start' }}>
            <div className="ds-card-header">
              <h2 className="ds-card-title">{t('模型参数运行台', 'Model Runner')}</h2>
              {activeModel && <span className="ds-badge ds-mono">{activeModel.id}</span>}
            </div>

            {activeModel ? (
              <form onSubmit={handleRunModel} className="ds-stack">
                {activeModel.technicalEngine && (
                  <div className="ds-subcard ds-mono" style={{ fontSize: 11, color: 'var(--text-2)' }}>
                    {activeModel.technicalEngine}
                  </div>
                )}
                <div className="ds-field">
                  <label htmlFor="model-policy" className="ds-label">{t('执行策略', 'Execution Policy')}</label>
                  <select
                    id="model-policy"
                    className="ds-select"
                    value={modelPolicy}
                    onChange={(e) => setModelPolicy(e.target.value as ExecutionPolicy)}
                  >
                    <option value="local_gpu">local_gpu (本地工作站 RX 7900 XTX · 0 CCU)</option>
                    <option value="colab_live">colab_live (Colab G4 96G / H100)</option>
                    <option value="dry_run">dry_run (仅预检，不跑 GPU)</option>
                  </select>
                </div>

                {(activeModel.paramsSchema ?? []).map((field) => {
                  const val = paramValues[field.key] ?? field.defaultValue;
                  const inputId = `param-${activeModel.id}-${field.key}`;
                  return (
                    <div key={field.key} className="ds-field">
                      <label htmlFor={inputId} className="ds-label">{field.label}</label>
                      {field.type === 'select' ? (
                        <select
                          id={inputId}
                          className="ds-select"
                          value={String(val)}
                          onChange={(e) => setParamValues((p) => ({ ...p, [field.key]: e.target.value }))}
                        >
                          {(field.options ?? []).map((opt) => (
                            <option key={opt} value={opt}>{opt}</option>
                          ))}
                        </select>
                      ) : field.type === 'number' ? (
                        <input
                          id={inputId}
                          type="number"
                          step="any"
                          className="ds-input"
                          value={Number(val)}
                          onChange={(e) => setParamValues((p) => ({ ...p, [field.key]: Number(e.target.value) }))}
                        />
                      ) : (
                        <textarea
                          id={inputId}
                          className="ds-textarea"
                          value={String(val)}
                          onChange={(e) => setParamValues((p) => ({ ...p, [field.key]: e.target.value }))}
                        />
                      )}
                    </div>
                  );
                })}

                <button type="submit" className="ds-btn ds-btn-lime">
                  <Play size={14} aria-hidden="true" />
                  <span>{t('提交模型任务', 'Run Model Job')}</span>
                </button>
              </form>
            ) : (
              <p className="ds-muted">{t('选择一个模型开始。', 'Select a model to configure.')}</p>
            )}
          </section>
        </div>
      )}

      {subTab === 'templates' && (
        <section className="ds-card ds-stack">
          <div className="ds-card-header">
            <h2 className="ds-card-title">{t('典型 ComfyUI / H3 工作流模板', 'Director Studio Workflow Templates')}</h2>
            <div className="ds-row">
              <div style={{ position: 'relative', minWidth: 210 }}>
                <Search size={13} aria-hidden="true" style={{ position: 'absolute', left: 10, top: 10, color: 'var(--text-3)' }} />
                <label htmlFor="tpl-search-input" className="visually-hidden">{t('搜索工作流模板', 'Search workflow templates')}</label>
                <input
                  id="tpl-search-input"
                  className="ds-input"
                  style={{ paddingLeft: 28 }}
                  value={templateSearch}
                  onChange={(e) => setTemplateSearch(e.target.value)}
                  placeholder={t('搜索 OBVPM / Hybrid / V8d / TenEros...', 'Search templates...')}
                />
              </div>
              <span className="ds-badge">{filteredTemplates.length} / {templates.length}</span>
            </div>
          </div>

          <div className="ds-grid-cards">
            {filteredTemplates.map((tpl) => {
              const policy = templatePolicies[tpl.id] ?? tpl.defaultPolicy;
              return (
                <article key={tpl.id} className="ds-subcard ds-stack" style={{ gap: 8 }}>
                  <div className="ds-between">
                    <strong>{tpl.name}</strong>
                    <span className="ds-badge ds-mono">{tpl.id}</span>
                  </div>
                  <div className="ds-row">
                    <span className="ds-badge" data-tone="info">{tpl.category}</span>
                    {tpl.targetRuntime && (
                      <span className="ds-badge" data-tone={tpl.targetRuntime === 'colab_cuda_g4' ? 'lime' : 'ok'}>
                        {tpl.targetRuntime === 'colab_cuda_g4' ? 'Colab G4' : 'Local ROCm'}
                      </span>
                    )}
                    {typeof tpl.weightGb === 'number' && <span className="ds-badge">{tpl.weightGb} GB</span>}
                    {typeof tpl.estimatedBootSec === 'number' && <span className="ds-badge">~{tpl.estimatedBootSec}s</span>}
                    {typeof tpl.preloadModelsCount === 'number' && <span className="ds-badge">{tpl.preloadModelsCount} {t('项权重', 'weights')}</span>}
                  </div>
                  <p style={{ margin: 0, fontSize: 12, color: 'var(--text-2)' }}>{tpl.description}</p>
                  {tpl.tags && tpl.tags.length > 0 && (
                    <div className="ds-chip-row">
                      {tpl.tags.slice(0, 4).map((tag) => (
                        <span key={tag} className="ds-badge">{tag}</span>
                      ))}
                    </div>
                  )}
                  <div className="ds-between">
                    <select
                      aria-label={`${tpl.name} policy`}
                      className="ds-select"
                      style={{ width: 'auto' }}
                      value={policy}
                      onChange={(e) => setTemplatePolicies((p) => ({ ...p, [tpl.id]: e.target.value as ExecutionPolicy }))}
                    >
                      <option value="local_gpu">local_gpu</option>
                      <option value="colab_live">colab_live</option>
                      <option value="dry_run">dry_run</option>
                    </select>
                    <div className="ds-row">
                      <button
                        type="button"
                        className="ds-btn"
                        style={{ minBlockSize: 32 }}
                        onClick={() => {
                          setFocusedCapsuleTemplateId(tpl.id);
                          setSubTab('capsules');
                        }}
                      >
                        <Package size={13} aria-hidden="true" />
                        <span>{t('冷启动胶囊', 'Capsule')}</span>
                      </button>
                      <button
                        type="button"
                        className="ds-btn ds-btn-lime"
                        style={{ minBlockSize: 32 }}
                        onClick={() => onAction('submit_task', { templateId: tpl.id, policy })}
                      >
                        <Rocket size={13} aria-hidden="true" />
                        <span>{t('执行', 'Submit')}</span>
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {subTab === 'deployments' && (
        <section className="ds-card ds-stack">
          <div className="ds-card-header">
            <h2 className="ds-card-title">{t('固化无服务器生产端点 (Deployments)', 'Serverless Production Deployments')}</h2>
            <form onSubmit={handleCreateDeployment} className="ds-row">
              <label htmlFor="new-dep-name" className="visually-hidden">{t('新部署名称', 'New deployment name')}</label>
              <input
                id="new-dep-name"
                className="ds-input"
                style={{ width: 160 }}
                value={newDepName}
                onChange={(e) => setNewDepName(e.target.value)}
                placeholder={t('端点名称...', 'Endpoint slug...')}
              />
              <select
                aria-label={t('部署模型', 'Model')}
                className="ds-select"
                style={{ width: 'auto', maxWidth: 220 }}
                value={newDepModel || models[0]?.id || ''}
                onChange={(e) => setNewDepModel(e.target.value)}
              >
                {models.map((m) => (
                  <option key={m.id} value={m.id}>{m.id}</option>
                ))}
              </select>
              <button type="submit" className="ds-btn ds-btn-lime" style={{ minBlockSize: 34 }} disabled={!newDepName.trim()}>
                <Plus size={13} aria-hidden="true" />
                <span>{t('创建部署', 'Deploy')}</span>
              </button>
            </form>
          </div>

          <div className="ds-stack">
            {deployments.map((dep) => (
              <div key={dep.id} className="ds-subcard ds-between">
                <div className="ds-stack" style={{ gap: 4, flex: '1 1 320px' }}>
                  <div className="ds-row">
                    <span style={{ fontWeight: 700 }}>{dep.name}</span>
                    <span className="ds-badge" data-tone={dep.status === 'active' ? 'ok' : dep.status === 'error' ? 'err' : 'warn'}>
                      {dep.status.toUpperCase()}
                    </span>
                    {dep.colabGpuTier && <span className="ds-badge" data-tone="lime">{dep.colabGpuTier}</span>}
                    {!!dep.estimatedVramGb && <span className="ds-badge">{dep.estimatedVramGb} GB</span>}
                    {dep.computePolicy && <span className="ds-badge ds-mono">{dep.computePolicy}</span>}
                  </div>
                  {dep.note && <p style={{ margin: 0, fontSize: 12, color: 'var(--text-2)' }}>{dep.note}</p>}
                  <span className="ds-mono ds-muted" style={{ fontSize: 11 }}>
                    {dep.slug || dep.id} · {dep.modelId} · 24h calls: {dep.invocations24h}
                    {dep.p95Ms ? ` · p95 ${dep.p95Ms}ms` : ''}
                  </span>
                </div>
                <div className="ds-row">
                  <button
                    type="button"
                    className="ds-btn"
                    onClick={() => onAction('run_deployment', { deploymentId: dep.id })}
                  >
                    <Zap size={13} aria-hidden="true" />
                    <span>{t('测试推理', 'Infer')}</span>
                  </button>
                  <button
                    type="button"
                    className="ds-btn ds-btn-danger"
                    onClick={() => onAction('delete_deployment', { deploymentId: dep.id })}
                  >
                    <Trash2 size={13} aria-hidden="true" />
                    <span>{t('删除', 'Delete')}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {subTab === 'capsules' && (
        <div className="ds-stack">
          <section className="ds-card ds-stack">
            <div className="ds-card-header">
              <h2 className="ds-card-title">
                <Box size={15} aria-hidden="true" />
                <span>{t('H3 / OBVPM 原子能力胶囊 (Director API Capsules)', 'H3 / OBVPM Atomic Director Capsules')}</span>
              </h2>
              <span className="ds-badge">{capsules.length}</span>
            </div>

            <div className="ds-grid-cards">
              {capsules.map((cap) => (
                <article key={cap.id} className="ds-subcard ds-stack" style={{ gap: 8 }}>
                  <div className="ds-between">
                    <strong>{cap.name}</strong>
                    <span className="ds-badge ds-mono">{cap.id}</span>
                  </div>
                  <div className="ds-row">
                    {cap.modality && <span className="ds-badge" data-tone="lime">{cap.modality.toUpperCase()}</span>}
                    {cap.backingTarget && <span className="ds-badge ds-mono">{cap.backingTarget}</span>}
                    <span className="ds-badge">v{cap.version}</span>
                  </div>
                  <p style={{ margin: 0, fontSize: 12, color: 'var(--text-2)' }}>{cap.description}</p>
                  {cap.parameters && cap.parameters.length > 0 && (
                    <div className="ds-chip-row">
                      {cap.parameters.slice(0, 6).map((p) => (
                        <span key={p} className="ds-badge ds-mono">{p}</span>
                      ))}
                    </div>
                  )}
                  <button
                    type="button"
                    className="ds-btn"
                    onClick={() => onAction('invoke_capsule', { capsuleId: cap.id })}
                  >
                    <Play size={13} aria-hidden="true" />
                    <span>{t('调用胶囊', 'Invoke')}</span>
                  </button>
                </article>
              ))}
            </div>
          </section>

          <ColdStartCapsuleCard
            coldStart={data?.coldStart}
            focusedTemplateId={focusedCapsuleTemplateId}
            onActivate={(templateId) => onAction('activate_capsule', { templateId })}
          />
        </div>
      )}
    </div>
  );
}
