/**
 * Spreadsheet -> task mapping engine. Pure functions, shared by the browser (preview/import)
 * and the tests. Handles: unknown templates, headers not on the first row, English/French
 * header names, free-form status/priority values, Excel serial dates and dd/mm vs mm/dd dates.
 */
import { DEFAULT_STATUS, DONE_STATUS, type Priority, PRIORITIES, type Status, STATUSES, todayISO } from './domain.js';

export type Cell = string | number | boolean | Date | null | undefined;
export type FieldKey =
  | 'title'
  | 'description'
  | 'status'
  | 'priority'
  | 'assignee'
  | 'createdBy'
  | 'startDate'
  | 'dueDate'
  | 'category'
  | 'link';

export interface FieldDef {
  key: FieldKey;
  label: string;
  required?: boolean;
  /** Normalized synonyms. Earlier = stronger. */
  synonyms: string[];
}

export const FIELDS: FieldDef[] = [
  {
    key: 'title',
    label: 'Title',
    required: true,
    synonyms: ['title', 'task', 'task name', 'name', 'subject', 'summary', 'titre', 'tache', 'nom', 'sujet', 'intitule', 'issue', 'item', 'ticket', 'story', 'bug', 'libelle', 'objet', 'resume'],
  },
  {
    key: 'description',
    label: 'Description',
    synonyms: ['description', 'details', 'detail', 'notes', 'note', 'comment', 'comments', 'body', 'content', 'commentaire', 'commentaires', 'remarques', 'remarque', 'contenu'],
  },
  {
    key: 'status',
    label: 'Status',
    synonyms: ['status', 'state', 'statut', 'etat', 'stage', 'progress', 'column', 'list', 'avancement', 'workflow'],
  },
  { key: 'priority', label: 'Priority', synonyms: ['priority', 'priorite', 'prio', 'severity', 'importance', 'urgency', 'urgence', 'criticite', 'gravite'] },
  {
    key: 'assignee',
    label: 'Assignee',
    synonyms: ['assigned to', 'assignee', 'assignees', 'owner', 'developer', 'dev', 'assigned', 'responsible', 'responsable', 'assigne a', 'assigne', 'attribue a', 'personnes affectees', 'personne affectee', 'affecte a', 'proprietaire', 'developpeur', 'resource', 'ressource', 'who', 'member'],
  },
  { key: 'createdBy', label: 'Created by', synonyms: ['created by', 'creator', 'author', 'reporter', 'reported by', 'opened by', 'cree par', 'auteur', 'createur', 'demandeur', 'requester'] },
  { key: 'startDate', label: 'Start date', synonyms: ['start date', 'start', 'started', 'begin', 'date de debut', 'debut', 'date debut', 'start on', 'kickoff'] },
  {
    key: 'dueDate',
    label: 'Due date',
    synonyms: ['due date', 'due', 'deadline', 'due on', 'end date', 'target date', 'echeance', 'date d echeance', 'date echeance', 'date limite', 'date de fin', 'fin', 'end', 'finish', 'eta', 'delivery date', 'livraison'],
  },
  {
    key: 'category',
    label: 'Module / Category',
    synonyms: ['module', 'category', 'categorie', 'component', 'composant', 'area', 'project', 'projet', 'epic', 'feature', 'domain', 'domaine', 'section', 'group', 'groupe', 'type', 'tags', 'tag', 'labels', 'label', 'etiquettes', 'etiquette', 'emplacement', 'location', 'sprint', 'lot'],
  },
  { key: 'link', label: 'Link / URL', synonyms: ['link', 'url', 'lien', 'href', 'reference', 'web link', 'jira', 'clickup', 'ticket url'] },
];

export const FIELD_KEYS = FIELDS.map((f) => f.key);

export function normalizeHeader(s: unknown): string {
  return String(s ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/�/g, '') // undecodable characters from legacy encodings
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (!m || !n) return m || n;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

/** 0..1 confidence that a header means a given field. */
export function headerScore(header: string, field: FieldDef): number {
  const h = normalizeHeader(header);
  if (!h) return 0;
  // Characters lost to a legacy encoding (e.g. "Priorit\uFFFD") act as single-character wildcards.
  const wild = String(header).includes('\uFFFD')
    ? new RegExp('^' + String(header).split('\uFFFD').map((p) => normalizeHeader(p).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[a-z]') + '$')
    : null;
  let best = 0;
  field.synonyms.forEach((syn, i) => {
    const rankPenalty = Math.min(i, 20) * 0.002;
    let s = 0;
    if (h === syn) s = 1;
    else if (wild?.test(syn)) s = 0.9;
    else {
      const words = h.split(' ');
      const synWords = syn.split(' ');
      if (synWords.length > 1 ? (` ${h} `).includes(` ${syn} `) : words.includes(syn)) s = 0.8; // e.g. "Task Title", "Due date (planned)"
      else if (syn.length >= 5 && (h.startsWith(syn) || syn.startsWith(h)) && h.length >= 4) s = 0.7;
      else {
        const dist = levenshtein(h, syn);
        const sim = 1 - dist / Math.max(h.length, syn.length);
        if (sim >= 0.75 && Math.max(h.length, syn.length) >= 4) s = 0.6 * sim;
      }
    }
    best = Math.max(best, s - rankPenalty);
  });
  return Math.max(0, best);
}

export type Mapping = Record<FieldKey, number | null>;

export const emptyMapping = (): Mapping => Object.fromEntries(FIELD_KEYS.map((k) => [k, null])) as Mapping;

/** Assigns each field the best-scoring column, never using a column twice. */
export function autoMap(headers: string[], sample: Cell[][] = []): { mapping: Mapping; confidence: Partial<Record<FieldKey, number>> } {
  const candidates: { field: FieldKey; col: number; score: number }[] = [];
  headers.forEach((h, col) => {
    for (const f of FIELDS) {
      let score = headerScore(h, f);
      if (score > 0 && f.key === 'link' && sample.some((r) => /^https?:\/\//i.test(String(r[col] ?? '')))) score += 0.2;
      if (score > 0 && (f.key === 'dueDate' || f.key === 'startDate')) {
        const values = sample.map((r) => r[col]).filter((v) => v !== null && v !== undefined && v !== '');
        if (values.length && values.every((v) => parseDate(v).value === null)) score -= 0.3;
      }
      if (score >= 0.45) candidates.push({ field: f.key, col, score });
    }
  });
  candidates.sort((a, b) => b.score - a.score);
  const mapping = emptyMapping();
  const confidence: Partial<Record<FieldKey, number>> = {};
  const used = new Set<number>();
  for (const c of candidates) {
    if (mapping[c.field] !== null || used.has(c.col)) continue;
    mapping[c.field] = c.col;
    confidence[c.field] = Math.min(1, c.score);
    used.add(c.col);
  }
  // No obvious title column: use the first column with mostly long text.
  if (mapping.title === null) {
    let bestCol: number | null = null;
    let bestLen = 0;
    headers.forEach((_, col) => {
      if (used.has(col)) return;
      const lens = sample.map((r) => (typeof r[col] === 'string' ? (r[col] as string).length : 0));
      const avg = lens.reduce((a, b) => a + b, 0) / Math.max(1, lens.length);
      if (avg > bestLen) [bestLen, bestCol] = [avg, col];
    });
    if (bestCol !== null && bestLen >= 3) {
      mapping.title = bestCol;
      confidence.title = 0.3;
    }
  }
  return { mapping, confidence };
}

/** Finds the header row among the first rows (sheets often have a title or blank rows above it). */
export function detectHeaderRow(rows: Cell[][], maxScan = 15): number {
  let best = 0;
  let bestScore = -1;
  for (let i = 0; i < Math.min(rows.length, maxScan); i++) {
    const cells = rows[i] ?? [];
    const texts = cells.filter((c) => typeof c === 'string' && c.trim());
    if (texts.length < 1) continue;
    let score = 0;
    for (const c of texts) score += Math.max(...FIELDS.map((f) => headerScore(String(c), f)));
    score += texts.length * 0.05; // prefer wide rows on ties
    if (score > bestScore + 0.25) {
      best = i;
      bestScore = score;
    }
  }
  return best;
}

// ---------------------------------------------------------------- value normalization

const STATUS_WORDS: [Status, string[]][] = [
  ['completed', ['done', 'completed', 'complete', 'closed', 'resolved', 'finished', 'fixed', 'delivered', 'released', 'deployed', 'shipped', 'validated', 'termine', 'terminee', 'fini', 'fait', 'clos', 'cloture', 'ferme', 'resolu', 'livre', 'valide', 'ok', 'accepted', 'verified']],
  ['standby', ['standby', 'stand by', 'blocked', 'blocker', 'on hold', 'hold', 'waiting', 'paused', 'stuck', 'impediment', 'bloque', 'bloquee', 'en attente', 'suspendu', 'suspended', 'cancelled', 'canceled', 'annule', 'rejected', 'wont fix', 'deferred']],
  ['answered', ['answered', 'replied', 'responded', 'repondu']],
  ['feedback', ['feedback', 'needs feedback', 'awaiting feedback', 'retour', 'retours', 'needs info', 'need info', 'question', 'clarification']],
  ['dev_completed', ['dev completed', 'dev complete', 'dev done', 'in review', 'review', 'reviewing', 'code review', 'qa', 'testing', 'in test', 'test', 'to test', 'to validate', 'validation', 'verify', 'verification', 'ready for qa', 'ready for test', 'en revue', 'revue', 'a tester', 'en test', 'a valider', 'recette', 'en recette', 'pending review', 'uat', 'staging']],
  ['in_progress', ['in progress', 'progress', 'doing', 'wip', 'started', 'ongoing', 'active', 'working', 'development', 'in development', 'dev', 'implementing', 'en cours', 'encours', 'en developpement', 'demarre', 'reopened', 'reopen', 'rouvert']],
  ['new', ['new', 'to do', 'todo', 'open', 'backlog', 'not started', 'pending', 'planned', 'ready', 'queued', 'created', 'a faire', 'nouveau', 'nouvelle', 'ouvert', 'non commence', 'planifie', 'idea', 'proposed']],
];

export function normalizeStatus(v: Cell): Status | null {
  const s = normalizeHeader(v);
  if (!s) return null;
  if ((STATUSES as readonly string[]).includes(s.replace(/ /g, '_'))) return s.replace(/ /g, '_') as Status;
  for (const [status, words] of STATUS_WORDS) if (words.includes(s)) return status;
  // Partial match on whole words, longest synonym first ("dev completed" before "completed").
  const all = STATUS_WORDS.flatMap(([st, ws]) => ws.map((w) => [st, w] as const)).sort((a, b) => b[1].length - a[1].length);
  for (const [status, w] of all) if (` ${s} `.includes(` ${w} `)) return status;
  if (s === '100' || s === '100%') return DONE_STATUS;
  return null;
}

const PRIORITY_WORDS: [Priority, string[]][] = [
  ['critical', ['critical', 'critique', 'urgent', 'urgente', 'blocker', 'bloquant', 'bloquante', 'highest', 'p0', 'showstopper', 'severe', 'emergency', 'immediate', 'tres haute', 'very high', 'majeur critique']],
  ['high', ['high', 'haute', 'haut', 'elevee', 'eleve', 'important', 'importante', 'major', 'majeur', 'majeure', 'p1', 'higher']],
  ['medium', ['medium', 'normal', 'normale', 'moyenne', 'moyen', 'med', 'mid', 'moderate', 'standard', 'p2', 'average']],
  ['low', ['low', 'basse', 'bas', 'faible', 'minor', 'mineur', 'mineure', 'trivial', 'lowest', 'p3', 'p4', 'nice to have', 'cosmetic', 'lower']],
];

export function normalizePriority(v: Cell): Priority | null {
  if (typeof v === 'number') {
    // 1..4 / 1..5 scales: 1 = most important is the common convention.
    if (v <= 1) return 'critical';
    if (v === 2) return 'high';
    if (v === 3) return 'medium';
    return 'low';
  }
  const s = normalizeHeader(v);
  if (!s) return null;
  if ((PRIORITIES as readonly string[]).includes(s)) return s as Priority;
  for (const [p, words] of PRIORITY_WORDS) if (words.includes(s)) return p;
  for (const [p, words] of PRIORITY_WORDS) if (words.some((w) => ` ${s} `.includes(` ${w} `))) return p;
  if (/^[1-5]$/.test(s)) return normalizePriority(Number(s));
  return null;
}

// ---------------------------------------------------------------- dates

const pad = (n: number) => String(n).padStart(2, '0');
const validYMD = (y: number, m: number, d: number) => {
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1) return false;
  return d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
};
const ymd = (y: number, m: number, d: number) => (validYMD(y, m, d) ? `${y}-${pad(m)}-${pad(d)}` : null);

export type DateOrder = 'dmy' | 'mdy';

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, janvier: 1, janv: 1, feb: 2, february: 2, fevrier: 2, fev: 2, mar: 3, march: 3, mars: 3,
  apr: 4, april: 4, avril: 4, avr: 4, may: 5, mai: 5, jun: 6, june: 6, juin: 6, jul: 7, july: 7, juillet: 7, juil: 7,
  aug: 8, august: 8, aout: 8, sep: 9, sept: 9, september: 9, septembre: 9, oct: 10, october: 10, octobre: 10,
  nov: 11, november: 11, novembre: 11, dec: 12, december: 12, decembre: 12,
};

/** Parses a cell into YYYY-MM-DD. `order` decides ambiguous numeric dates like 03/04/2026. */
export function parseDate(v: Cell, order: DateOrder = 'dmy'): { value: string | null; invalid: boolean } {
  if (v === null || v === undefined || v === '') return { value: null, invalid: false };
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return { value: null, invalid: true };
    // SheetJS creates dates at local midnight; using local parts avoids off-by-one in negative UTC offsets.
    return { value: ymd(v.getFullYear(), v.getMonth() + 1, v.getDate()), invalid: false };
  }
  if (typeof v === 'number') {
    // Excel serial date (days since 1899-12-30). Accept a sensible range only.
    if (v > 20000 && v < 80000) {
      const d = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000);
      return { value: ymd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()), invalid: false };
    }
    return { value: null, invalid: true };
  }
  const s = String(v).trim();
  if (!s) return { value: null, invalid: false };
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/);
  if (m) {
    const r = ymd(+m[1], +m[2], +m[3]);
    return { value: r, invalid: !r };
  }
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})(?:[ T,].*)?$/);
  if (m) {
    let a = +m[1];
    let b = +m[2];
    let y = +m[3];
    if (y < 100) y += 2000;
    if (a > 12 && b <= 12) order = 'dmy';
    else if (b > 12 && a <= 12) order = 'mdy';
    if (order === 'mdy') [a, b] = [b, a];
    const r = ymd(y, b, a);
    return { value: r, invalid: !r };
  }
  // "15 Dec 2026", "December 15, 2026", "15 décembre 2026"
  const t = normalizeHeader(s).split(' ');
  if (t.length >= 3) {
    const nums = t.filter((x) => /^\d+$/.test(x)).map(Number);
    const mon = t.map((x) => MONTHS[x]).find(Boolean);
    const year = nums.find((n) => n > 1900);
    const day = nums.find((n) => n >= 1 && n <= 31);
    if (mon && year && day) {
      const r = ymd(year, mon, day);
      return { value: r, invalid: !r };
    }
  }
  if (/^(today|aujourd hui)$/.test(normalizeHeader(s))) return { value: todayISO(), invalid: false };
  return { value: null, invalid: true };
}

/** Guesses whether numeric dates in these columns are day-first or month-first. */
export function detectDateOrder(values: Cell[]): DateOrder {
  let dmy = 0;
  let mdy = 0;
  for (const v of values) {
    const m = typeof v === 'string' && v.trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/);
    if (!m) continue;
    if (+m[1] > 12) dmy++;
    else if (+m[2] > 12) mdy++;
  }
  return mdy > dmy ? 'mdy' : 'dmy';
}

// ---------------------------------------------------------------- building rows

export interface ImportOptions {
  mapping: Mapping;
  dateOrder: DateOrder;
  /** Source value (normalized) -> status, set by the user in the preview. Overrides auto detection. */
  statusOverrides?: Record<string, Status>;
  priorityOverrides?: Record<string, Priority>;
  defaultStatus?: Status;
  defaultPriority?: Priority;
  /** Append unmapped, non-empty columns to the description ("Header: value"). */
  appendUnmapped?: boolean;
  /** Use only the first person when the assignee cell lists several (comma/semicolon separated). */
  firstAssigneeOnly?: boolean;
}

export interface PreparedRow {
  /** Index of the row in the sheet data (after the header). */
  source: number;
  task: {
    title: string;
    description: string | null;
    status: Status;
    priority: Priority;
    assignee: string | null;
    createdBy: string | null;
    category: string | null;
    link: string | null;
    startDate: string | null;
    dueDate: string | null;
  };
  errors: string[];
  warnings: string[];
}

const text = (v: Cell): string => {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return parseDate(v).value ?? '';
  return String(v).replace(/\s+/g, ' ').trim();
};

export function prepareRows(headers: string[], data: Cell[][], opts: ImportOptions): PreparedRow[] {
  const { mapping } = opts;
  const get = (row: Cell[], f: FieldKey) => (mapping[f] === null ? undefined : row[mapping[f]!]);
  const mappedCols = new Set(Object.values(mapping).filter((c): c is number => c !== null));
  const out: PreparedRow[] = [];

  data.forEach((row, source) => {
    if (!row || row.every((c) => text(c) === '')) return; // skip blank lines
    const errors: string[] = [];
    const warnings: string[] = [];
    let title = text(get(row, 'title'));
    if (!title) errors.push('Missing title');
    if (title.length > 500) {
      warnings.push('Title truncated to 500 characters');
      title = title.slice(0, 500);
    }

    let description = mapping.description === null ? '' : String(get(row, 'description') ?? '').trim();
    if (opts.appendUnmapped) {
      const extra = headers
        .map((h, i) => (mappedCols.has(i) || !text(h) ? null : [text(h), text(row[i])]))
        .filter((x): x is string[] => !!x && !!x[1])
        .map(([h, v]) => `${h}: ${v}`);
      if (extra.length) description = [description, extra.join('\n')].filter(Boolean).join('\n\n');
    }

    const rawStatus = get(row, 'status');
    let status: Status | null = null;
    if (text(rawStatus)) {
      status = opts.statusOverrides?.[normalizeHeader(rawStatus)] ?? normalizeStatus(rawStatus);
      if (!status) warnings.push(`Unknown status "${text(rawStatus)}", using ${opts.defaultStatus ?? DEFAULT_STATUS}`);
    }
    const rawPriority = get(row, 'priority');
    let priority: Priority | null = null;
    if (text(rawPriority)) {
      priority = opts.priorityOverrides?.[normalizeHeader(rawPriority)] ?? normalizePriority(rawPriority);
      if (!priority) warnings.push(`Unknown priority "${text(rawPriority)}", using ${opts.defaultPriority ?? 'medium'}`);
    }

    const date = (f: 'startDate' | 'dueDate', label: string) => {
      const raw = get(row, f);
      const r = parseDate(raw, opts.dateOrder);
      if (r.invalid) warnings.push(`Invalid ${label} "${text(raw)}" ignored`);
      return r.value;
    };
    const startDate = date('startDate', 'start date');
    const dueDate = date('dueDate', 'due date');
    if (startDate && dueDate && dueDate < startDate) warnings.push('Due date is before the start date');

    let assignee = text(get(row, 'assignee')) || null;
    if (assignee && opts.firstAssigneeOnly !== false) {
      const parts = assignee.split(/\s*[,;/]\s*|\s+&\s+/).filter(Boolean);
      if (parts.length > 1) warnings.push(`Several assignees, kept "${parts[0]}"`);
      assignee = parts[0] ?? null;
    }
    if (assignee && assignee.length > 80) assignee = assignee.slice(0, 80);
    let link = text(get(row, 'link')) || null;
    if (link && !/^https?:\/\//i.test(link)) {
      if (/^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(link)) link = `https://${link}`;
      else {
        warnings.push(`Ignored link "${link.slice(0, 40)}" (not a URL)`);
        link = null;
      }
    }

    out.push({
      source,
      task: {
        title,
        description: description ? description.slice(0, 20000) : null,
        status: status ?? opts.defaultStatus ?? DEFAULT_STATUS,
        priority: priority ?? opts.defaultPriority ?? 'medium',
        assignee,
        createdBy: text(get(row, 'createdBy')).slice(0, 80) || null,
        category: text(get(row, 'category')).slice(0, 200) || null,
        link,
        startDate,
        dueDate,
      },
      errors,
      warnings,
    });
  });
  return out;
}

/** Distinct raw values of a column, normalized, with counts (for the value-mapping UI). */
export function distinctValues(data: Cell[][], col: number | null): { key: string; label: string; count: number }[] {
  if (col === null) return [];
  const m = new Map<string, { key: string; label: string; count: number }>();
  for (const row of data) {
    const label = text(row[col]);
    if (!label) continue;
    const key = normalizeHeader(label);
    const e = m.get(key) ?? { key, label, count: 0 };
    e.count++;
    m.set(key, e);
  }
  return [...m.values()].sort((a, b) => b.count - a.count);
}

/** Decodes uploaded CSV/TSV bytes: UTF-8 (with/without BOM), UTF-16 BOM, else Windows-1252. */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}
