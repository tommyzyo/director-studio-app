import {
  Cpu,
  ExternalLink,
  Film,
  FolderKanban,
  Languages,
  Layers,
  ListChecks,
  Moon,
  RefreshCw,
  Settings,
  Sun,
} from 'lucide-react';
import type { StudioConnectionInfo, TabId } from '../types';
import { useI18n } from '../lib/i18n';

interface TopNavBarProps {
  activeTab: TabId;
  onTabChange: (tab: TabId) => void;
  connection: StudioConnectionInfo;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onRefresh: () => void;
  refreshing: boolean;
  onOpenWeb: () => void;
}

export function TopNavBar({
  activeTab,
  onTabChange,
  connection,
  theme,
  onToggleTheme,
  onRefresh,
  refreshing,
  onOpenWeb,
}: TopNavBarProps) {
  const { locale, toggleLocale, t } = useI18n();

  const tabs: Array<{ id: TabId; zh: string; en: string; icon: typeof Cpu }> = [
    { id: 'compute', zh: '算力抢卡', en: 'Compute', icon: Cpu },
    { id: 'requests', zh: '队列成片', en: 'Requests', icon: ListChecks },
    { id: 'assets', zh: '资产RefPacks', en: 'Assets', icon: FolderKanban },
    { id: 'timeline', zh: '时间线审片', en: 'Timeline', icon: Film },
    { id: 'workflows', zh: '模型工作流', en: 'Workflows', icon: Layers },
    { id: 'settings', zh: '设置', en: 'Settings', icon: Settings },
  ];

  const connText =
    connection.label ||
    (connection.mode === 'colab'
      ? 'Colab Cloud'
      : connection.mode === 'comfyui'
        ? 'ComfyUI Node'
        : connection.mode === 'ssh'
          ? 'Studio SSH'
          : connection.mode === 'http'
            ? 'Studio HTTPS'
            : 'Demo Sandbox');

  return (
    <header className="ds-header">
      <div className="ds-header-top">
        <div className="ds-brand">
          <div className="ds-brand-mark" aria-hidden="true">
            <svg viewBox="0 0 128 128" width="24" height="24" aria-hidden="true">
              <rect x="4" y="4" width="120" height="120" rx="28" fill="#09090b" />
              <g transform="translate(18, 20)">
                <path d="M6 16 L86 4 L88 18 L8 30 Z" fill="#d2ff00" />
                <rect x="6" y="30" width="80" height="58" rx="10" fill="#14151b" stroke="#d2ff00" strokeWidth="4" />
                <circle cx="46" cy="59" r="16" fill="none" stroke="#d2ff00" strokeWidth="4" />
                <circle cx="46" cy="59" r="5" fill="#d2ff00" />
              </g>
            </svg>
          </div>
          <h1 className="ds-brand-title">Director Studio</h1>
          <span className="ds-conn-pill" data-mode={connection.mode} title={connection.endpoint || connText}>
            <span className="ds-dot" aria-hidden="true" />
            {connText}
          </span>
        </div>

        <div className="ds-header-actions">
          <button
            type="button"
            className="ds-btn ds-btn-icon"
            onClick={onRefresh}
            disabled={refreshing}
            aria-label={t('刷新数据', 'Refresh')}
          >
            <RefreshCw size={14} className={refreshing ? 'ds-spin' : undefined} aria-hidden="true" />
            <span>{t('刷新', 'Sync')}</span>
          </button>

          <button
            type="button"
            className="ds-btn ds-btn-icon"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? t('切换到浅色模式', 'Switch to light mode') : t('切换到深色模式', 'Switch to dark mode')}
          >
            {theme === 'dark' ? <Sun size={14} aria-hidden="true" /> : <Moon size={14} aria-hidden="true" />}
          </button>

          <button
            type="button"
            className="ds-btn ds-btn-icon"
            onClick={toggleLocale}
            aria-label={t('切换语言', 'Switch language')}
          >
            <Languages size={14} aria-hidden="true" />
            <span>{locale === 'zh' ? 'EN' : '中文'}</span>
          </button>

          <button
            type="button"
            className="ds-btn"
            onClick={onOpenWeb}
            disabled={!connection.webBaseUrl}
          >
            <ExternalLink size={13} aria-hidden="true" />
            <span>{t('网页完整版', 'Web App')}</span>
          </button>
        </div>
      </div>

      <nav className="ds-tabs" aria-label={t('主导航', 'Primary')}>
        <div className="ds-row" role="tablist" aria-label={t('工作区视图', 'Studio Views')} style={{ flexWrap: 'nowrap', gap: 4 }}>
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                id={`tab-${tab.id}`}
                aria-selected={selected}
                aria-controls={`panel-${tab.id}`}
                className="ds-tab-btn"
                onClick={() => onTabChange(tab.id)}
              >
                <Icon size={14} aria-hidden="true" />
                <span>{t(tab.zh, tab.en)}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </header>
  );
}
