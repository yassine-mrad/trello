/** Generates example spreadsheets with different layouts in ./samples (npm run samples). */
import fs from 'node:fs';
import * as XLSX from 'xlsx';

XLSX.set_fs(fs); // required for writeFile in the ESM build
fs.mkdirSync('samples', { recursive: true });
const d = (offset: number) => new Date(Date.now() + offset * 86400000);

function write(file: string, sheets: Record<string, unknown[][]>, bookType: XLSX.BookType = 'xlsx') {
  const wb = XLSX.utils.book_new();
  for (const [name, aoa] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa, { cellDates: true }), name);
  XLSX.writeFile(wb, `samples/${file}`, { bookType });
  console.log('wrote samples/' + file);
}

// 1. Classic English tracker with real date cells.
write('team-tasks.xlsx', {
  Tasks: [
    ['Task', 'Details', 'Status', 'Priority', 'Owner', 'Start Date', 'Deadline', 'Module'],
    ['Set up CI pipeline', 'GitHub Actions: lint, test, build', 'Done', 'High', 'alice', d(-10), d(-3), 'DevOps'],
    ['Design login screen', 'Figma mockups for web and mobile', 'In Review', 'Medium', 'bob', d(-6), d(1), 'Auth'],
    ['Password reset flow', 'Email link + expiry', 'In Progress', 'Critical', 'alice', d(-2), d(4), 'Auth'],
    ['Export tasks to CSV', '', 'To Do', 'Low', '', null, d(14), 'Reports'],
    ['Fix timezone bug in reports', 'Dates shift by one day for UTC-5 users', 'Blocked', 'High', 'carol', d(-4), d(-1), 'Reports'],
  ],
});

// 2. French layout with a title row, text dates (dd/mm/yyyy) and free-form values.
const fr = (x: Date) => x.toLocaleDateString('fr-FR');
write('suivi-anomalies.xlsx', {
  Résumé: [['Suivi des anomalies — export'], ['Généré automatiquement']],
  Anomalies: [
    ['Suivi des anomalies — Sprint 12'],
    [],
    ['Intitulé', 'Statut', 'Priorité', 'Assigné à', 'Échéance', 'Catégorie', 'Lien'],
    ["Écran d'accueil : traduction manquante", 'Nouveau', 'Normale', 'sara', fr(d(3)), 'UI', 'https://example.com/t/1'],
    ['Crash au défilement de la liste', 'En cours', 'Urgente', 'karim', fr(d(-2)), 'Fonctionnel', ''],
    ['Filtre par montant ne fonctionne pas', 'À tester', 'Haute', 'sara, karim', fr(d(5)), 'Fonctionnel', ''],
    ['Ajuster la police du bouton', 'Terminé', 'Basse', 'lina', fr(d(-7)), 'UI', ''],
  ],
});

// 3. Minimal CSV with unusual headers.
fs.writeFileSync(
  'samples/minimal.csv',
  ['Subject;State;Severity;Assigned To;Due', 'Renew SSL certificate;open;P1;ops-team;2027-01-15', 'Archive old projects;backlog;minor;;', 'Quarterly review deck;wip;normal;dana;2027-01-05'].join('\n'),
);
console.log('wrote samples/minimal.csv');
