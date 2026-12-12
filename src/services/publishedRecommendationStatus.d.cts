import type { Decision, SelectionQuality } from './recommendationCenterView';
export function selectionPriceStatus(quality:SelectionQuality|null|undefined):'unsupported'|'model-supported'|'unknown';
export function selectionReferenceLabel(quality:SelectionQuality|null|undefined,language:'zh'|'en'):string;
export function publicationLifecycle(decision:Pick<Decision,'cutoffTime'|'kickoffTime'|'quoteObservedAt'>,now:number):'open'|'quote-stale'|'review-only';
export function publicationLifecycleLabel(status:ReturnType<typeof publicationLifecycle>,language:'zh'|'en'):string;
export function modelIsFresh(generatedAt:number,kickoff:number,now:number):boolean;
type ComboEvent = Pick<Decision,'sourceMatchId'|'homeTeamName'|'awayTeamName'> & {homeTeamId?:string;awayTeamId?:string};
export function overlapsComboEvent(a:ComboEvent,b:ComboEvent):boolean;
