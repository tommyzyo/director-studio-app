import { useCallback, useEffect, useRef, useState } from 'react';
import { I18nProvider, useI18n } from './lib/i18n';
import {
  transport,
  type AssetsData,
  type ComputeData,
  type OverviewData,
  type RequestsData,
  type SettingsData,
  type TimelineData,
  type TransportState,
  type WorkflowsData,
} from './lib/transport';
import type { StudioConnectionInfo, TabId } from './types';
import { TopNavBar } from './components/TopNavBar';
import { ComputeView } from './components/ComputeView';
import { RequestsView } from './components/RequestsView';
import { AssetsRefPacksView } from './components/AssetsRefPacksView';
import { TimelineReviewView } from './components/TimelineReviewView';
import { ModelsWorkflowsView } from './components/ModelsWorkflowsView';
import { SettingsView } from './components/SettingsView';

interface ToastState {
  id: number;
  message: string;
  tone: 'ok' | 'err';
}

function readInitialTheme(): 'dark' | 'light' {
  if (typeof document !== 'undefined') {
    const attr = document.documentElement.getAttribute('data-theme');
    if (attr === 'light' || attr === 'dark') return attr;
  }
  return 'dark';
}

function applyThemeToDocument(theme: 'dark' | 'light', persist: boolean): void {
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('data-theme', theme);
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) {
    meta.setAttribute('content', theme);
  }
  if (persist) {
    try {
      window.localStorage.setItem('ds-ui-theme', theme);
    } catch {
      // Ignore storage restrictions
    }
  }
}

function StudioCockpit() {
  const { t } = useI18n();
  const [tState, setTState] = useState<TransportState>(() => transport.getState());
  const [activeTab, setActiveTab] = useState<TabId>('compute');
  const [theme, setTheme] = useState<'dark' | 'light'>(readInitialTheme);
  const [refreshing, setRefreshing] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [compute, setCompute] = useState<ComputeData | null>(null);
  const [requests, setRequests] = useState<RequestsData | null>(null);
  const [assets, setAssets] = useState<AssetsData | null>(null);
  const [timeline, setTimeline] = useState<TimelineData | null>(null);
  const [workflows, setWorkflows] = useState<WorkflowsData | null>(null);
  const [settings, setSettings] = useState<SettingsData | null>(null);

  const appliedLaunchRef = useRef<string | undefined>(undefined);
  const appliedDefaultTabRef = useRef(false);

  const showToast = useCallback((message: string, tone: 'ok' | 'err' = 'ok') => {
    const id = Date.now();
    setToast({ id, message, tone });
    window.setTimeout(() => {
      setToast((curr) => (curr?.id === id ? null : curr));
    }, 3400);
  }, []);

  useEffect(() => {
    const unsub = transport.subscribe((next) => {
      setTState(next);
      if (next.hostTheme) {
        setTheme(next.hostTheme);
      }
      if (next.launch.initialTab && appliedLaunchRef.current !== next.launch.initialTab) {
        appliedLaunchRef.current = next.launch.initialTab;
        setActiveTab(next.launch.initialTab);
      }
    });
    void transport.init();
    return unsub;
  }, []);

  const loadSettingsAndOverview = useCallback(async () => {
    try {
      const [ov, st] = await Promise.all([
        transport.callTool<OverviewData>('app_studio_overview'),
        transport.callTool<SettingsData>('app_studio_settings', { action: 'get' }),
      ]);
      setOverview(ov);
      setSettings(st);
      if (!appliedDefaultTabRef.current && !tState.launch.initialTab && st.defaultTab) {
        appliedDefaultTabRef.current = true;
        setActiveTab(st.defaultTab);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('初始化状态失败', 'Failed to load overview'), 'err');
    }
  }, [showToast, t, tState.launch.initialTab]);

  const loadTab = useCallback(
    async (tab: TabId, force = false) => {
      setRefreshing(true);
      try {
        const ovPromise = transport.callTool<OverviewData>('app_studio_overview').then(setOverview);
        if (tab === 'compute') {
          const [comp] = await Promise.all([
            transport.callTool<ComputeData>('app_studio_compute', { force }),
            ovPromise,
          ]);
          setCompute(comp);
        } else if (tab === 'requests') {
          const [reqs] = await Promise.all([
            transport.callTool<RequestsData>('app_studio_requests', { action: 'list' }),
            ovPromise,
          ]);
          setRequests(reqs);
        } else if (tab === 'assets') {
          const [ass] = await Promise.all([
            transport.callTool<AssetsData>('app_studio_assets', { action: 'list' }),
            ovPromise,
          ]);
          setAssets(ass);
        } else if (tab === 'timeline') {
          const [tl] = await Promise.all([
            transport.callTool<TimelineData>('app_studio_timeline', { action: 'list' }),
            ovPromise,
          ]);
          setTimeline(tl);
        } else if (tab === 'workflows') {
          const [wf] = await Promise.all([
            transport.callTool<WorkflowsData>('app_studio_workflows', { action: 'list' }),
            ovPromise,
          ]);
          setWorkflows(wf);
        } else if (tab === 'settings') {
          const [st] = await Promise.all([
            transport.callTool<SettingsData>('app_studio_settings', { action: 'get' }),
            ovPromise,
          ]);
          setSettings(st);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : t('数据加载失败', 'Load failed'), 'err');
      } finally {
        setRefreshing(false);
      }
    },
    [showToast, t],
  );

  useEffect(() => {
    void loadSettingsAndOverview();
  }, [loadSettingsAndOverview]);

  useEffect(() => {
    void loadTab(activeTab, false);
  }, [activeTab, loadTab, tState.standaloneConfig.mode, tState.standaloneConfig.baseUrl]);

  useEffect(() => {
    const intervalSec = settings?.autoRefreshSec ?? 15;
    if (!intervalSec || intervalSec <= 0) return;
    const timer = window.setInterval(() => {
      void loadTab(activeTab, false);
    }, intervalSec * 1000);
    return () => window.clearInterval(timer);
  }, [activeTab, loadTab, settings?.autoRefreshSec]);

  const handleToggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    applyThemeToDocument(next, !tState.isMcpApp);
  };

  const connection: StudioConnectionInfo =
    compute?.connection ||
    overview?.connection || {
      mode: tState.standaloneConfig.mode === 'live_http' ? 'http' : 'demo',
      label: tState.standaloneConfig.mode === 'live_http' ? 'HTTPS Live' : 'Demo Sandbox',
      webBaseUrl: settings?.webBaseUrl || tState.standaloneConfig.baseUrl || undefined,
    };

  const handleOpenExternalUrl = async (url: string) => {
    const res = await transport.openExternalLink(url);
    if (!res.ok) {
      showToast(res.error || t('无法打开外部链接', 'Failed to open link'), 'err');
    }
  };

  const handleComputeAction = async (action: string, payload: Record<string, unknown> = {}) => {
    const busyKey = payload.raceId ? `${action}:${String(payload.raceId)}` : action;
    setBusyAction(busyKey);
    try {
      const res = await transport.callTool<{ compute?: ComputeData; message?: string }>(
        'app_studio_compute_action',
        { action, ...payload },
      );
      if (res.compute) {
        setCompute(res.compute);
        if (res.compute.coldStart) {
          setWorkflows((prev) => (prev ? { ...prev, coldStart: res.compute!.coldStart } : prev));
        }
      } else {
        await loadTab('compute', true);
      }
      const ov = await transport.callTool<OverviewData>('app_studio_overview');
      setOverview(ov);
      showToast(res.message || t(`已执行 ${action}`, `Executed ${action}`));
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('操作失败', 'Action failed'), 'err');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCancelRequest = async (id: string) => {
    try {
      const res = await transport.callTool<RequestsData>('app_studio_requests', { action: 'cancel', id });
      setRequests(res);
      showToast(t(`已取消 ${id}`, `Cancelled ${id}`));
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('取消失败', 'Cancel failed'), 'err');
    }
  };

  const handleAssetAction = async (action: string, payload: Record<string, unknown> = {}) => {
    try {
      const res = await transport.callTool<AssetsData>('app_studio_assets', { action, ...payload });
      setAssets(res);
      showToast(t(`资产操作 ${action} 完成`, `Asset action ${action} done`));
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('资产操作失败', 'Asset action failed'), 'err');
    }
  };

  const handleTimelineAction = async (action: string, payload: Record<string, unknown> = {}) => {
    try {
      const res = await transport.callTool<TimelineData>('app_studio_timeline', { action, ...payload });
      setTimeline(res);
      showToast(t(`时间线操作 ${action} 完成`, `Timeline ${action} completed`));
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('时间线操作失败', 'Timeline action failed'), 'err');
    }
  };

  const handleWorkflowAction = async (action: string, payload: Record<string, unknown> = {}) => {
    try {
      const res = await transport.callTool<WorkflowsData>('app_studio_workflows', { action, ...payload });
      setWorkflows(res);
      if (res.coldStart) {
        setCompute((prev) => (prev ? { ...prev, coldStart: res.coldStart } : prev));
      }
      showToast(t(`已提交 ${action}`, `Submitted ${action}`));
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('执行失败', 'Execution failed'), 'err');
    }
  };

  const handleSendAgentMessage = async (text: string) => {
    const res = await transport.sendAgentMessage(text);
    if (res.ok) {
      showToast(t('已发送给当前 Agent', 'Sent to current Agent'));
    } else {
      showToast(res.error || t('当前视图不支持直接发消息', 'Agent messaging unavailable'), 'err');
    }
  };

  const handleUpdateAgentContext = async (text: string) => {
    const res = await transport.updateAgentContext(text);
    if (res.ok) {
      showToast(t('已附加到 Agent 上下文', 'Attached to Agent context'));
    } else {
      showToast(res.error || t('当前视图不支持附加上下文', 'Model context unavailable'), 'err');
    }
  };

  return (
    <div className="ds-shell">
      <TopNavBar
        activeTab={activeTab}
        onTabChange={setActiveTab}
        connection={connection}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        onRefresh={() => void loadTab(activeTab, true)}
        refreshing={refreshing}
        onOpenWeb={() => {
          if (connection.webBaseUrl) {
            void handleOpenExternalUrl(connection.webBaseUrl);
          }
        }}
      />

      <main id="main-content" className="ds-main" role="tabpanel" aria-labelledby={`tab-${activeTab}`}>
        {activeTab === 'compute' && (
          <ComputeView
            overview={overview}
            compute={compute}
            busyAction={busyAction}
            onAction={handleComputeAction}
            onOpenUrl={(url) => void handleOpenExternalUrl(url)}
          />
        )}

        {activeTab === 'requests' && (
          <RequestsView
            data={requests}
            capabilities={tState.capabilities}
            focusId={tState.launch.focusId}
            onCancel={handleCancelRequest}
            onSendAgentMessage={handleSendAgentMessage}
            onUpdateAgentContext={handleUpdateAgentContext}
          />
        )}

        {activeTab === 'assets' && (
          <AssetsRefPacksView
            data={assets}
            capabilities={tState.capabilities}
            onAction={handleAssetAction}
            onPreviewMedia={(urlOrPath) =>
              transport.callTool('app_studio_media_preview', { urlOrPath })
            }
            onAttachSelectedToAgent={async (summary) => {
              if (tState.capabilities.updateModelContext) {
                await handleUpdateAgentContext(summary);
              } else {
                await handleSendAgentMessage(summary);
              }
            }}
          />
        )}

        {activeTab === 'timeline' && (
          <TimelineReviewView
            data={timeline}
            capabilities={tState.capabilities}
            onAction={handleTimelineAction}
            onSendAgentMessage={handleSendAgentMessage}
          />
        )}

        {activeTab === 'workflows' && (
          <ModelsWorkflowsView data={workflows} onAction={handleWorkflowAction} />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            isMcpApp={tState.isMcpApp}
            connection={connection}
            settings={settings}
            standaloneConfig={tState.standaloneConfig}
            onSaveSettings={async (next) => {
              const saved = await transport.callTool<SettingsData>('app_studio_settings', {
                action: 'save',
                ...next,
              });
              setSettings(saved);
              showToast(t('设置已保存', 'Settings saved'));
            }}
            onSaveStandaloneConfig={(next) => {
              transport.setStandaloneConfig(next);
              showToast(t('连接配置已更新', 'Connection updated'));
            }}
            onTestLiveConnection={(baseUrl, apiKey) => transport.testLiveConnection(baseUrl, apiKey)}
            onOpenExternalUrl={(url) => void handleOpenExternalUrl(url)}
          />
        )}
      </main>

      {toast && (
        <div className="ds-toast" data-tone={toast.tone} role="status" aria-live="polite">
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  );
}

export function App() {
  return (
    <I18nProvider>
      <StudioCockpit />
    </I18nProvider>
  );
}

export default App;
