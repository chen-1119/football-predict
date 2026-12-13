import type { ReviewView } from '../components/recommendations/RecommendationCenter';

function field(params: URLSearchParams, name: string) {
  const values = params.getAll(name);
  return values.length === 1 ? values[0] : '';
}

function day(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value) ? value : '';
}

function pickTab(params: URLSearchParams): ReviewView['kind'] {
  const tab = field(params, 'tab');
  return tab === 'two' || tab === 'three' ? tab : 'single';
}

// Keep only the pick type when switching between today's picks and the review.
export function pickPath(path: '/best' | '/review' | '/betslip', params: URLSearchParams) {
  const kind = pickTab(params);
  return kind === 'single' ? path : path + '?tab=' + kind;
}

function pastDay(value: string, now = Date.now()) {
  const selected = day(value);
  const today = new Date(now + 8 * 3600000).toISOString().slice(0, 10);
  return selected < today ? selected : '';
}

export function reviewArchivePath(params: URLSearchParams) {
  const date = pastDay(field(params, 'historyDay'));
  const kind = pickTab(params);
  const archive = new URLSearchParams();
  if (date) archive.set('date', date);
  if (kind !== 'single') archive.set('tab', kind);
  return '/fixtures/history' + (archive.size ? '?' + archive.toString() : '');
}

export function reviewFromArchive(params: URLSearchParams, loadedDay = '') {
  if (params.getAll('date').length > 1) return null;
  const date = pastDay(params.get('date') || loadedDay);
  if (!date) return null;
  const target = pickPath('/review', params);
  return target + (target.includes('?') ? '&' : '?') + 'historyDay=' + date;
}

export function readReviewView(params: URLSearchParams, now = Date.now()): ReviewView {
  const kind = pickTab(params);
  const market = field(params, 'market'), state = field(params, 'state');
  const page = field(params, 'page'), version = field(params, 'version');
  const q = field(params, 'q').trim().normalize('NFKC').slice(0, 80);
  return {
    kind,
    // The publication archive and the legacy ledger have independent dates.
    historyDay: pastDay(field(params, 'historyDay'), now),
    date: day(field(params, 'date')),
    q: /[\\\u0000-\u001f]/.test(q) ? '' : q,
    page: /^[1-9]\d{0,5}$/.test(page) && Number(page) <= 100000 ? Number(page) : 1,
    version: /^[a-f0-9]{64}$/.test(version) ? version : '',
    market: market === 'HHAD' || (kind !== 'single' && (market === 'HAD' || market === 'MIXED')) ? market : 'ALL',
    state: state === 'WON' || state === 'LOST' || state === 'VOID' || state === 'PENDING' || state === 'DISPUTED' ? state : 'ALL'
  };
}

export function reviewParams(view: ReviewView) {
  const params = new URLSearchParams();
  const fields = {
    tab: view.kind === 'single' ? '' : view.kind, historyDay: view.historyDay,
    q: view.q, date: view.date, version: view.version,
    page: view.page === 1 ? '' : String(view.page),
    state: view.state === 'ALL' ? '' : view.state, market: view.market === 'ALL' ? '' : view.market
  };
  for (const [key, value] of Object.entries(fields)) {
    if (value) params.set(key, value);
  }
  return params;
}

export function reviewPath(params: URLSearchParams) {
  const query = reviewParams(readReviewView(params)).toString();
  return query ? '/review?' + query : '/review';
}
