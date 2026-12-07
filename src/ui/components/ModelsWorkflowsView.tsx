import { useState } from 'react';
import { Box, Cpu, Play, Plus, Rocket, Trash2, Zap } from 'lucide-react';
import type { ExecutionPolicy, StudioModelItem, WorkflowsData } from '../types';
import { useI18n } from '../lib/i18n';

interface ModelsWorkflowsViewProps {
  data: WorkflowsData | null;
  onAction: (action: string, payload?: Record<string, unknown>) => Promise<void>;
}

type WorkflowSubTab = 'models' | 'templates' | 'deployments' | 'capsules';

export function ModelsWorkflowsView({ data, onAction }: ModelsWorkflowsViewProps) {
  const { t } = useI18n();
  const [subTab, setSubTab] = useState<WorkflowSubTab>('models');
  const [selectedModel, setSelectedModel] = useState<StudioModelItem | null>(null);
  const [paramValues, setParamValues] = useState<Record<string, string | number>>({});
  const [modelPolicy, setModelPolicy] = useState<ExecutionPolicy>('colab_live');
  const [templatePolicies, setTemplatePolicies] = useState<Record<string, ExecutionPolicy>>({});
  const [newDepName, setNewDepName] = useState('');
  const [newDepModel, setNewDepModel] = useState('');

  const models = data?.models ?? [];
  const templates = data?.templates ?? [];
  const deployments = data?.deployments ?? [];
  const capsules = data?.capsules ?? [];

  const activeModel = selectedModel || models[0] || null;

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
      modelId: newDepModel || models[0]?.id || 'wan22-obvpm-fast',
    });
    setNewDepName('');
  };

  return (
    <div className="ds-stack">
      <div className="ds-subtabs" role="tablist" aria-label={t('模型与工作流子视图', 'Models and Workflows Views')}>
        <button type="button" role="tab" aria-selected={subTab === 'models'} className="ds-subtab" onClick={() => setSubTab('models')}>
          {t('模型广场', 'Model Hub')} ({models.length})
        </button>
        <button type="button" role="tab" aria-selected={subTab === 'templates'} className="ds-subtab" onClick={() => setSubTab('templates')}>
          {t('工作流模板', 'Templates')} ({templates.length})
        </button>
        <button type="button" role="tab" aria-selected={subTab === 'deployments'} className="ds-subtab" onClick={() => setSubTab('deployments')}>
          {t('无服务器部署', 'Deployments')} ({deployments.length})
        </button>
        <button type="button" role="tab" aria-selected={subTab === 'capsules'} className="ds-subtab" onClick={() => setSubTab('capsules')}>
          Capsules ({capsules.length})
        </button>
      </div>

      {subTab === 'models' && (
        <div className="ds-grid-2">
          <section className="ds-card ds-stack">
            <div className="ds-card-header">
              <h2 className="ds-card-title">{t('可用模型目录', 'Studio Model Catalog')}</h2>
              <span className="ds-badge">{models.length}</span>
            </div>
            <div className="ds-stack">
              {models.map((m) => {
                const isSelected = activeModel?.id === m.id;
                return (
                  <article key={m.id} className="ds-subcard ds-stack" style={{ gap: 6, borderColor: isSelected ? 'var(--accent)' : undefined }}>
                    <div className="ds-between">
                      <strong>{m.name}</strong>
                      <span className="ds-badge" data-tone="lime">{m.category.toUpperCase()}</span>
                    </div>
                    <div className="ds-row">
                      <span className="ds-badge">{m.family}</span>
                      {m.vramRequiredGb && <span className="ds-badge">{m.vramRequiredGb} GB VRAM</span>}
                      <span className="ds-badge">{m.defaultBackend}</span>
                    </div>
                    <p style={{ margin: 0, color: 'var(--text-2)', fontSize: 12 }}>{m.description}</p>
                    <div>
                      <button type="button" className="ds-btn" onClick={() => openModelForm(m)}>
                        <Cpu size={13} aria-hidden="true" />
                        <span>{t('配置并运行', 'Configure & Run')}</span>
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>

          <section className="ds-card ds-stack">
            <div className="ds-card-header">
              <h2 className="ds-card-title">{t('模型参数运行台', 'Model Runner')}</h2>
              {activeModel && <span className="ds-badge ds-mono">{activeModel.id}</span>}
            </div>

            {activeModel ? (
              <form onSubmit={handleRunModel} className="ds-stack">
                <div className="ds-field">
                  <label htmlFor="model-policy" className="ds-label">{t('执行策略', 'Execution Policy')}</label>
                  <select
                    id="model-policy"
                    className="ds-select"
                    value={modelPolicy}
                    onChange={(e) => setModelPolicy(e.target.value as ExecutionPolicy)}
                  >
                    <option value="local_gpu">local_gpu (RX 7900 XTX)</option>
                    <option value="colab_live">colab_live (Colab G4/H100)</option>
                    <option value="dry_run">dry_run (Preflight Only)</option>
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
            <h2 className="ds-card-title">{t('工作流模板执行', 'Workflow Templates')}</h2>
            <span className="ds-badge">{templates.length}</span>
          </div>

          <div className="ds-grid-cards">
            {templates.map((tpl) => {
              const policy = templatePolicies[tpl.id] ?? tpl.defaultPolicy;
              return (
                <article key={tpl.id} className="ds-subcard ds-stack" style={{ gap: 8 }}>
                  <div className="ds-between">
                    <strong>{tpl.name}</strong>
                    <span className="ds-badge">{tpl.stepsCount} steps</span>
                  </div>
                  <span className="ds-badge" data-tone="info" style={{ alignSelf: 'flex-start' }}>{tpl.category}</span>
                  <p style={{ margin: 0, fontSize: 12, color: 'var(--text-2)' }}>{tpl.description}</p>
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
                    <button
                      type="button"
                      className="ds-btn ds-btn-lime"
                      style={{ minBlockSize: 32 }}
                      onClick={() => onAction('submit_task', { templateId: tpl.id, policy })}
                    >
                      <Rocket size={13} aria-hidden="true" />
                      <span>{t('执行工作流', 'Submit')}</span>
                    </button>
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
            <h2 className="ds-card-title">{t('无服务器推理端点', 'Serverless Deployments')}</h2>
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
                style={{ width: 'auto' }}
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
                <div className="ds-stack" style={{ gap: 4 }}>
                  <div className="ds-row">
                    <span className="ds-mono" style={{ fontWeight: 700 }}>{dep.name}</span>
                    <span className="ds-badge" data-tone={dep.status === 'active' ? 'ok' : dep.status === 'error' ? 'err' : 'warn'}>
                      {dep.status.toUpperCase()}
                    </span>
                    <span className="ds-badge">{dep.modelId}</span>
                  </div>
                  <span className="ds-mono ds-muted" style={{ fontSize: 11 }}>
                    {dep.endpoint} · 24h calls: {dep.invocations24h}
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
        <section className="ds-card ds-stack">
          <div className="ds-card-header">
            <h2 className="ds-card-title">
              <Box size={15} aria-hidden="true" />
              <span>{t('能力胶囊 Capsules', 'Director Capsules')}</span>
            </h2>
            <span className="ds-badge">{capsules.length}</span>
          </div>

          <div className="ds-grid-cards">
            {capsules.map((cap) => (
              <article key={cap.id} className="ds-subcard ds-stack" style={{ gap: 8 }}>
                <div className="ds-between">
                  <strong>{cap.name}</strong>
                  <span className="ds-badge">v{cap.version}</span>
                </div>
                <p style={{ margin: 0, fontSize: 12, color: 'var(--text-2)' }}>{cap.description}</p>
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
      )}
    </div>
  );
}
