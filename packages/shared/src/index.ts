export type Tier = 'core' | 'actor' | 'related' | 'noise';

export interface SourceInfo {
  name: string;
  title: string;
  path: string;
  enabled?: number | boolean;
}

export interface HotItemInput {
  source: string;
  externalId: string;
  itemKey: string;
  title: string;
  desc: string;
  hot: string;
  url: string;
  mobileUrl: string;
  rank: number;
  updateTime: string;
}

export interface EntityGroup {
  name: string;
  terms: string[];
}

export interface WatchlistInput {
  name: string;
  includeAny: string[];
  contextAny: string[];
  excludeAny: string[];
  strongMarkers: string[];
  actorMarkers?: string[];
  enabled?: boolean;
  showInAlerts?: boolean;
  entities?: EntityGroup[];
}

export interface Watchlist extends WatchlistInput {
  id: number;
  actorMarkers: string[];
  enabled: boolean;
  showInAlerts: boolean;
  entities: EntityGroup[];
  createdAt: string;
}

export interface WatchlistRow {
  id: number;
  name: string;
  include_any: string;
  context_any: string;
  exclude_any: string;
  strong_markers: string;
  actor_markers: string;
  enabled: number;
  created_at: string;
}

export interface HitRow {
  id: number;
  item_id: number;
  watchlist_id: number;
  tier: Tier;
  score: number;
  matched_terms: string;
  first_seen: string;
  last_seen: string;
}

export interface HitView {
  id: number;
  item_id: number;
  watchlist_id: number;
  watchlist_name: string;
  tier: Tier;
  score: number;
  matched_terms: string[];
  first_seen: string;
  last_seen: string;
  source: string;
  title: string;
  desc: string;
  url: string;
  mobile_url: string;
  hot: string;
  rank: number;
  update_time: string;
}

export interface ClassifyResult {
  tier: Tier;
  score: number;
  matched: string[];
}

export interface CollectSummary {
  runId: number;
  triggeredBy: string;
  startedAt: string;
  finishedAt: string;
  sourceCount: number;
  okCount: number;
  errorCount: number;
  itemCount: number;
  newItemCount: number;
  hitCount: number;
  newHitCount: number;
  errorText?: string;
}
