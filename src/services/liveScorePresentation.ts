import type { Language } from '../context/AppContextCore';
import type { Match } from './mockData';

export type LiveScoreFreshness = 'fresh' | 'delayed' | 'stale' | 'unknown';

export interface LiveScorePresentation {
  active: boolean;
  hasScore: boolean;
  scoreText: string;
  phaseLabel: string;
  clockLabel: string;
  updatedLabel: string;
  sourceLabel: string;
  freshness: LiveScoreFreshness;
  observedAt: string | null;
  ageSeconds: number | null;
}

const finiteNonNegativeInteger = (value: unknown): number | null => {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+$/.test(value.trim()))) return null;
  const numeric = Number(value);
  return Number.isInteger(numeric) && numeric >= 0 ? numeric : null;
};

const validIso = (...values: Array<unknown>): string | null => {
  for (const value of values) {
    const text = String(value || '').trim();
    if (text && Number.isFinite(Date.parse(text))) return text;
  }
  return null;
};

const formatObservedTime = (iso: string | null, language: Language) => {
  if (!iso) return language === 'zh' ? '更新时间未知' : 'Update time unknown';
  return new Date(iso).toLocaleTimeString(language === 'zh' ? 'zh-CN' : 'en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    timeZone: 'Asia/Shanghai'
  });
};

const phaseLabel = (phase: string, language: Language, inferredOnly = false) => {
  if (inferredOnly) return language === 'zh' ? '状态待确认' : 'Status unverified';
  const normalized = phase.toUpperCase();
  if (normalized === 'HT') return language === 'zh' ? '中场' : 'Half-time';
  if (normalized === 'ET') return language === 'zh' ? '加时' : 'Extra time';
  if (normalized === 'P') return language === 'zh' ? '点球' : 'Penalties';
  if (normalized === 'SUSP' || normalized === 'INT') return language === 'zh' ? '比赛暂停' : 'Suspended';
  return language === 'zh' ? '进行中' : 'Live';
};

/**
 * Produces a display-only live score. It never changes match settlement fields,
 * recommendation snapshots, or official result provenance.
 */
export const buildLiveScorePresentation = (
  match: Match,
  language: Language,
  nowMs = Date.now()
): LiveScorePresentation => {
  const observation = match.liveScore;
  const explicitPhase = String(observation?.statusCode || observation?.phase || '').trim().toUpperCase();
  const active = match.status === 'LIVE' && match.resultDisposition !== 'VOID';
  const nestedHome = finiteNonNegativeInteger(observation?.scoreHome);
  const nestedAway = finiteNonNegativeInteger(observation?.scoreAway);
  const hasTrustedLiveObservation = active && observation?.trusted === true
    && observation.settlementEligible === false && nestedHome !== null && nestedAway !== null;
  // Legacy rows have no nested observation. Never combine two sources into a score.
  const legacy = active && !observation;
  const home = hasTrustedLiveObservation ? nestedHome : legacy ? finiteNonNegativeInteger(match.scoreHome) : null;
  const away = hasTrustedLiveObservation ? nestedAway : legacy ? finiteNonNegativeInteger(match.scoreAway) : null;
  const hasScore = home !== null && away !== null;
  // A fixture refresh or kickoff is not a score observation.
  const timestamp = hasTrustedLiveObservation ? validIso(observation?.observedAt) : null;
  const observedMs = Date.parse(timestamp || '');
  const observedAt = Number.isFinite(observedMs) && observedMs <= nowMs ? timestamp : null;
  const ageSeconds = observedAt ? Math.floor((nowMs - observedMs) / 1000) : null;
  const freshness: LiveScoreFreshness = ageSeconds === null
    ? 'unknown'
    : ageSeconds <= 90
      ? 'fresh'
      : ageSeconds <= 180
        ? 'delayed'
        : 'stale';
  const explicitMinute = hasTrustedLiveObservation ? finiteNonNegativeInteger(observation?.minute) : null;
  const clockLabel = explicitMinute === null ? '' : `${explicitMinute}′`;
  const provider = String(observation?.provider || observation?.source || '').trim();
  const sourceLabel = hasTrustedLiveObservation
    ? provider || (language === 'zh' ? '比分观测' : 'Score feed')
    : language === 'zh'
      ? '赛程时间推算（非实时）'
      : 'Schedule-time inference (not live)';
  const freshnessLabel = freshness === 'fresh'
    ? (language === 'zh' ? '实时' : 'live')
    : freshness === 'delayed'
      ? (language === 'zh' ? '稍有延迟' : 'slightly delayed')
      : freshness === 'stale'
        ? (language === 'zh' ? '更新延迟' : 'delayed')
        : (language === 'zh' ? '待确认' : 'unverified');

  return {
    active,
    hasScore,
    scoreText: hasScore ? `${home}:${away}` : '--:--',
    phaseLabel: phaseLabel(explicitPhase, language, active && !hasTrustedLiveObservation),
    clockLabel,
    updatedLabel: hasTrustedLiveObservation
      ? `${formatObservedTime(observedAt, language)} · ${freshnessLabel}`
      : (language === 'zh' ? '未收到可信实时观测' : 'No trusted live observation'),
    sourceLabel,
    freshness,
    observedAt,
    ageSeconds
  };
};
