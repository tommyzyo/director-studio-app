import { useEffect, useState } from 'react';
import { CheckCircle2, Film, Image as ImageIcon, Layers, Maximize2, Mic, Music, Package, Sparkles } from 'lucide-react';
import type { ColdStartState } from '../types';
import { useI18n } from '../lib/i18n';

interface ColdStartCapsuleCardProps {
  coldStart?: ColdStartState | null;
  focusedTemplateId?: string | null;
  busy?: boolean;
  onActivate: (templateId: string) => Promise<void>;
}

function pillarBadge(
  pillar: string | undefined,
  t: (zh: string, en: string) => string,
): { label: string; tone?: 'lime' | 'info' | 'ok' | 'warn' } {
  switch (pillar) {
    case 'video':
      return { label: t('视频 OBVPM v5', 'VIDEO OBVPM'), tone: 'lime' };
    case 'image':
      return { label: t('生图 H3 Image', 'IMAGE H3'), tone: 'info' };
    case 'tts':
      return { label: t('配音 VoxCPM2', 'TTS VOXCPM2'), tone: 'ok' };
    case 'music':
      return { label: t('配乐 ACE 1.5', 'MUSIC ACE 1.5'), tone: 'warn' };
    case 'upscale':
      return { label: t('末端超分 RTX VSR', 'RTX VSR 2× ULTRA'), tone: 'lime' };
    case 'shared':
      return { label: t('视频+生图共用', 'SHARED VLM'), tone: 'lime' };
    default:
      return { label: t('通用组件', 'CORE') };
  }
}

export function ColdStartCapsuleCard({
  coldStart,
  focusedTemplateId,
  busy = false,
  onActivate,
}: ColdStartCapsuleCardProps) {
  const { t } = useI18n();
  const capsules = coldStart?.capsules ?? [];
  const isSingleUnified = capsules.length <= 1;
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
    currentCapsule &&
      (isSingleUnified || coldStart?.activeTemplateId === currentCapsule.templateId),
  );

  return (
    <section className="ds-card ds-stack">
      <div className="ds-card-header">
        <div className="ds-row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <h2 className="ds-card-title">
            <Package size={15} aria-hidden="true" />
            <span>
              {t(
                '统一全栈制片冷启动胶囊 (唯一标准配置)',
                'Unified All-in-One Production Cold-Start Capsule',
              )}
            </span>
          </h2>
          {currentCapsule && (
            <span className="ds-badge" data-tone="lime">
              {t('底座包', 'Capsule')}: {currentCapsule.baseArchiveName}
            </span>
          )}
          {isActiveCapsule && (
            <span className="ds-badge" data-tone="ok">
              <CheckCircle2 size={11} aria-hidden="true" />
              <span>{t('默认已固化激活', 'UNIFIED DEFAULT')}</span>
            </span>
          )}
        </div>

        <div className="ds-row" style={{ justifyContent: 'flex-end' }}>
          {!isSingleUnified && (
            <>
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
                    {cap.templateName}
                  </option>
                ))}
              </select>
            </>
          )}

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
                  ? t('校验同步中...', 'Syncing...')
                  : t('校验并同步统一胶囊', 'Verify Unified Capsule')}
              </span>
            </button>
          )}
        </div>
      </div>

      {!currentCapsule ? (
        <p className="ds-muted">{t('暂无冷启动胶囊数据。', 'No cold-start capsule metadata available.')}</p>
      ) : (
        <>
          <div className="ds-grid-2" style={{ gap: 8 }}>
            <div className="ds-subcard ds-row" style={{ gap: 8, fontSize: 12 }}>
              <Film size={15} aria-hidden="true" />
              <span>
                <strong>{t('① 视频制片 (OBVPM v5)', '1. Video (OBVPM v5)')}</strong>:{' '}
                {t(
                  'Hybrid B25-49 + SweetsmileV2 9步 ManualSigmas + Sol-Attn + 角色/声纹/3D灰盒运镜包 + Detail-v1 2× 真 2K 直解',
                  'Hybrid B25-49 + SweetsmileV2 9-Step + Sol-Attn + RefPacks + 2× Detail-v1 True 2K',
                )}
              </span>
            </div>
            <div className="ds-subcard ds-row" style={{ gap: 8, fontSize: 12 }}>
              <ImageIcon size={15} aria-hidden="true" />
              <span>
                <strong>{t('② 生图与首帧 (H3 Image)', '2. Image (H3 Image)')}</strong>:{' '}
                {t(
                  '4MP (2560×1440) 场景空镜/定妆 T2I + Master Reframe 多图重取景防穿帮首帧 (含 Qwen3.5-9B PE)',
                  '4MP Scene/Character T2I + Multi-Ref Master Reframe Edit (Qwen3.5-9B PE)',
                )}
              </span>
            </div>
            <div className="ds-subcard ds-row" style={{ gap: 8, fontSize: 12 }}>
              <Mic size={15} aria-hidden="true" />
              <span>
                <strong>{t('③ 角色配音 (VoxCPM2 TTS)', '3. Voice / TTS (VoxCPM2)')}</strong>:{' '}
                {t(
                  '48kHz 文本捏声线 (voice_design)、零样本声线克隆 (ultimate) 与情绪控制干声，直供 audio 声纹包',
                  '48kHz Voice Design, Zero-Shot Ultimate Clone & Controllable Speech',
                )}
              </span>
            </div>
            <div className="ds-subcard ds-row" style={{ gap: 8, fontSize: 12 }}>
              <Music size={15} aria-hidden="true" />
              <span>
                <strong>{t('④ 原创配乐 (ACE-Step 1.5)', '4. Score / BGM (ACE-Step 1.5)')}</strong>:{' '}
                {t(
                  '8 步极速生成场次情绪器乐配乐 ([instrumental]) 与人声主题曲，支持 BPM 与调式控制',
                  '8-Step Film Underscore & Vocal Song Synthesis with BPM/Key Control',
                )}
              </span>
            </div>
            <div className="ds-subcard ds-row" style={{ gap: 8, fontSize: 12, gridColumn: '1 / -1' }}>
              <Maximize2 size={15} aria-hidden="true" />
              <span>
                <strong>{t('⑤ 末端原子放大 (NVIDIA RTX VSR 1.8.3)', '5. Terminal Upscale (NVIDIA RTX VSR)')}</strong>:{' '}
                {t(
                  '默认免 ComfyUI 独立流式运行 (nvvfx.VideoSuperRes · scale 2× · ULTRA / HIGHBITRATE_ULTRA + 硬件 NVENC + 原声无损直通，30~165+ FPS 升格 2K/4K/5K 零幻觉)',
                  'Standalone Streaming nvvfx.VideoSuperRes (scale 2× ULTRA / HIGHBITRATE_ULTRA) + Hardware NVENC + Lossless Audio Passthrough',
                )}
              </span>
            </div>
          </div>

          <div className="ds-row">
            <span className="ds-badge" data-tone="lime">
              {t('目标主力运行时: Colab CUDA G4 / H100 / A100', 'Runtime: Colab CUDA G4 / H100 / A100')}
            </span>
            <span className="ds-badge">
              {t('预估冷启动耗时', 'Est. Cold-Start')}: ~{currentCapsule.bootSec}s
            </span>
            <span className="ds-badge">
              {t('去重后总权重', 'Deduplicated Weights')}: {currentCapsule.models.length} {t('项', 'files')} ({currentCapsule.weightGb.toFixed(1)} GB)
            </span>
            {currentCapsule.preloadProfile && (
              <span className="ds-badge ds-mono">profile: {currentCapsule.preloadProfile}</span>
            )}
          </div>

          <div
            tabIndex={0}
            role="region"
            aria-label={t('统一冷启动胶囊模型清单', 'Unified Cold-Start Model Manifest')}
            className="ds-table-wrap"
          >
            <table className="ds-table">
              <thead>
                <tr>
                  <th>{t('所属工作流', 'Workflow Pillar')}</th>
                  <th>{t('类型', 'Role')}</th>
                  <th>{t('权重文件', 'Weight File')}</th>
                  <th>{t('节点 / 用途', 'Loader & Purpose')}</th>
                  <th>{t('状态', 'Status')}</th>
                </tr>
              </thead>
              <tbody>
                {currentCapsule.models.map((m) => {
                  const pb = pillarBadge(m.pillar, t);
                  return (
                    <tr key={`${m.role}-${m.filename}-${m.classType}`}>
                      <td>
                        <span className="ds-badge" data-tone={pb.tone}>
                          {pb.label}
                        </span>
                      </td>
                      <td>
                        <span className="ds-badge">{m.role.toUpperCase()}</span>
                      </td>
                      <td className="ds-mono" style={{ fontSize: 11.5, wordBreak: 'break-all' }}>
                        {m.filename}
                      </td>
                      <td className="ds-mono ds-muted" style={{ fontSize: 11.5, wordBreak: 'break-all' }}>
                        {m.classType}
                      </td>
                      <td>
                        <span className="ds-badge" data-tone={m.inManifest ? 'ok' : 'warn'}>
                          {m.inManifest ? t('胶囊标配', 'INCLUDED') : t('按需拉取', 'FETCH')}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {currentCapsule.customNodeClasses.length > 0 && (
            <div className="ds-subcard ds-stack" style={{ gap: 6 }}>
              <div className="ds-row">
                <Layers size={13} aria-hidden="true" />
                <span className="ds-label">
                  {t('统一胶囊内置核心节点集', 'Built-in Custom Node Suite')} ({currentCapsule.customNodeClasses.length})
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
