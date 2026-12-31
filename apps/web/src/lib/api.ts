// Typed client for the GRU Worker API. Every mutating call sends JSON + X-App (request hygiene).
export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, readonly data: Record<string, unknown> = {}) {
    super(code);
    this.name = "ApiError";
  }
}

export type Status = "applied" | "assessment" | "interview" | "offer" | "accepted" | "declined" | "rejected" | "withdrawn";
export type Source = "manual" | "email" | "seek" | "linkedin" | "referral" | "other";

export interface Application {
  id: number;
  company: string;
  role: string | null;
  source: Source;
  status: Status;
  applied_at: number | null;
  last_event_at: number | null;
  next_action: string | null;
  next_action_due: number | null;
  created_at: number;
  updated_at: number;
  stale: boolean;
  notes?: string | null;
}

export interface TimelineEvent {
  id: number;
  type: string;
  at: number;
  prev_status: Status | null;
  auto_applied: number;
  confidence: number | null;
  undone: number;
  account_id: number | null;
  gmail_id: string | null;
}

export interface MailView {
  subject: string;
  from: string;
  date: number;
  class: string | null;
  text: string | null;
  meeting_link: { url: string; kind: string } | null;
  body_access: boolean;
  gmail_url: string;
}

export interface Health {
  ok: boolean;
  kill_state: "running" | "wiping" | "wiped";
  paused: boolean;
  locked: boolean;
}

export interface MailAccount {
  id: number;
  email: string;
  label: string | null;
  status: "disconnected" | "active" | "needs_reauth" | "paused";
  last_sync_at: number | null;
  last_error_code: string | null;
  reauth_since: number | null;
  messages_scanned: number;
  testing_mode_detected: boolean;
  body_access: boolean;
}

export interface ReviewItem {
  id: number;
  kind: "classify" | "link" | "interview_time" | "action" | "outreach" | "dedupe";
  accountId: number | null;
  gmailId: string | null;
  appId: number | null;
  company: string | null;
  appStatus: Status | null;
  proposal: {
    class?: string;
    suggested?: Status | null;
    reason?: string;
    company?: string | null;
    /** "muse" when Muse read the email; the fields below come with it. */
    source?: string;
    confidence?: number;
    app_id?: number | null;
    create?: { company: string; role?: string } | null;
    deadline_at?: number | null;
    interview_at?: number | null;
    interview_format?: string | null;
    next_action?: string | null;
  } | null;
  context: {
    subject?: string;
    from?: string;
    interview_link?: string | null;
    interview_people?: string | null;
  } | null;
  createdAt: number;
  receivedAt: number | null;
}

/** One item on the list GRU shares with Muse (D-079). What `result` holds depends on `kind`. */
export type MuseKind = "reply_check" | "interview_details" | "interview_prep" | "job_text" | "company_research";
export interface MuseTask {
  id: number; kind: MuseKind; app_id: number | null; job_id: number | null; interview_id: number | null; company: string; role: string | null;
  status: "open" | "ready" | "done" | "none" | "used" | "dismissed" | "cancelled"; asked_by: string; created_at: number; done_at: number | null;
  result: {
    reply?: boolean; draft?: string | null; review_id?: number;
    times?: number[]; format?: string | null; link?: string | null; people?: string | null;
    source_url?: string;
    summary?: string; points?: string[]; questions?: string[]; sources?: { title: string; url: string }[];
  } | null;
}
export interface MuseChange { id: number; app_id: number; company: string; type: string; at: number; from: Status | null; undone: boolean; by: "muse" | "gru"; can_undo: boolean }
export interface MuseData {
  connected: boolean; last_seen: number | null; ready: MuseTask[]; waiting: MuseTask[]; answered: MuseTask[]; changes: MuseChange[];
  accuracy: { right: number; changed: number }; week: { emails: number; jobs: number };
}

export interface RecentEvent {
  id: number;
  app_id: number;
  type: string;
  at: number;
  prev_status: Status | null;
  auto_applied: number;
  undone: number;
  company: string;
  current_status: Status;
}

export type ApplicationInput = {
  company: string;
  role?: string | null;
  source?: Source;
  status?: Status;
  applied_at?: number | null;
  next_action?: string | null;
  next_action_due?: number | null;
  notes?: string | null;
};

async function request<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const mutating = method !== "GET";
  const res = await fetch(path, {
    method,
    credentials: "same-origin",
    headers: mutating ? { "Content-Type": "application/json", "X-App": "gru" } : { "X-App": "gru" },
    ...(mutating ? { body: JSON.stringify(body ?? {}) } : {}),
  });
  if (res.status === 401) {
    if (!location.pathname.startsWith("/login")) location.assign("/login");
    throw new ApiError(401, "unauthenticated");
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.status === 423) {
    window.dispatchEvent(new CustomEvent("gru:locked", { detail: data }));
    throw new ApiError(423, typeof data.state === "string" ? data.state : "locked");
  }
  if (!res.ok) throw new ApiError(res.status, typeof data.error === "string" ? data.error : "request_failed", data);
  return data as T;
}

export interface Brief {
  date: string;
  review_count: number;
  interviews_upcoming: { id: number; app_id: number; company: string; at: number; format: string | null; prep_ready: boolean }[];
  missing_debriefs: { id: number; app_id: number; company: string; at: number }[];
  interviews_proposed: { id: number; app_id: number; company: string; start_utc: number | null }[];
  found: {
    alert_jobs: { id: number; title: string; company: string | null; location: string | null; source: string; first_seen_at: number; score: number | null; confidence: string | null }[];
    alert_job_count: number;
    email_events: { app_id: number; company: string; what: string; at: number; moved_automatically: boolean }[];
  };
  deadlines_soon: { id: number; app_id: number | null; kind: string; due_at: number; company: string | null }[];
  follow_ups: { id: number; company: string; role: string | null; status: string; days_stale: number }[];
  health: { summary: string; needs_reauth: boolean };
  jobs: { new_count: number; top: { id: number; title: string; company: string | null; score: number | null }[]; closing_soon: number; queue_count: number };
  tasks_due: number;
}
export interface Checkin {
  date: string;
  status: "pending" | "completed" | "skipped";
  answers: { today_focus?: string; applied_off_email?: boolean } | null;
  review_prompts: { id: number }[];
  interviews_upcoming: Brief["interviews_upcoming"];
  missing_debriefs: Brief["missing_debriefs"];
}
export interface Settings {
  brief_time: string;
  stale_days: number;
  interview_stale_days: number;
  shortlist_threshold: number;
  auto_status_from_text: boolean;
  remember_chat: boolean;
  ntfy_configured?: boolean;
}

export interface Interview {
  id: number; app_id: number; company: string; role: string | null; state: string; start_utc: number | null; tz: string | null;
  format: string | null; rating: number | null; followup_sent: boolean; prep: string | null; debrief: Record<string, string | null> | null;
  link: { url: string; kind: string } | null;
}
export interface Job {
  id: number; title: string; company: string | null; location: string | null; work_arrangement: string | null; employment_type: string | null;
  source: string; url: string | null; closing_at: number | null; status: string; first_seen_at: number; posted_at: number | null;
  alert: { account_id: number; gmail_id: string } | null;
  score: number | null; band: "strong" | "good" | "possible" | "low" | null; confidence: string | null;
  dedupe: { status: string; reason: string | null; app_id: number | null } | null;
  verdict: "apply" | "stretch" | "skip" | null; verdict_reason: string | null;
}
export interface JobDetail extends Job {
  description: string | null;
  proof_url: string | null;
  match: { components: Record<string, number>; evidence: { matched: { skill: string; evidence: string }[]; explanation: string; provisional: boolean } | null; gaps: string[]; verdict: { must: { text: string; status: "meets" | "partly" | "missing" | "check"; proof: string | null }[]; flags: string[] } | null } | null;
}
export interface JobInsights {
  applied: { status: string; reason: string | null; app_id: number | null } | null;
  company_history: { id: number; role: string | null; status: string; applied_at: number | null; source: string }[];
  company_summary: string | null;
  same_role_elsewhere: { id: number; source: string; status: string; url: string | null }[];
  other_roles_here: { id: number; title: string }[];
  known_contacts: number;
  network: { id: number; name: string; stage: string }[];
  closing: { at: number; days_left: number } | null;
  first_seen_days: number;
}
export interface InboxItem { account_id: number; gmail_id: string; at: number; domain: string | null; subject: string | null; from: string | null; app_id: number | null; unreadable: boolean }
export interface InboxData {
  items: InboxItem[]; blocked: string[]; classes: string[];
  applications: { id: number; company: string; role: string | null; status: string }[];
}
export interface KitRewrite { index: number; original: string; text: string; grounded: boolean; flagged: string[]; style?: string[] }
export interface JobAnswers { why_role: string; why_company: string; source: "ai" | "template"; created_at: number }
export interface Kit { rewrites: KitRewrite[]; summary: string | null; summary_flagged: string[]; fingerprint: string; model: string | null; created_at: number }
export interface TailorData { title: string; company: string | null; description: string | null; resume: { id: number; text: string } | null; kit: Kit | null; stale: boolean; answers: JobAnswers | null; latex: string | null }
export interface Allowance { voice: Meter; transcription: Meter; chat: Meter; tailor: Meter; writing: Meter; total: number; free_daily: number }
interface Meter { used: number; cap: number }
export interface NetPerson { id: number; company_id: number | null; company: string | null; name: string; role: string | null; url: string | null; how: string | null; stage: string; warmth: number; next_followup_at: number | null; last_touch_at: number | null }
export interface NetCompany { id: number; name: string; priority: number; status: string; source: string; people: number; why: string | null; feed: { ats: string | null; status: string; open: number | null; kept: number | null; swept_at: number | null }; open_jobs: number; website: string | null; about: string | null; careers_url: string | null }
export interface SearchProfile { years: number; salary_floor: number; excluded_employers: string[]; per_company_limit: number; work_rights: "open" | "resident" | "sponsorship" }
export interface SearchRules { titles: string[]; exclude: string[]; locations: string[]; fresh_days: number }
export interface NetOverview {
  companies: { total: number; by_status: Record<string, number>; target: number };
  people: { total: number; by_stage: Record<string, number> };
  week: { outreach: number; conversations: number; thanks: number; goals: { outreach: number; conversations: number }; streak: number };
  due: NetPerson[];
}
export interface NetDraft { text: string; limit: number | null; source: "template" | "ai"; note: string | null }
export interface Insights {
  funnel: { applied: number; replied: number; assessment: number; interview: number; offer: number };
  by_source: { source: string; total: number; replied: number }[];
  weekly: { week_start: number; applied: number }[];
  median_days_to_reply: number | null;
  demand: { skill: string; asked: number; have: number }[];
  sample: number;
  network: { tracked: number; contacted: number; replied: number; talked: number };
}
export interface Prefs { roles: string[]; location: string }
export interface JobInput {
  title: string; company?: string; location?: string; work_arrangement?: "remote" | "hybrid" | "onsite"; url?: string;
  description?: string; closing_at?: number;
}
export interface ResumeProfile { id: number; version: number; label: string; active: boolean; created_at: number; skills: string[] }
export interface Note { id: number; body: string | null; tags: string[]; created_at: number; updated_at: number }
export interface Task { id: number; title: string | null; due_at: number | null; priority: number; kind: string; done_at: number | null; app_id: number | null }
export interface Agenda {
  date: string; overdue: Task[]; today: Task[]; upcoming: Task[]; someday: Task[];
  interviews: { id: number; app_id: number; company: string; start_utc: number; format: string | null }[];
}
export type ChatAction =
  | { type: "open_job" | "save_job" | "dismiss_job" | "mark_applied" | "open_application" | "open_mail"; id: number }
  | { type: "open_calendar" }
  | { type: "create_task"; title: string; due?: string }
  | { type: "ask_muse"; company: string; role?: string };

export interface Weekly {
  jobs_from_alerts: number; rejections: number; offers: number; interviews_booked: number;
  response_rate: number | null; recent_applications: number; focus: string;
  is_sunday: boolean; applications_added: number; status_changes: number; interviews_done: number; tasks_done: number;
  tasks_open: number; notes_added: number; checkins_done: number; jobs_found: number;
}
export interface DebriefInput {
  rating: number; questions: string; went_well: string; improve: string; followup_sent: boolean; next_step: string; next_date: string | null;
}

export interface Contact {
  id: number; name: string | null; email: string | null; notes: string | null; company: string | null;
  app_id: number | null; first_seen_at: number; last_contact_at: number; msg_count: number;
}

export interface CalendarItem {
  key: string;
  kind: "interview" | "deadline" | "task" | "closing";
  title: string;
  start: number;
  all_day: boolean;
  state: "scheduled" | "proposed" | "open" | "done";
  company: string | null;
  link: { url: string; kind: string } | null;
  app_id: number | null;
  job_id: number | null;
  ref_id: number;
}

export interface ListParams {
  status?: string;
  q?: string;
  stale?: boolean;
  cursor?: string | null;
}

export const api = {
  health: () => request<Health>("/api/health"),
  listApplications: (p: ListParams = {}) => {
    const qs = new URLSearchParams();
    if (p.status) qs.set("status", p.status);
    if (p.q) qs.set("q", p.q);
    if (p.stale) qs.set("stale", "1");
    if (p.cursor) qs.set("cursor", p.cursor);
    return request<{ items: Application[]; next_cursor: string | null }>(`/api/applications?${qs}`);
  },
  summary: () => request<{ counts: Partial<Record<Status, number>>; stale: number }>("/api/applications/summary"),
  getApplication: (id: number) => request<Application>(`/api/applications/${id}`),
  createApplication: (input: ApplicationInput) => request<Application>("/api/applications", "POST", input),
  updateApplication: (id: number, input: Partial<ApplicationInput>) => request<Application>(`/api/applications/${id}`, "PATCH", input),
  deleteApplication: (id: number) => request<{ deleted: true }>(`/api/applications/${id}`, "DELETE"),
  setStatus: (id: number, status: Status) =>
    request<{ application: Application; event_id: number | null }>(`/api/applications/${id}/status`, "POST", { status }),
  timeline: (id: number) => request<{ items: TimelineEvent[] }>(`/api/applications/${id}/timeline`),
  undo: (eventId: number) => request<{ undone: true; status: Status }>(`/api/events/${eventId}/undo`, "POST"),
  pause: () => request<{ paused: true }>("/api/admin/pause", "POST"),
  resume: () => request<{ paused: false }>("/api/admin/resume", "POST"),
  wipe: (phrase: string) => request<{ wiped: true }>("/api/admin/wipe", "POST", { phrase }),
  logout: () => request<{ ok: true }>("/auth/logout", "POST"),
  mailAccounts: () => request<{ accounts: MailAccount[] }>("/api/mail/accounts"),
  connectMail: (email: string) => request<{ url: string }>("/api/mail/connect", "POST", { email }),
  disconnectMail: (email: string) => request<{ ok: true }>("/api/mail/disconnect", "POST", { email }),
  listReview: () => request<{ items: ReviewItem[] }>("/api/review"),
  resolveReview: (id: number, data: { action: "confirm" | "dismiss" | "accept"; appId?: number; status?: Status }) =>
    request<{ ok: true; app_id?: number | null }>(`/api/review/${id}/resolve`, "POST", data),
  muse: () => request<MuseData>("/api/muse"),
  museResults: (p: { app_id?: number; job_id?: number }) => request<{ items: MuseTask[] }>(`/api/muse/results?${p.app_id ? `app_id=${p.app_id}` : `job_id=${p.job_id ?? 0}`}`),
  museAsk: (company: string, role?: string | null) => request<{ id: number }>("/api/muse/ask", "POST", { company, ...(role ? { role } : {}) }),
  museTask: (id: number, d: { action: "sent" } | { action: "dismiss" } | { action: "pick"; start: number }) => request<{ ok: true }>(`/api/muse/tasks/${id}`, "POST", d),
  brief: () => request<Brief>("/api/brief"),
  checkin: () => request<Checkin>("/api/checkin/today"),
  saveCheckin: (d: { status: "completed" | "skipped"; today_focus?: string; applied_off_email?: boolean }) =>
    request<{ status: string }>("/api/checkin/today", "POST", d),
  settings: () => request<Settings>("/api/settings"),
  saveSettings: (d: Omit<Settings, "ntfy_configured">) => request<Settings>("/api/settings", "PUT", d),
  interviews: (appId?: number) => request<{ items: Interview[] }>(`/api/interviews${appId ? `?app_id=${appId}` : ""}`),
  createInterview: (d: { app_id: number; start_utc: number; format: string; review_id?: number }) => request<{ id: number }>("/api/interviews", "POST", d),
  patchInterview: (id: number, d: Record<string, unknown>) => request<Interview>(`/api/interviews/${id}`, "PATCH", d),
  debrief: (id: number, d: DebriefInput) => request<{ ok: true }>(`/api/interviews/${id}/debrief`, "POST", d),
  deleteInterview: (id: number) => request<{ deleted: true }>(`/api/interviews/${id}`, "DELETE"),
  /** `filters` is a query string such as "min=80&days=7" (see lib/jobfilters.ts). */
  jobs: (status = "open", filters = "") => request<{ has_resume: boolean; threshold: number; total: number; items: Job[] }>(`/api/jobs?status=${status}${filters ? `&${filters}` : ""}`),
  jobQueue: (filters = "") => request<{ has_resume: boolean; threshold: number; items: Job[]; likely_applied: Job[] }>(`/api/jobs/queue${filters ? `?${filters}` : ""}`),
  jobInsights: (id: number) => request<JobInsights>(`/api/jobs/${id}/insights`),
  jobDescription: (id: number, description: string) => request<{ ok: true }>(`/api/jobs/${id}/description`, "PUT", { description }),
  tailorData: (id: number) => request<TailorData>(`/api/jobs/${id}/tailor`),
  tailorGenerate: (id: number, d: { keywords: string[]; bullets: string[] }) => request<{ kit: Kit }>(`/api/jobs/${id}/tailor`, "POST", d),
  tailorAnswers: (id: number, proof: string[]) => request<{ answers: JobAnswers }>(`/api/jobs/${id}/answers`, "POST", { proof }),
  standardAnswers: () => request<Record<string, string>>("/api/jobs/profile/answers"),
  saveStandardAnswers: (d: Record<string, string>) => request<Record<string, string>>("/api/jobs/profile/answers", "PUT", d),
  saveLatex: (id: number, latex: string) => request<{ ok: true }>(`/api/resume-profiles/${id}/latex`, "PUT", { latex }),
  sayLink: () => request<{ url: string }>("/api/say/link"),
  sayLinkReset: () => request<{ url: string }>("/api/say/link/reset", "POST", {}),
  inboxApps: () => request<{ items: { id: number; company: string; role: string | null; status: string }[] }>("/api/inbox/apps"),
  reviewClassify: (id: number, d: { class: string; app_id?: number; create?: { company: string; role?: string } }) => request<{ ok: true; app_id: number | null }>(`/api/review/${id}/classify`, "POST", d),
  setProof: (id: number, url: string) => request<{ ok: true }>(`/api/jobs/${id}/proof`, "PUT", { url }),
  extKeys: () => request<{ items: { id: number; label: string | null; scope: "ext" | "muse"; created_at: number; last_used_at: number | null }[] }>("/api/ext-keys"),
  extKeyCreate: (scope: "ext" | "muse" = "ext") => request<{ key: string; scope: "ext" | "muse" }>("/api/ext-keys", "POST", { scope }),
  extKeyRevoke: (id: number) => request<{ revoked: true }>(`/api/ext-keys/${id}`, "DELETE"),
  aiAllowance: () => request<Allowance>("/api/ai/allowance"),
  feedsBig: () => request<{ items: { id: number; name: string; ats: "greenhouse" | "lever" | "ashby"; ats_slug: string }[]; rules: SearchRules }>("/api/feeds/big"),
  feedsReport: (d: { company_id: number; postings: unknown[]; present: string[]; total: number }) => request<{ added: number }>("/api/feeds/report", "POST", d),
  feedsRun: () => request<{ ok: true; found: number | null; big: number | null; none: number | null; unknown: number | null }>("/api/feeds/run", "POST", {}),
  searchProfile: () => request<SearchProfile>("/api/jobs/profile/me"),
  saveSearchProfile: (d: SearchProfile) => request<SearchProfile>("/api/jobs/profile/me", "PUT", d),
  searchRules: () => request<SearchRules>("/api/feeds/rules"),
  saveSearchRules: (d: SearchRules) => request<SearchRules>("/api/feeds/rules", "PUT", d),
  netOverview: () => request<NetOverview>("/api/network/overview"),
  netCompanies: () => request<{ items: NetCompany[] }>("/api/network/companies"),
  netStarter: () => request<{ items: string[]; startups: string[]; note: string }>("/api/network/starter"),
  netAddCompany: (d: { name: string; priority?: number; why?: string; careers_url?: string; website?: string }) => request<{ id: number }>("/api/network/companies", "POST", d),
  netBulk: (names: string[], source: "manual" | "starter" = "manual") => request<{ added: number }>("/api/network/companies/bulk", "POST", { names, source }),
  netImportSeen: () => request<{ added: number }>("/api/network/companies/import-seen", "POST", {}),
  netPatchCompany: (id: number, d: { status?: string; priority?: number; why?: string; careers_url?: string; website?: string }) => request<{ ok: true }>(`/api/network/companies/${id}`, "PATCH", d),
  netDeleteCompany: (id: number) => request<{ deleted: true }>(`/api/network/companies/${id}`, "DELETE"),
  netPeople: (companyId?: number) => request<{ items: NetPerson[] }>(`/api/network/people${companyId ? `?company_id=${companyId}` : ""}`),
  netAddPerson: (d: { company_id?: number | null; name: string; role?: string; url?: string; how?: string }) => request<{ id: number }>("/api/network/people", "POST", d),
  netPerson: (id: number) => request<NetPerson & { touches: { id: number; kind: string; at: number; note: string | null }[] }>(`/api/network/people/${id}`),
  netPatchPerson: (id: number, d: { stage?: string; warmth?: number; next_followup_at?: number | null }) => request<{ ok: true }>(`/api/network/people/${id}`, "PATCH", d),
  netDeletePerson: (id: number) => request<{ deleted: true }>(`/api/network/people/${id}`, "DELETE"),
  netTouch: (id: number, d: { kind: string; note?: string; followup_days?: number }) => request<{ ok: true; stage: string }>(`/api/network/people/${id}/touch`, "POST", d),
  netDraft: (id: number, d: { kind: string; polish?: boolean; job_id?: number }) => request<NetDraft>(`/api/network/people/${id}/draft`, "POST", d),
  netGoals: (d: { outreach: number; conversations: number }) => request<{ outreach: number; conversations: number }>("/api/network/goals", "PUT", d),
  insights: () => request<Insights>("/api/insights"),
  prefs: () => request<Prefs>("/api/insights/prefs"),
  savePrefs: (d: Prefs) => request<Prefs>("/api/insights/prefs", "PUT", d),
  jobNotSame: (id: number) => request<{ ok: true }>(`/api/jobs/${id}/not-same`, "POST", {}),
  inbox: () => request<InboxData>("/api/inbox"),
  inboxFiled: () => request<{ items: Pick<InboxItem, "account_id" | "gmail_id" | "at" | "domain" | "subject" | "from">[]; total: number }>("/api/inbox/filed"),
  inboxKeep: (d: { account_id: number; gmail_id: string }) => request<{ ok: true }>("/api/inbox/keep", "POST", d),
  inboxCount: () => request<{ count: number }>("/api/inbox/count"),
  inboxClassify: (d: { account_id: number; gmail_id: string; class: string; app_id?: number; create?: { company: string; role?: string } }) => request<{ ok: true; app_id: number | null }>("/api/inbox/classify", "POST", d),
  inboxIgnore: (d: { account_id: number; gmail_id: string; block_sender?: boolean }) => request<{ ok: true; blocked: string | null }>("/api/inbox/ignore", "POST", d),
  inboxUnblock: (domain: string) => request<{ deleted: true }>(`/api/inbox/rules/${encodeURIComponent(domain)}`, "DELETE"),
  job: (id: number) => request<JobDetail>(`/api/jobs/${id}`),
  createJob: (d: JobInput) => request<{ id: number; duplicate: boolean }>("/api/jobs", "POST", d),
  jobDecision: (id: number, decision: "shortlist" | "save" | "dismiss" | "reopen") => request<{ ok: true }>(`/api/jobs/${id}/decision`, "POST", { decision }),
  markApplied: (id: number, d: { link_application_id?: number; create_new?: boolean } = {}) => request<{ ok: true; app_id: number }>(`/api/jobs/${id}/mark-applied`, "POST", d),
  deleteJob: (id: number) => request<{ deleted: true }>(`/api/jobs/${id}`, "DELETE"),
  resumes: () => request<{ items: ResumeProfile[] }>("/api/resume-profiles"),
  getResume: (id: number) => request<{ id: number; label: string; text: string | null; latex: string | null }>(`/api/resume-profiles/${id}`),
  saveResume: (d: { label: string; text: string }) => request<{ id: number }>("/api/resume-profiles", "POST", d),
  updateResume: (id: number, d: { label: string; text: string }) => request<{ ok: true }>(`/api/resume-profiles/${id}`, "PATCH", d),
  activateResume: (id: number) => request<{ ok: true }>(`/api/resume-profiles/${id}/activate`, "POST"),
  deleteResume: (id: number) => request<{ deleted: true }>(`/api/resume-profiles/${id}`, "DELETE"),
  notes: () => request<{ items: Note[] }>("/api/notes"),
  searchNotes: (q: string) => request<{ items: Note[] }>(`/api/notes/search?q=${encodeURIComponent(q)}`),
  saveNote: (d: { body: string; tags: string[] }, id?: number) => request<{ id?: number }>(id ? `/api/notes/${id}` : "/api/notes", id ? "PATCH" : "POST", d),
  deleteNote: (id: number) => request<{ deleted: true }>(`/api/notes/${id}`, "DELETE"),
  tasks: (status: "open" | "done" = "open") => request<{ items: Task[] }>(`/api/tasks?status=${status}`),
  createTask: (d: { title: string; due_at?: number | null; priority?: number; kind?: string }) => request<{ id: number }>("/api/tasks", "POST", d),
  patchTask: (id: number, d: { done?: boolean; title?: string; due_at?: number | null; priority?: number }) => request<{ ok: true }>(`/api/tasks/${id}`, "PATCH", d),
  deleteTask: (id: number) => request<{ deleted: true }>(`/api/tasks/${id}`, "DELETE"),
  agenda: () => request<Agenda>("/api/agenda"),
  weekly: () => request<Weekly>("/api/agenda/weekly"),
  exportTable: (table: string, after = "") => request<{ items: unknown[]; next: string | null }>(`/api/export?table=${table}${after ? `&after=${encodeURIComponent(after)}` : ""}`),
  voiceHistory: () => request<{ items: { id: number; role: "user" | "gru"; text: string | null; at: number }[] }>("/api/voice/history"),
  saveVoiceEntry: (role: "user" | "gru", text: string) => request<{ id: number }>("/api/voice/history", "POST", { role, text }),
  clearVoiceHistory: () => request<{ deleted: true }>("/api/voice/history", "DELETE"),
  mailView: (accountId: number, gmailId: string) => request<MailView>(`/api/mail/view?account=${accountId}&gmail=${encodeURIComponent(gmailId)}`),
  stt: (audio: string) => request<{ text: string }>("/api/voice/stt", "POST", { audio }),
  contacts: () => request<{ items: Contact[] }>("/api/contacts"),
  saveContactNotes: (id: number, notes: string) => request<{ ok: true }>(`/api/contacts/${id}`, "PATCH", { notes }),
  deleteContact: (id: number) => request<{ deleted: true }>(`/api/contacts/${id}`, "DELETE"),
  calendar: (from: number, to: number) => request<{ items: CalendarItem[] }>(`/api/calendar?from=${from}&to=${to}`),
  calendarFeed: () => request<{ url: string }>("/api/calendar/feed"),
  resetCalendarFeed: () => request<{ url: string }>("/api/calendar/feed/reset", "POST"),
  setDeadlineDone: (id: number, done: boolean) => request<{ ok: true }>(`/api/calendar/deadlines/${id}`, "PATCH", { done }),
  chat: (message: string, history: { role: "user" | "assistant"; text: string }[]) => request<{ reply: string; action: ChatAction | null }>("/api/chat", "POST", { message, history }),
  recheckMail: () => request<{ queued: number }>("/api/mail/recheck", "POST"),
  syncNow: () => request<{ ran: boolean; reason?: string; pending: number }>("/api/sync", "POST"),
  recentEvents: () => request<{ items: RecentEvent[] }>("/api/events/recent"),
};
