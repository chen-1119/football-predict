import { Component, Fragment, lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams
} from 'react-router-dom';
import { AppProvider } from './context/AppContext';
import { AccountProvider, useAccount } from './context/AccountContext';
import { Navbar } from './components/Navbar';
import { Footer } from './components/Footer';
import { GlossaryModal } from './components/GlossaryModal';
import { useApp } from './context/AppContextCore';
import { safeAccountReturnTo } from './services/accountApi';
import { pickPath, reviewFromArchive, reviewPath } from './services/reviewRoute';

const PredictionsList = lazy(() => import('./pages/PredictionsList').then((module) => ({ default: module.PredictionsList })));
const BestTips = lazy(() => import('./pages/BestTips').then((module) => ({ default: module.BestTips })));
const BetSlipGenerator = lazy(() => import('./pages/BetSlipGenerator').then((module) => ({ default: module.BetSlipGenerator })));
const HitAndWin = lazy(() => import('./pages/HitAndWin').then((module) => ({ default: module.HitAndWin })));
const Auth = lazy(() => import('./pages/Auth').then((module) => ({ default: module.Auth })));
const Account = lazy(() => import('./pages/Account').then((module) => ({ default: module.Account })));
const AccountAdmin = lazy(() => import('./pages/AccountAdmin').then((module) => ({ default: module.AccountAdmin })));
const Following = lazy(() => import('./pages/Following').then((module) => ({ default: module.Following })));
const PublicBrowse = lazy(() => import('./pages/PublicBrowse').then((module) => ({ default: module.PublicBrowse })));
const PublicFixtureHistory = lazy(() => import('./pages/PublicFixtureHistory'));
const AccessCodeAdmin = lazy(() => import('./pages/AccessCodeAdmin').then((module) => ({ default: module.AccessCodeAdmin })));
const MatchDetail = lazy(() => import('./pages/MatchDetail').then((module) => ({ default: module.MatchDetail })));
const BigFiveLeagues = lazy(() => import('./pages/BigFiveLeagues').then((module) => ({ default: module.BigFiveLeagues })));
const AIArena = lazy(() => import('./pages/AIArena').then((module) => ({ default: module.AIArena })));

const ASSET_RELOAD_STORAGE_KEY = 'football.assetReloadAt';

const getErrorMessage = (error: unknown) => {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return '';
};

const isAssetLoadError = (error: unknown) => {
  const message = getErrorMessage(error);
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Loading chunk .* failed/i.test(message);
};

const isLikelyStaleMatchDetailRuntimeError = (error: unknown) => {
  const message = getErrorMessage(error);
  if (!/Cannot read (?:properties|property) of (?:undefined|null)/i.test(message)) return false;
  return /\b(over25|under25|bttsYes|bttsNo|goalLines|bothTeamsToScore|probabilities)\b|reading ['"](yes|no|zh|en|exactTop3|projectedScore|tipLabel|summary)['"]/i.test(message);
};

const isRecoverableRouteError = (error: unknown) => (
  isAssetLoadError(error) || isLikelyStaleMatchDetailRuntimeError(error)
);

const reloadForFreshAssets = () => {
  if (typeof window === 'undefined') return false;

  const now = Date.now();
  const lastReloadAt = Number(window.sessionStorage.getItem(ASSET_RELOAD_STORAGE_KEY) || 0);
  if (Number.isFinite(lastReloadAt) && now - lastReloadAt < 15_000) return false;

  window.sessionStorage.setItem(ASSET_RELOAD_STORAGE_KEY, String(now));
  const freshUrl = new URL(window.location.href);
  freshUrl.searchParams.set('__assetReload', String(now));
  window.location.replace(freshUrl.toString());
  return true;
};

if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    if (reloadForFreshAssets()) event.preventDefault();
  });

  window.addEventListener('unhandledrejection', (event) => {
    if (isRecoverableRouteError(event.reason) && reloadForFreshAssets()) {
      event.preventDefault();
    }
  });
}

type RouteRecoveryState = 'idle' | 'reloading' | 'blocked';

class RouteErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null; recoveryState: RouteRecoveryState }
> {
  state: { error: Error | null; recoveryState: RouteRecoveryState } = {
    error: null,
    recoveryState: 'idle'
  };

  handleRetry = () => {
    window.sessionStorage.removeItem(ASSET_RELOAD_STORAGE_KEY);
    window.location.reload();
  };

  handleBackToPredictions = () => {
    window.location.assign(`${import.meta.env.BASE_URL || '/'}predictions`);
  };

  static getDerivedStateFromError(error: Error) {
    return { error, recoveryState: 'idle' as RouteRecoveryState };
  }

  componentDidCatch(error: Error) {
    if (isRecoverableRouteError(error)) {
      const reloadStarted = reloadForFreshAssets();
      this.setState({ recoveryState: reloadStarted ? 'reloading' : 'blocked' });
      if (reloadStarted) return;
    }
    console.error(error);
  }

  render() {
    if (this.state.error) {
      if (isRecoverableRouteError(this.state.error) && this.state.recoveryState !== 'blocked') {
        return (
          <div className="route-loading" role="status">
            <span className="route-loading-dot" />
            <span>正在更新页面资源...</span>
          </div>
        );
      }

      const isChinese = typeof document !== 'undefined' && document.documentElement.lang.startsWith('zh');
      return (
        <div className="route-error" role="alert">
          <strong>{isChinese ? '页面加载失败' : 'Page failed to load'}</strong>
          <span>{this.state.error.message || (isChinese ? '请返回列表后重试。' : 'Return to the list or try again.')}</span>
          <div className="route-error-actions">
            <button type="button" className="btn btn-primary" onClick={this.handleRetry}>
              {isChinese ? '重试' : 'Try again'}
            </button>
            <button type="button" className="btn btn-secondary" onClick={this.handleBackToPredictions}>
              {isChinese ? '返回赛事列表' : 'Back to predictions'}
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

const tabPaths: Record<string, string> = {
  predictions: '/predictions',
  fixtures: '/fixtures',
  arena: '/ai-arena',
  review: '/review',
  leagues: '/leagues',
  tools: '/tools',
  best: '/best',
  generator: '/best?tab=two',
  auth: '/auth'
  ,following: '/following', account: '/account'
};

const decodeRouteParam = (value: string | undefined) => {
  if (!value) return '';
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

const getTabFromPath = (pathname: string) => {
  if (pathname === '/') return 'predictions';
  if (pathname.startsWith('/fixtures') || pathname.startsWith('/matches')) return 'fixtures';
  if (pathname.startsWith('/ai-arena')) return 'arena';
  if (pathname.startsWith('/review') || pathname.startsWith('/hitwin')) return 'review';
  if (pathname.startsWith('/tools')) return 'tools';
  if (pathname.startsWith('/best')) return 'best';
  if (pathname.startsWith('/leagues') || pathname.startsWith('/worldcup')) return 'leagues';
  if (pathname.startsWith('/betslip') || pathname.startsWith('/generator')) return 'generator';
  if (pathname.startsWith('/auth')) return 'auth';
  if (pathname.startsWith('/following')) return 'following';
  if (pathname.startsWith('/account')) return 'account';
  if (pathname.startsWith('/match/')) return 'detail';
  return 'predictions';
};

function LoadingPanel() {
  return (
    <div className="route-loading" role="status">
      <span className="route-loading-dot" />
      <span>正在加载页面...</span>
    </div>
  );
}

function MatchDetailRoute() {
  const navigate = useNavigate();
  const location = useLocation();
  const { matchId } = useParams();
  const resolvedMatchId = decodeRouteParam(matchId);
  const { language } = useApp();
  const routeState = location.state as { openedFromList?: boolean; fromPath?: string } | null;

  const source = new URL(safeAccountReturnTo(routeState?.fromPath, '/fixtures'), 'https://football.invalid');
  const combo = source.pathname === '/betslip' || (source.pathname === '/best' && ['two','three'].includes(source.searchParams.get('tab') || ''));
  const zh = language === 'zh';
  const backLabel = combo ? (zh ? '返回串关' : 'Back to combos')
    : source.pathname === '/following' ? (zh ? '返回关注' : 'Back to following')
    : source.pathname === '/review' ? (zh ? '返回复盘' : 'Back to review')
    : source.pathname === '/best' ? (zh ? '返回今日' : 'Back to today')
    : source.pathname === '/fixtures' ? (zh ? '返回赛程' : 'Back to fixtures') : undefined;
  if (!resolvedMatchId) {
    return <Navigate to="/predictions" replace />;
  }

  return (
    <MatchDetail
      matchId={resolvedMatchId}
      backLabel={backLabel}
      initialTab={new URLSearchParams(location.search).get('tab') === 'history' || routeState?.fromPath?.startsWith('/review') ? 'history' : 'overview'}
      onBack={() => {
        if (routeState?.openedFromList) {
          navigate(-1);
          return;
        }
        navigate(safeAccountReturnTo(routeState?.fromPath, '/fixtures'), { replace: true });
      }}
    />
  );
}

function ToolsHub({ openGlossary }: { openGlossary: () => void }) {
  const { language } = useApp();
  const navigate = useNavigate();
  const items = [
    {
      key: 'formal',
      title: language === 'zh' ? '赛前推荐' : 'Pre-match picks',
      description: language === 'zh'
        ? '查看已发布单场、让球分析与每日串关；模型保持参考／影子状态。'
        : 'Published singles, handicap analysis and daily combos; the model remains unvalidated.',
      action: language === 'zh' ? '打开赛前推荐' : 'Open pre-match picks',
      onClick: () => navigate('/best')
    },
    {
      key: 'combo',
      title: language === 'zh' ? '每日串关' : 'Daily combos',
      description: language === 'zh'
        ? '查看绑定单场版本的2串1和3串1；没有满足SP门槛的组合时明确显示原因。'
        : 'View 2-leg and 3-leg combos bound to published singles, with clear availability reasons.',
      action: language === 'zh' ? '查看今日串关' : 'View daily combos',
      onClick: () => navigate('/best?tab=two')
    },
    {
      key: 'glossary',
      title: language === 'zh' ? '玩法与口径术语' : 'Markets and definitions',
      description: language === 'zh'
        ? '查看 HAD、HHAD、让球符号、正式推荐与分析参考等定义。'
        : 'Definitions for HAD, HHAD, handicap signs, formal picks and analysis references.',
      action: language === 'zh' ? '打开术语表' : 'Open glossary',
      onClick: openGlossary
    }
  ];

  return (
    <section className="tools-hub" aria-labelledby="tools-hub-title">
      <header className="tools-hub-header">
        <span>{language === 'zh' ? '低频功能' : 'Utilities'}</span>
        <h1 id="tools-hub-title">
          {language === 'zh' ? '更多工具' : 'More Tools'}
        </h1>
        <p>
          {language === 'zh'
            ? '分析主流程保留在顶部导航；低频工具集中在这里。'
            : 'The primary analysis flow stays in the top navigation; lower-frequency tools live here.'}
        </p>
      </header>
      <div className="tools-hub-grid">
        {items.map((item) => (
          <article key={item.key} className="card tools-hub-card">
            <h2>{item.title}</h2>
            <p>{item.description}</p>
            <button type="button" className="btn btn-secondary" onClick={item.onClick}>
              {item.action}
            </button>
          </article>
        ))}
      </div>
    </section>
  );
}

function RequireAccess({ children }: { children: ReactNode }) {
  const { isAccessVerified, accessSession } = useApp();
  const account = useAccount();
  const location = useLocation();
  // A direct account or code-session change can leave access active throughout.
  // Remount private stores before rendering the next viewer, using only a local counter as the key.
  const viewer = account.user?.id ?? accessSession;
  const [boundary, setBoundary] = useState({ viewer, revision: 0 });
  if (boundary.viewer !== viewer) setBoundary({ viewer, revision: boundary.revision + 1 });

  if (account.loading) return <LoadingPanel />;
  if (location.pathname.startsWith('/match/') && new URLSearchParams(location.search).has('date')) return <PublicBrowse />;
  if (location.pathname === '/fixtures') {
    const date = new URLSearchParams(location.search).get('date');
    const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
    if (date && /^\d{4}-\d{2}-\d{2}$/.test(date) && date < today) {
      return <Navigate to={'/fixtures/history' + location.search} replace />;
    }
  }
  if (!isAccessVerified) {
    if (['/best','/fixtures','/review','/predictions','/leagues'].includes(location.pathname) || location.pathname.startsWith('/match/')) return <PublicBrowse />;
    return <Navigate to={account.user ? '/account' : `/auth?returnTo=${encodeURIComponent(location.pathname + location.search)}`} replace state={{ from: location }} />;
  }

  return <Fragment key={boundary.revision}>{children}</Fragment>;
}

const cardKeys = ['data-decision-id', 'data-combo-id', 'data-follow-id',
  'data-official-schedule-event', 'data-official-event-reference', 'data-evening-combo'];

function rememberListPosition(path: string) {
  const card = document.activeElement?.closest('article');
  const key = cardKeys.find(name => card?.hasAttribute(name));
  return {
    path, scrollY: window.scrollY, offset: card?.getBoundingClientRect().top ?? 0,
    selector: key && card ? `[${key}="${CSS.escape(card.getAttribute(key)!)}"]` : ''
  };
}

// The list and its header arrive independently. Follow the original card while
// they settle, but stop as soon as the user starts interacting with the page.
function restoreListPosition(saved: ReturnType<typeof rememberListPosition>) {
  const main = document.getElementById('main-content');
  if (!main) return;
  const restore = () => {
    const card = saved.selector ? main.querySelector(saved.selector) : null;
    const target = card ? window.scrollY + card.getBoundingClientRect().top - saved.offset : saved.scrollY;
    window.scrollTo({ top: Math.max(0, target), behavior: 'instant' });
  };
  const observer = new ResizeObserver(restore);
  const events = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
  const stop = () => {
    observer.disconnect();
    window.clearTimeout(timeout);
    events.forEach(name => window.removeEventListener(name, stop));
  };
  const timeout = window.setTimeout(stop, 8000);
  events.forEach(name => window.addEventListener(name, stop, {passive:true}));
  observer.observe(main);
  restore();
  return stop;
}

function RoutedContent() {
  const navigate = useNavigate();
  const location = useLocation();
  const { language } = useApp();
  const [isGlossaryOpen, setIsGlossaryOpen] = useState(false);
  const returning = useRef<ReturnType<typeof rememberListPosition> | null>(null);
  const sourcePath = location.pathname.startsWith('/match/')
    ? safeAccountReturnTo(location.state?.fromPath, '/fixtures').split(/[?#]/)[0]
    : location.pathname;
  const listPath = location.pathname + location.search;
  const rememberPosition = () => { returning.current = rememberListPosition(listPath); };

  const routeLabel = (() => {
    if (location.pathname.startsWith('/match/')) return language === 'zh' ? '比赛详情' : 'Match Detail';
    if (location.pathname.startsWith('/ai-arena')) return language === 'zh' ? '五大联赛策略模拟场' : 'Big Five Strategy Lab';
    const routeLabels: Record<string, { zh: string; en: string }> = {
      '/predictions': { zh: '赛前分析', en: 'Pre-match Analysis' },
      '/fixtures': { zh: '赛程与赔率', en: 'Fixtures and Odds' },
      '/fixtures/history': { zh: '历史比赛与赛果', en: 'Historical fixtures and results' },
      '/leagues': { zh: '五大联赛', en: 'Top Leagues' },
      '/review': { zh: '赛后复盘', en: 'Review' },
      '/best': { zh: '赛前推荐', en: 'Pre-match Picks' },
      '/betslip': { zh: '组合工具', en: 'Bet Slip' },
      '/tools': { zh: '更多工具', en: 'Tools' },
      '/auth': { zh: '登录与注册', en: 'Sign in' },
      '/following': { zh: '我的关注', en: 'Following' },
      '/account': { zh: '我的账号', en: 'My account' },
      '/account-admin': { zh: '体验管理', en: 'Access administration' },
      '/codes': { zh: '访问码管理', en: 'Access Codes' }
    };
    return routeLabels[location.pathname]?.[language] || (language === 'zh' ? '足球分析' : 'Football Analysis');
  })();

  useEffect(() => {
    document.title = `${routeLabel} · 90分钟足球分析`;
  }, [routeLabel]);

  useLayoutEffect(() => {
    if (location.pathname.startsWith('/match/')) {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
      return;
    }
    const saved = returning.current;
    returning.current = null;
    if (saved?.path === listPath) return restoreListPosition(saved);
  }, [location.pathname, listPath]);

  const selectMatch = (matchId: string) => {
    if (['/best', '/review', '/betslip'].includes(location.pathname)) rememberPosition();
    try {
      window.sessionStorage.setItem('football.detailNavigationStartedAt', String(Date.now()));
      if (location.pathname === '/predictions' || location.pathname === '/fixtures') {
        window.sessionStorage.setItem(
          `football.listReturnScroll.${location.pathname}`,
          JSON.stringify({ savedAt: Date.now(), scrollY: window.scrollY })
        );
      }
    } catch {
      // Navigation must remain available when storage is disabled.
    }
    navigate(`/match/${encodeURIComponent(matchId)}`, {
      state: {
        openedFromList: true,
        fromPath: `${location.pathname}${location.search}`
      }
    });
  };
  const handleAuthSuccess = () => {
    const state = location.state as { from?: { pathname?: string; search?: string } } | null;
    const from = state?.from;
    navigate(safeAccountReturnTo(new URLSearchParams(location.search).get('returnTo') || (from?.pathname ? `${from.pathname}${from.search || ''}` : '/best')), { replace: true });
  };

  return (
    <div className="app-frame app-shell-v2">
      <a className="skip-link" href="#main-content">
        {language === 'zh' ? '跳到主要内容' : 'Skip to main content'}
      </a>
      <div className="route-announcer" role="status" aria-live="polite" aria-atomic="true">
        {routeLabel}
      </div>
      <Navbar
        currentTab={getTabFromPath(sourcePath)}
        setCurrentTab={(tab) => {
          const params = new URLSearchParams(location.search);
          let next = tabPaths[tab] || '/best';
          if (next === '/auth') {
            const from = location.pathname === '/review' ? reviewPath(params) : listPath;
            next = '/auth?returnTo=' + encodeURIComponent(safeAccountReturnTo(from));
          } else if (location.pathname === '/fixtures/history' && next === '/review') {
            next = reviewFromArchive(params) ?? pickPath('/review', params);
          } else if ((location.pathname === '/best' && next === '/review') ||
                     (location.pathname === '/review' && next === '/best')) {
            next = pickPath(next, params);
          }
          if (next !== listPath) navigate(next);
          window.scrollTo({ top: 0, behavior: 'instant' });
        }}
        openGlossary={() => setIsGlossaryOpen(true)}
      />

      <main id="main-content" className="container page-main" tabIndex={-1}>
        <RouteErrorBoundary key={location.pathname}>
          <Suspense fallback={<LoadingPanel />}>
            <Routes>
              <Route path="/" element={<Navigate to="/best" replace />} />
              <Route
                path="/predictions"
                element={(
                  <RequireAccess>
                    <PredictionsList viewMode="analysis" onSelectMatch={selectMatch} />
                  </RequireAccess>
                )}
              />
              <Route
                path="/best"
                element={(
                  <RequireAccess>
                    <BestTips onSelectMatch={selectMatch} />
                  </RequireAccess>
                )}
              />
              <Route
                path="/fixtures"
                element={(
                  <RequireAccess>
                    <PredictionsList viewMode="fixtures" onSelectMatch={selectMatch} />
                  </RequireAccess>
                )}
              />
              <Route path="/fixtures/history" element={<PublicFixtureHistory />} />
              <Route path="/matches" element={<Navigate to="/fixtures" replace />} />
              <Route
                path="/leagues"
                element={(
                  <RequireAccess>
                    <BigFiveLeagues onSelectMatch={selectMatch} />
                  </RequireAccess>
                )}
              />
              <Route path="/worldcup" element={<Navigate to="/leagues" replace />} />
              <Route
                path="/betslip"
                element={(
                  <RequireAccess>
                    <BetSlipGenerator onSelectMatch={selectMatch} />
                  </RequireAccess>
                )}
              />
              <Route path="/generator" element={<Navigate to={pickPath('/betslip', new URLSearchParams(location.search))} replace />} />
              <Route
                path="/review"
                element={(
                  <RequireAccess>
                    <HitAndWin onSelectMatch={selectMatch} />
                  </RequireAccess>
                )}
              />
              {location.search
                ? <Route path="/hitwin" element={<Navigate to={reviewPath(new URLSearchParams(location.search))} replace />} />
                : <Route path="/hitwin" element={<Navigate to="/review" replace />} />}
              <Route
                path="/tools"
                element={(
                  <RequireAccess>
                    <ToolsHub openGlossary={() => setIsGlossaryOpen(true)} />
                  </RequireAccess>
                )}
              />
              <Route
                path="/auth"
                element={<Auth onSuccess={handleAuthSuccess} />}
              />
              <Route path="/codes" element={<AccessCodeAdmin />} />
              <Route path="/account" element={<Account />} />
              <Route path="/account-admin" element={<AccountAdmin />} />
              <Route path="/following" element={<Following onOpenMatch={rememberPosition} />} />
              <Route
                path="/match/:matchId"
                element={(
                  <RequireAccess>
                    <MatchDetailRoute />
                  </RequireAccess>
                )}
              />
              <Route
                path="/ai-arena"
                element={(
                  <RequireAccess>
                    <AIArena />
                  </RequireAccess>
                )}
              />
              <Route
                path="/ai-arena/:matchId"
                element={(
                  <RequireAccess>
                    <AIArena />
                  </RequireAccess>
                )}
              />
              <Route path="*" element={<Navigate to="/best" replace />} />
            </Routes>
          </Suspense>
        </RouteErrorBoundary>
      </main>

      <Footer />
      <GlossaryModal
        isOpen={isGlossaryOpen}
        onClose={() => setIsGlossaryOpen(false)}
      />
    </div>
  );
}

export default function App() {
  const baseName = import.meta.env.BASE_URL && import.meta.env.BASE_URL !== '/'
    ? import.meta.env.BASE_URL.replace(/\/$/, '')
    : undefined;

  return (
    <BrowserRouter basename={baseName}>
      <AccountProvider><AppProvider>
        <RoutedContent />
      </AppProvider></AccountProvider>
    </BrowserRouter>
  );
}
