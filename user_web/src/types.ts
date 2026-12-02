export interface Principal {
  tenant_id: string;
  display_name: string;
  kind: "tenant";
  scopes: string[];
  expires_at: number;
}

export interface Digest {
  filename: string;
  timestamp: string;
  title: string;
  cn_title: string;
  keywords: string;
  journal: string;
  source: "rss" | "pdf" | string;
  preview: string;
  disliked: boolean;
  interested: boolean;
  is_read: boolean;
  /** 收藏（后端列名 read_later）。 */
  favorite: boolean;
  relevance_score: number | null;
  novelty_score: number | null;
  final_score: number | null;
  recommendation_type: string;
  /** 与 /api/digests/journal-stats 的分组 key 相同。 */
  journal_group_key?: string;
}

export type DigestFlags = Pick<Digest, "interested" | "disliked" | "is_read" | "favorite">;

export interface DigestStats {
  source: string;
  total: number;
  read: number;
  /** 全表最大 id，作为 /api/digests/updates 的起始 cursor。 */
  cursor: number;
}

export interface JournalGroupStat {
  key: string;
  title: string;
  total: number;
  read: number;
  latest_ts?: number;
}

export interface JournalStats {
  interested: JournalGroupStat;
  disliked: JournalGroupStat;
  journals: JournalGroupStat[];
}

export interface DigestUpdates {
  cursor: number;
  items: Digest[];
}

export interface SearchResponse {
  query: string;
  candidate_count: number;
  ai_ranked: boolean;
  items: Digest[];
}

export interface WeightedTerm {
  name: string;
  weight: number;
}

export interface InterestProfile {
  profile: {
    summary: string;
    topics: WeightedTerm[];
    journals: WeightedTerm[];
    keywords: WeightedTerm[];
    methods: WeightedTerm[];
    exploration_directions: string[];
  };
  version: number;
  generated_ts: number;
  active_count: number;
}

export interface DigestContent {
  filename: string;
  title: string;
  source: string;
  created_at: string;
  content: string;
  ai_filter_status: "scored" | "unfiltered";
  ai_filter_warning: string;
  original_url: string;
  pdf_available: boolean;
}

export interface TaskProgress {
  active: boolean;
  current: number;
  total: number;
  message: string;
}

export interface ProgressResponse {
  rss: TaskProgress;
  pdf: TaskProgress;
}

export interface Feed {
  title: string;
  url: string;
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ChatResponse {
  reply: string;
  error: string;
  history_summary: string;
  context_compressed: boolean;
}

export interface UploadResponse {
  ok: boolean;
  uploaded: number;
  paths: string[];
  errors: Array<{ filename?: string; error?: string }>;
  complete?: boolean;
  next_index?: number;
}
