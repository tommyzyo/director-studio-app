import { useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, Globe, KeyRound, PlugZap, Save, ShieldCheck } from 'lucide-react';
import type { SettingsData, StudioConnectionInfo, TabId } from '../types';
import { useI18n } from '../lib/i18n';
import type { LiveHttpConfig, StandaloneMode } from '../lib/transport';

interface SettingsViewProps {
  isMcpApp: boolean;
  connection: StudioConnectionInfo;
  settings: SettingsData | null;
  standaloneConfig: LiveHttpConfig;
  onSaveSettings: (next: Partial<SettingsData>) => Promise<void>;
  onSaveStandaloneConfig: (next: Partial<LiveHttpConfig>) => void;
  onTestLiveConnection: (baseUrl: string, apiKey: string) => Promise<{ ok: boolean; message: string }>;
  onOpenExternalUrl: (url: string) => void;
}

export function SettingsView({
  isMcpApp,
  connection,
  settings,
  standaloneConfig,
  onSaveSettings,
  onSaveStandaloneConfig,
  onTestLiveConnection,
  onOpenExternalUrl,
}: SettingsViewProps) {
  const { t } = useI18n();
  const [webBaseUrl, setWebBaseUrl] = useState(settings?.webBaseUrl || connection.webBaseUrl || '');
  const [autoRefreshSec, setAutoRefreshSec] = useState(settings?.autoRefreshSec ?? 15);
  const [defaultTab, setDefaultTab] = useState<TabId>(settings?.defaultTab ?? 'compute');

  const [mode, setMode] = useState<StandaloneMode>(standaloneConfig.mode);
  const [liveUrl, setLiveUrl] = useState(standaloneConfig.baseUrl);
  const [apiKey, setApiKey] = useState(standaloneConfig.apiKey);
  const [rememberLocal, setRememberLocal] = useState(standaloneConfig.rememberInLocalStorage);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    if (settings) {
      setWebBaseUrl(settings.webBaseUrl || connection.webBaseUrl || '');
      setAutoRefreshSec(settings.autoRefreshSec);
      setDefaultTab(settings.defaultTab);
    }
  }, [settings, connection.webBaseUrl]);

  const handleTest = async () => {
    setTesting(true);
    try {
      const res = await onTestLiveConnection(liveUrl, apiKey);
      setTestResult(res);
    } finally {
      setTesting(false);
    }
  };

  const handleApplyStandalone = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveStandaloneConfig({
      mode,
      baseUrl: liveUrl,
      apiKey,
      rememberInLocalStorage: rememberLocal,
    });
  };

  const handleSavePrefs = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSaveSettings({
      webBaseUrl: webBaseUrl.trim(),
      autoRefreshSec,
      defaultTab,
    });
  };

  const quickBase = (webBaseUrl || connection.webBaseUrl || '').replace(/\/+$/, '');
  const quickRoutes = [
    { path: '/gpu', label: t('GPU 竞技场', 'GPU Arena') },
    { path: '/timeline', label: t('时间线工作室', 'Timeline Studio') },
    { path: '/models', label: t('模型广场', 'Model Hub') },
    { path: '/my-assets', label: t('个人资产库', 'My Assets') },
  ];

  return (
    <div className="ds-stack">
      {/* Standalone Mode Switcher */}
      {!isMcpApp ? (
        <section className="ds-card ds-stack">
          <div className="ds-card-header">
            <h2 className="ds-card-title">
              <PlugZap size={15} aria-hidden="true" />
              <span>{t('独立网页连接模式 (GitHub Pages / Browser)', 'Standalone Connection Mode')}</span>
            </h2>
            <span className="ds-badge" data-tone={mode === 'live_http' ? 'ok' : 'lime'}>
              {mode === 'live_http' ? 'HTTPS Live' : 'Demo Sandbox'}
            </span>
          </div>

          <form onSubmit={handleApplyStandalone} className="ds-stack">
            <div className="ds-chip-row">
              <button
                type="button"
                className="ds-chip"
                aria-pressed={mode === 'demo'}
                onClick={() => setMode('demo')}
              >
                {t('在线 Demo 沙盒（无需后端）', 'Online Demo Sandbox')}
              </button>
              <button
                type="button"
                className="ds-chip"
                aria-pressed={mode === 'live_http'}
                onClick={() => setMode('live_http')}
              >
                {t('连接自托管 Director Studio (HTTPS Bearer)', 'Live HTTPS Bearer')}
              </button>
            </div>

            {mode === 'live_http' && (
              <div className="ds-stack">
                <div className="ds-field">
                  <label htmlFor="live-studio-url" className="ds-label">
                    {t('Director Studio HTTPS 地址', 'Director Studio HTTPS Base URL')}
                  </label>
                  <input
                    id="live-studio-url"
                    type="url"
                    className="ds-input"
                    value={liveUrl}
                    onChange={(e) => setLiveUrl(e.target.value)}
                    placeholder="https://your-studio.example.com"
                  />
                </div>

                <div className="ds-field">
                  <label htmlFor="live-api-key" className="ds-label">
                    <KeyRound size={12} aria-hidden="true" style={{ verticalAlign: 'middle', marginRight: 4 }} />
                    {t('Bearer API Key', 'Bearer API Key')}
                  </label>
                  <input
                    id="live-api-key"
                    type="password"
                    autoComplete="off"
                    className="ds-input ds-mono"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder={t('粘贴 Studio Bearer API Key...', 'Paste Studio Bearer API Key...')}
                  />
                </div>

                <label className="ds-row" style={{ cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={rememberLocal}
                    onChange={(e) => setRememberLocal(e.target.checked)}
                  />
                  <span className="ds-muted" style={{ fontSize: 12 }}>
                    {t('记住在此浏览器 (localStorage)，否则仅保存在当前标签页 sessionStorage', 'Remember in localStorage (default: sessionStorage only)')}
                  </span>
                </label>

                {testResult && (
                  <div className="ds-badge" data-tone={testResult.ok ? 'ok' : 'err'} style={{ alignSelf: 'flex-start' }}>
                    {testResult.message}
                  </div>
                )}

                <div className="ds-row">
                  <button type="button" className="ds-btn" onClick={handleTest} disabled={testing}>
                    <CheckCircle2 size={13} aria-hidden="true" />
                    <span>{testing ? t('测试中...', 'Testing...') : t('测试连通性', 'Test Connection')}</span>
                  </button>
                  <button type="submit" className="ds-btn ds-btn-lime" style={{ minBlockSize: 32 }}>
                    <Save size={13} aria-hidden="true" />
                    <span>{t('保存并切换模式', 'Apply Connection')}</span>
                  </button>
                </div>
              </div>
            )}

            {mode === 'demo' && (
              <div>
                <button type="submit" className="ds-btn ds-btn-lime" style={{ minBlockSize: 32 }}>
                  <span>{t('启用 Demo 沙盒', 'Use Demo Sandbox')}</span>
                </button>
              </div>
            )}
          </form>
        </section>
      ) : (
        <section className="ds-card ds-stack">
          <div className="ds-card-header">
            <h2 className="ds-card-title">
              <ShieldCheck size={15} aria-hidden="true" />
              <span>{t('MCP App 服务端桥接状态', 'MCP App Server Bridge')}</span>
            </h2>
            <span className="ds-badge" data-tone={connection.mode === 'demo' ? 'lime' : 'ok'}>
              {connection.label}
            </span>
          </div>
          <p className="ds-muted" style={{ margin: 0 }}>
            {t(
              '当前运行在 Antigravity 沙盒 iframe 中，所有算力与资产凭据均由本地 MCP Server 环境变量托管，不暴露到前端页面。',
              'Running inside Antigravity MCP App sandbox. Credentials stay strictly on the local MCP server process.',
            )}
          </p>
        </section>
      )}

      {/* Cockpit Preferences */}
      <section className="ds-card ds-stack">
        <div className="ds-card-header">
          <h2 className="ds-card-title">{t('面板偏好与自动刷新', 'Cockpit Preferences')}</h2>
        </div>

        <form onSubmit={handleSavePrefs} className="ds-stack">
          <div className="ds-grid-2">
            <div className="ds-field">
              <label htmlFor="pref-refresh" className="ds-label">{t('自动轮询间隔', 'Auto-Refresh Interval')}</label>
              <select
                id="pref-refresh"
                className="ds-select"
                value={autoRefreshSec}
                onChange={(e) => setAutoRefreshSec(Number(e.target.value))}
              >
                <option value={0}>{t('关闭自动刷新', 'Manual Only')}</option>
                <option value={5}>5s</option>
                <option value={15}>15s</option>
                <option value={30}>30s</option>
                <option value={60}>60s</option>
              </select>
            </div>

            <div className="ds-field">
              <label htmlFor="pref-tab" className="ds-label">{t('默认启动页签', 'Default Tab')}</label>
              <select
                id="pref-tab"
                className="ds-select"
                value={defaultTab}
                onChange={(e) => setDefaultTab(e.target.value as TabId)}
              >
                <option value="compute">{t('算力抢卡', 'Compute')}</option>
                <option value="requests">{t('队列成片', 'Requests')}</option>
                <option value="assets">{t('资产RefPacks', 'Assets')}</option>
                <option value="timeline">{t('时间线审片', 'Timeline')}</option>
                <option value="workflows">{t('模型工作流', 'Workflows')}</option>
              </select>
            </div>
          </div>

          <div className="ds-field">
            <label htmlFor="pref-web-url" className="ds-label">{t('网页工作台基准地址', 'Web Workbench Base URL')}</label>
            <input
              id="pref-web-url"
              type="url"
              className="ds-input"
              value={webBaseUrl}
              onChange={(e) => setWebBaseUrl(e.target.value)}
              placeholder="https://your-studio.example.com"
            />
          </div>

          <div>
            <button type="submit" className="ds-btn ds-btn-lime" style={{ minBlockSize: 34 }}>
              <Save size={13} aria-hidden="true" />
              <span>{t('保存偏好设置', 'Save Preferences')}</span>
            </button>
          </div>
        </form>
      </section>

      {/* Web Workbench Quick Links */}
      <section className="ds-card ds-stack">
        <div className="ds-card-header">
          <h2 className="ds-card-title">
            <Globe size={15} aria-hidden="true" />
            <span>{t('网页完整版直达入口', 'Web Workbench Quick Links')}</span>
          </h2>
        </div>
        <div className="ds-chip-row">
          {quickRoutes.map((route) => (
            <button
              key={route.path}
              type="button"
              className="ds-btn"
              disabled={!quickBase}
              onClick={() => onOpenExternalUrl(`${quickBase}${route.path}`)}
            >
              <ExternalLink size={13} aria-hidden="true" />
              <span>{route.label}</span>
              <span className="ds-mono ds-muted">{route.path}</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
