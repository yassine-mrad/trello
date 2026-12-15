import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import {
  autoMap,
  decodeText,
  detectDateOrder,
  headerScore,
  FIELDS,
  normalizePriority,
  normalizeStatus,
  parseDate,
  prepareRows,
} from '../src/shared/importMapping';
import { parseWorkbook } from '../src/shared/sheet';

const xlsxBytes = (aoa: unknown[][], sheet = 'Sheet1') => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa, { cellDates: true }), sheet);
  return new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }));
};
const fieldOf = (headers: string[], field: string) => {
  const { mapping } = autoMap(headers);
  const col = mapping[field as keyof typeof mapping];
  return col === null ? null : headers[col];
};

describe('header detection', () => {
  it('maps common English headers', () => {
    const h = ['Task', 'Details', 'State', 'Priority', 'Owner', 'Created By', 'Start Date', 'Deadline', 'Module'];
    const { mapping } = autoMap(h);
    expect(mapping).toEqual({ title: 0, description: 1, status: 2, priority: 3, assignee: 4, createdBy: 5, startDate: 6, dueDate: 7, category: 8, link: null });
  });

  it('maps slightly different / decorated headers', () => {
    const h = ['Subject', 'Assigned To', 'Due date (planned)', 'Category', 'Severity', 'Notes', 'Current Status', 'URL'];
    expect(fieldOf(h, 'title')).toBe('Subject');
    expect(fieldOf(h, 'assignee')).toBe('Assigned To');
    expect(fieldOf(h, 'dueDate')).toBe('Due date (planned)');
    expect(fieldOf(h, 'category')).toBe('Category');
    expect(fieldOf(h, 'priority')).toBe('Severity');
    expect(fieldOf(h, 'description')).toBe('Notes');
    expect(fieldOf(h, 'status')).toBe('Current Status');
    expect(fieldOf(h, 'link')).toBe('URL');
  });

  it('maps French ClickUp-style export headers, including mis-decoded accents', () => {
    const h = ['Nom', 'Statut', 'Personnes affectées', 'Priorité', 'Estimation (h)', 'Début', 'Échéance', 'Étiquettes', 'Lien ClickUp', 'Emplacement'];
    expect(fieldOf(h, 'title')).toBe('Nom');
    expect(fieldOf(h, 'status')).toBe('Statut');
    expect(fieldOf(h, 'assignee')).toBe('Personnes affectées');
    expect(fieldOf(h, 'priority')).toBe('Priorité');
    expect(fieldOf(h, 'startDate')).toBe('Début');
    expect(fieldOf(h, 'dueDate')).toBe('Échéance');
    expect(fieldOf(h, 'link')).toBe('Lien ClickUp');
    expect(fieldOf(h, 'category')).not.toBeNull();
    const broken = ['Nom', 'Priorit�', '�ch�ance', 'D�but'];
    expect(fieldOf(broken, 'priority')).toBe('Priorit�');
    expect(fieldOf(broken, 'dueDate')).toBe('�ch�ance');
    expect(fieldOf(broken, 'startDate')).toBe('D�but');
  });

  it('never maps one column to two fields and ignores junk', () => {
    const h = ['ID', 'Foo', 'Bar', 'Ticket', 'Whatever'];
    const { mapping } = autoMap(h);
    const cols = Object.values(mapping).filter((c) => c !== null);
    expect(new Set(cols).size).toBe(cols.length);
    expect(mapping.title).toBe(3);
    expect(headerScore('Foo', FIELDS[0])).toBe(0);
  });

  it('falls back to the longest text column when no header looks like a title', () => {
    const h = ['Ref', 'Col B', 'Col C'];
    const sample = [['A-1', 'Fix login on Safari', 'x'], ['A-2', 'Add export button to list', 'y']];
    expect(autoMap(h, sample).mapping.title).toBe(1);
  });
});

describe('value normalization', () => {
  it.each([
    // The exact values used in the team's spreadsheet map 1:1.
    ['new', 'new'], ['in progress', 'in_progress'], ['dev completed', 'dev_completed'], ['feedback', 'feedback'],
    ['answered', 'answered'], ['completed', 'completed'], ['standby', 'standby'],
    ['Dev Completed', 'dev_completed'], ['dev_completed', 'dev_completed'], ['STANDBY', 'standby'],
    // Common synonyms from other tools.
    ['To Do', 'new'], ['Backlog', 'new'], ['À faire', 'new'],
    ['WIP', 'in_progress'], ['en cours', 'in_progress'],
    ['QA', 'dev_completed'], ['In review', 'dev_completed'],
    ['Needs info', 'feedback'], ['Replied', 'answered'],
    ['Done', 'completed'], ['Terminé', 'completed'], ['closed', 'completed'],
    ['Blocked', 'standby'], ['On hold', 'standby'], ['bloqué', 'standby'],
  ])('status %s -> %s', (v, s) => expect(normalizeStatus(v)).toBe(s));

  it('returns null for unknown statuses', () => expect(normalizeStatus('purple')).toBeNull());

  it.each([
    ['Low', 'low'], ['Basse', 'low'], ['minor', 'low'], ['Normale', 'medium'], ['Medium', 'medium'],
    ['Haute', 'high'], ['High', 'high'], ['P1', 'high'], ['Urgente', 'critical'], ['Critical', 'critical'], ['blocker', 'critical'],
  ])('priority %s -> %s', (v, p) => expect(normalizePriority(v)).toBe(p));

  it('maps numeric priorities (1 = most important)', () => {
    expect(normalizePriority(1)).toBe('critical');
    expect(normalizePriority(3)).toBe('medium');
    expect(normalizePriority('4')).toBe('low');
  });
});

describe('dates', () => {
  it('parses many formats', () => {
    expect(parseDate('2026-12-14').value).toBe('2026-12-14');
    expect(parseDate('14/12/2026').value).toBe('2026-12-14');
    expect(parseDate('11/12/2026', 'dmy').value).toBe('2026-12-11');
    expect(parseDate('11/12/2026', 'mdy').value).toBe('2026-11-12');
    expect(parseDate('12/31/2026', 'dmy').value).toBe('2026-12-31'); // unambiguous wins
    expect(parseDate('15 Dec 2026').value).toBe('2026-12-15');
    expect(parseDate('3 janvier 2027').value).toBe('2027-01-03');
    expect(parseDate(46371).value).toBe('2026-12-15'); // Excel serial
    expect(parseDate(new Date(2026, 11, 15)).value).toBe('2026-12-15');
  });

  it('flags invalid dates without throwing', () => {
    expect(parseDate('31/02/2026')).toEqual({ value: null, invalid: true });
    expect(parseDate('soon')).toEqual({ value: null, invalid: true });
    expect(parseDate('')).toEqual({ value: null, invalid: false });
  });

  it('detects day-first vs month-first columns', () => {
    expect(detectDateOrder(['11/12/2026', '14/12/2026'])).toBe('dmy');
    expect(detectDateOrder(['12/14/2026', '01/02/2026'])).toBe('mdy');
  });
});

describe('workbook parsing', () => {
  it('reads an .xlsx with a title row above the header and real date cells', () => {
    const bytes = xlsxBytes([
      ['Sprint 12 – task export'],
      [],
      ['Title', 'Status', 'Priority', 'Assignee', 'Due Date'],
      ['Write API docs', 'In Progress', 'High', 'alice', new Date(2026, 11, 20)],
      ['Fix crash', 'Blocked', 'Critical', 'bob', new Date(2026, 11, 1)],
      [null, null, null, null, null],
      ['', 'Done', 'Low', 'carol', null], // missing title
    ]);
    const { sheets } = parseWorkbook(bytes, 'tasks.xlsx');
    expect(sheets[0].headerRow).toBe(2); // 0-based: spreadsheet row 3
    expect(sheets[0].dataRows).toBe(3);
    expect(sheets[0].headers).toEqual(['Title', 'Status', 'Priority', 'Assignee', 'Due Date']);
    const { mapping } = autoMap(sheets[0].headers, sheets[0].rows);
    const rows = prepareRows(sheets[0].headers, sheets[0].rows, { mapping, dateOrder: 'dmy' });
    expect(rows).toHaveLength(3);
    expect(rows[0].task).toMatchObject({ title: 'Write API docs', status: 'in_progress', priority: 'high', assignee: 'alice', dueDate: '2026-12-20' });
    expect(rows[1].task).toMatchObject({ status: 'standby', priority: 'critical', dueDate: '2026-12-01' });
    expect(rows[2].errors).toContain('Missing title');
  });

  it('reads a semicolon CSV in Windows-1252 (French ClickUp export)', () => {
    const csv = [
      'Nom;Statut;Personnes affectées;Priorité;Estimation (h);Début;Échéance;Étiquettes;Lien ClickUp;;;Emplacement',
      '"[iOS] Bouton ""Ouvrir"" à ajuster";dev completed;jane.doe;Basse;2;11/12/2026;14/12/2026;ui, ux;https://app.clickup.com/t/abc;;;Lot 3 / Bugs',
      'Écran de connexion à traduire;new;;Haute;;;;fonctionnel;;;;Lot 3 / Bugs',
      'Crash au défilement;standby;john.roe, jane.doe;Urgente;3;14/12/2026;31/12/2026;;;;;',
    ].join('\r\n');
    const bytes = new Uint8Array(Buffer.from(csv, 'latin1'));
    expect(decodeText(bytes)).toContain('Échéance');
    const { sheets } = parseWorkbook(bytes, 'export.csv');
    const s = sheets[0];
    expect(s.headers[0]).toBe('Nom');
    expect(s.headers).toHaveLength(12);
    const { mapping } = autoMap(s.headers, s.rows);
    const rows = prepareRows(s.headers, s.rows, { mapping, dateOrder: detectDateOrder(s.rows.map((r) => r[6])), appendUnmapped: true });
    expect(rows).toHaveLength(3);
    expect(rows[0].task).toMatchObject({
      title: '[iOS] Bouton "Ouvrir" à ajuster',
      status: 'dev_completed',
      priority: 'low',
      assignee: 'jane.doe',
      startDate: '2026-12-11',
      dueDate: '2026-12-14',
      link: 'https://app.clickup.com/t/abc',
    });
    expect(rows[0].task.description).toContain('Estimation (h): 2');
    expect(rows[1].task).toMatchObject({ title: 'Écran de connexion à traduire', status: 'new', priority: 'high', assignee: null });
    expect(rows[2].task).toMatchObject({ status: 'standby', priority: 'critical', assignee: 'john.roe', dueDate: '2026-12-31' });
    expect(rows[2].warnings.join()).toMatch(/Several assignees/);
  });

  it('applies user overrides for status and priority values', () => {
    const headers = ['Task', 'Stage', 'Prio'];
    const data = [['A', 'Sprint ready', 'Z'], ['B', 'Parked', 'Y']];
    const { mapping } = autoMap(headers, data);
    const rows = prepareRows(headers, data, {
      mapping,
      dateOrder: 'dmy',
      statusOverrides: { 'sprint ready': 'in_progress', parked: 'standby' },
      priorityOverrides: { z: 'critical' },
    });
    expect(rows[0].task.status).toBe('in_progress');
    expect(rows[1].task.status).toBe('standby');
    expect(rows[0].task.priority).toBe('critical');
    expect(rows[1].task.priority).toBe('medium');
    expect(rows[1].warnings.join()).toMatch(/Unknown priority/);
  });

  it('reads multiple sheets and legacy .xls', () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Summary'], ['x']]), 'Info');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Issue', 'Owner'], ['Upgrade Node', 'dan']]), 'Backlog');
    const bytes = new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'biff8' }));
    const { sheets } = parseWorkbook(bytes, 'old.xls');
    expect(sheets.map((s) => s.name)).toEqual(['Info', 'Backlog']);
    const b = sheets[1];
    const rows = prepareRows(b.headers, b.rows, { mapping: autoMap(b.headers, b.rows).mapping, dateOrder: 'dmy' });
    expect(rows[0].task).toMatchObject({ title: 'Upgrade Node', assignee: 'dan' });
  });
});
