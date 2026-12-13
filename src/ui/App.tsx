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
import type { BackendsRegistryResponse, StudioConnectionInfo, TabId } from './types';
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
  // Per-slice request sequence: a poll that started before a mutation must not overwrite newer state.
  const loadSeqRef = useRef<Record<string, number>>({});
  const inFlightRef = useRef(0);
  const [timelineProjectId, setTimelineProjectId] = useState<string | undefined>(undefined);
  const timelineProjectRef = useRef<string | undefined>(undefined);
  timelineProjectRef.current = timelineProjectId;

  const nextSeq = (slice: string) => {
    const n = (loadSeqRef.current[slice] ?? 0) + 1;
    loadSeqRef.current[slice] = n;
    return n;
  };
  const isLatest = (slice: string, seq: number) => loadSeqRef.current[slice] === seq;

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
      // Read launch state at resolve time (not the render-time closure): the host's tool-input may
      // have arrived while these calls were in flight.
      const launchTab = transport.getState().launch.initialTab ?? appliedLaunchRef.current;
      if (!appliedDefaultTabRef.current && !launchTab && st.defaultTab) {
        appliedDefaultTabRef.current = true;
        setActiveTab(st.defaultTab);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('初始化状态失败', 'Failed to load overview'), 'err');
    }
  }, [showToast, t]);

  const loadTab = useCallback(
    async (tab: TabId, force = false, silent = false) => {
      if (!silent) {
        inFlightRef.current += 1;
        setRefreshing(true);
      }
      const seq = nextSeq(tab);
      const ovSeq = nextSeq('overview');
      try {
        const ovPromise = transport
          .callTool<OverviewData>('app_studio_overview')
          .then((ov) => {
            if (isLatest('overview', ovSeq)) setOverview(ov);
          });
        if (tab === 'compute') {
          const [comp] = await Promise.all([
            transport.callTool<ComputeData>('app_studio_compute', { force }),
            ovPromise,
          ]);
          if (isLatest(tab, seq)) setCompute(comp);
        } else if (tab === 'requests') {
          const [reqs] = await Promise.all([
            transport.callTool<RequestsData>('app_studio_requests', { action: 'list' }),
            ovPromise,
          ]);
          if (isLatest(tab, seq)) setRequests(reqs);
        } else if (tab === 'assets') {
          const [ass] = await Promise.all([
            transport.callTool<AssetsData>('app_studio_assets', { action: 'list' }),
            ovPromise,
          ]);
          if (isLatest(tab, seq)) setAssets(ass);
        } else if (tab === 'timeline') {
          const projectId = timelineProjectRef.current;
          const [tl] = await Promise.all([
            transport.callTool<TimelineData>('app_studio_timeline', {
              action: 'list',
              ...(projectId ? { projectId } : {}),
            }),
            ovPromise,
          ]);
          if (isLatest(tab, seq)) setTimeline(tl);
        } else if (tab === 'workflows') {
          const [wf] = await Promise.all([
            transport.callTool<WorkflowsData>('app_studio_workflows', { action: 'list' }),
            ovPromise,
          ]);
          if (isLatest(tab, seq)) setWorkflows(wf);
        } else if (tab === 'settings') {
          const [st] = await Promise.all([
            transport.callTool<SettingsData>('app_studio_settings', { action: 'get' }),
            ovPromise,
          ]);
          if (isLatest(tab, seq)) setSettings(st);
        }
      } catch (err) {
        if (!silent && isLatest(tab, seq)) {
          showToast(err instanceof Error ? err.message : t('数据加载失败', 'Load failed'), 'err');
        }
      } finally {
        if (!silent) {
          inFlightRef.current = Math.max(0, inFlightRef.current - 1);
          if (inFlightRef.current === 0) setRefreshing(false);
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [showToast, t],
  );

  useEffect(() => {
    void loadSettingsAndOverview();
  }, [loadSettingsAndOverview]);

  useEffect(() => {
    void loadTab(activeTab, false, false);
  }, [activeTab, loadTab, tState.standaloneConfig.mode, tState.standaloneConfig.baseUrl]);

  const hasActiveLiveWork = Boolean(
    (activeTab === 'compute' &&
      (compute?.colab.races.some(
        (r) =>
          r.status === 'racing' ||
          r.postBootStage === 'mounting_drive' ||
          r.postBootStage === 'booting_comfy',
      ) ||
        compute?.colab.runtimes.some(
          (rt) => rt.driveStatus === 'mounting' || rt.comfyStatus === 'booting',
        ))) ||
      (activeTab === 'requests' &&
        (requests?.requests.some((r) => r.status === 'running' || r.status === 'queued') ||
          requests?.tasks.some((tk) => tk.status === 'running' || tk.status === 'queued'))),
  );

  useEffect(() => {
    const idleSec = settings?.autoRefreshSec ?? 15;
    const pollMs = hasActiveLiveWork ? 1500 : idleSec > 0 ? idleSec * 1000 : 0;
    if (!pollMs) return;

    let cancelled = false;
    let timerId: number | undefined;

    const scheduleNext = () => {
      if (cancelled) return;
      timerId = window.setTimeout(async () => {
        if (cancelled) return;
        if (typeof document === 'undefined' || !document.hidden) {
          await loadTab(activeTab, false, true);
        }
        scheduleNext();
      }, pollMs);
    };

    scheduleNext();
    return () => {
      cancelled = true;
      if (timerId !== undefined) window.clearTimeout(timerId);
    };
  }, [activeTab, hasActiveLiveWork, loadTab, settings?.autoRefreshSec]);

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

  const handleOpenResource = async (target: { id?: string; url?: string; localPath?: string; label?: string }) => {
    const res = await transport.openResource(target);
    if (!res.ok) {
      showToast(res.error || t('无法打开该资源', 'Failed to open resource'), 'err');
      return;
    }
    const isDrive = (target.url || res.openedTarget || '').includes('drive.google.com');
    showToast(
      isDrive
        ? t(`已在浏览器打开 Google Drive 云端文件${target.label ? `: ${target.label}` : ''}`, `Opened in Google Drive${target.label ? `: ${target.label}` : ''}`)
        : t(`已打开本地资源${target.label ? `: ${target.label}` : ''}`, `Opened local file${target.label ? `: ${target.label}` : ''}`),
    );
  };

  const handleComputeAction = async (
    action: string,
    payload: Record<string, unknown> = {},
  ): Promise<Record<string, unknown> | void> => {
    const busyKey = payload.raceId ? `${action}:${String(payload.raceId)}` : action;
    setBusyAction(busyKey);
    try {
      const res = await transport.callTool<{ compute?: ComputeData; message?: string } & Record<string, unknown>>(
        'app_studio_compute_action',
        { action, ...payload },
      );
      if (res.compute) {
        nextSeq('compute');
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
      return res;
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('操作失败', 'Action failed'), 'err');
    } finally {
      setBusyAction(null);
    }
  };

  const handleBackendAction = async (
    action: string,
    payload: Record<string, unknown> = {},
  ): Promise<BackendsRegistryResponse | void> => {
    setBusyAction(`backend:${action}`);
    try {
      const res = await transport.callTool<BackendsRegistryResponse>('app_studio_backends', {
        action,
        ...payload,
      });
      if (res.backends || res.routingPolicy) {
        setSettings((prev) =>
          prev
            ? {
                ...prev,
                routingPolicy: res.routingPolicy ?? prev.routingPolicy,
                pinnedBackendId: res.pinnedBackendId !== undefined ? res.pinnedBackendId : prev.pinnedBackendId,
                backends: res.backends ?? prev.backends,
              }
            : prev,
        );
      }
      const ov = await transport.callTool<OverviewData>('app_studio_overview');
      setOverview(ov);
      showToast(res.message || t(`后端配置已更新 (${action})`, `Backend updated (${action})`), res.ok === false ? 'err' : 'ok');
      return res;
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('后端操作失败', 'Backend action failed'), 'err');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCancelRequest = async (id: string, kind?: 'request' | 'task') => {
    try {
      const res = await transport.callTool<RequestsData>('app_studio_requests', {
        action: 'cancel',
        id,
        ...(kind ? { kind } : {}),
      });
      nextSeq('requests');
      setRequests(res);
      showToast(t(`已取消 ${id}`, `Cancelled ${id}`));
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('取消失败', 'Cancel failed'), 'err');
    }
  };

  const handleAssetAction = async (action: string, payload: Record<string, unknown> = {}) => {
    try {
      const res = await transport.callTool<AssetsData>('app_studio_assets', { action, ...payload });
      nextSeq('assets');
      setAssets(res);
      showToast(t(`资产操作 ${action} 完成`, `Asset action ${action} done`));
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('资产操作失败', 'Asset action failed'), 'err');
    }
  };

  const handleTimelineAction = async (action: string, payload: Record<string, unknown> = {}) => {
    const projectId =
      typeof payload.projectId === 'string' && payload.projectId
        ? payload.projectId
        : timelineProjectRef.current ?? timeline?.activeProjectId;
    if (action === 'list' && typeof payload.projectId === 'string') {
      setTimelineProjectId(payload.projectId);
      timelineProjectRef.current = payload.projectId;
    }
    try {
      const res = await transport.callTool<TimelineData>('app_studio_timeline', {
        action,
        ...payload,
        ...(projectId ? { projectId } : {}),
      });
      nextSeq('timeline');
      setTimeline(res);
      if (action !== 'list') showToast(t(`时间线操作 ${action} 完成`, `Timeline ${action} completed`));
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('时间线操作失败', 'Timeline action failed'), 'err');
    }
  };

  const handleWorkflowAction = async (action: string, payload: Record<string, unknown> = {}) => {
    try {
      const res = await transport.callTool<WorkflowsData>('app_studio_workflows', { action, ...payload });
      nextSeq('workflows');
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
    const res = await transport
      .sendAgentMessage(text)
      .catch((err: unknown) => ({ ok: false, error: err instanceof Error ? err.message : String(err) }));
    if (res.ok) {
      showToast(t('已发送给当前 Agent', 'Sent to current Agent'));
    } else {
      showToast(res.error || t('当前视图不支持直接发消息', 'Agent messaging unavailable'), 'err');
    }
  };

  const handleUpdateAgentContext = async (text: string) => {
    const res = await transport
      .updateAgentContext(text)
      .catch((err: unknown) => ({ ok: false, error: err instanceof Error ? err.message : String(err) }));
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
            onNavigateSettings={() => setActiveTab('settings')}
          />
        )}

        {activeTab === 'requests' && (
          <RequestsView
            data={requests}
            capabilities={tState.capabilities}
            focusId={tState.launch.focusId}
            onCancel={handleCancelRequest}
            onOpenResource={handleOpenResource}
            onSendAgentMessage={handleSendAgentMessage}
            onUpdateAgentContext={handleUpdateAgentContext}
          />
        )}

        {activeTab === 'assets' && (
          <AssetsRefPacksView
            data={assets}
            capabilities={tState.capabilities}
            onAction={handleAssetAction}
            onOpenResource={handleOpenResource}
            onPreviewMedia={async (urlOrPath) => {
              try {
                const res = await transport.callTool<{ dataUrl?: string; error?: string }>('app_studio_media_preview', {
                  urlOrPath,
                });
                if (res.error) showToast(res.error, 'err');
                return res;
              } catch (err) {
                const message = err instanceof Error ? err.message : t('预览失败', 'Preview failed');
                showToast(message, 'err');
                return { error: message };
              }
            }}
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
            onOpenResource={handleOpenResource}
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
              try {
                const saved = await transport.callTool<SettingsData>('app_studio_settings', {
                  action: 'save',
                  ...next,
                });
                nextSeq('settings');
                setSettings(saved);
                showToast(t('设置已保存', 'Settings saved'));
              } catch (err) {
                showToast(err instanceof Error ? err.message : t('设置保存失败', 'Failed to save settings'), 'err');
              }
            }}
            onBackendAction={handleBackendAction}
            onComputeAction={handleComputeAction}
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
