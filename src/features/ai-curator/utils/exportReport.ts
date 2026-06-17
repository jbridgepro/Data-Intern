import type { CurationRun, CuratedFile } from '../types';

// ── JSON export ───────────────────────────────────────────────────────────────

export function exportAsJSON(run: CurationRun): void {
  const json = JSON.stringify(run, null, 2);
  triggerDownload(
    new Blob([json], { type: 'application/json' }),
    `curation-report-${run.id}.json`
  );
}

// ── CSV export ────────────────────────────────────────────────────────────────

const CSV_COLUMNS = [
  'fileName', 'folder', 'staffDecision',
  'overall', 'technical', 'composition', 'subject',
  'serviceFit', 'deliverableReadiness', 'uniqueness', 'editPotential',
  'aiConfidence', 'automationConfidence',
  'wasReviewedByAI', 'wasAutoSorted',
  'reasonTags', 'explanation',
  'filePath', 'fileSizeBytes', 'mimeType', 'width', 'height',
] as const;

function csvCell(v: unknown): string {
  const s = v === undefined || v === null ? '' : String(v);
  // Escape quotes and wrap in quotes if needed
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function fileToCSVRow(file: CuratedFile): string {
  return [
    file.fileName,
    file.suggestedFolder,
    file.staffDecision ?? 'pending',
    file.scores.overall,
    file.scores.technicalQuality,
    file.scores.composition,
    file.scores.subjectQuality,
    file.scores.serviceFit,
    file.scores.deliverableReadiness,
    file.scores.uniqueness,
    file.scores.editPotential,
    file.scores.aiConfidence ?? '',
    file.scores.automationConfidence ?? '',
    file.wasReviewedByAI,
    file.wasAutoSorted,
    file.reasonTags.join('; '),
    file.explanation,
    file.filePath,
    file.fileSizeBytes,
    file.mimeType,
    file.width,
    file.height,
  ].map(csvCell).join(',');
}

export function exportAsCSV(run: CurationRun): void {
  const header = CSV_COLUMNS.join(',');
  const rows = run.allResults.map(fileToCSVRow);
  const csv = [header, ...rows].join('\n');
  triggerDownload(
    new Blob([csv], { type: 'text/csv;charset=utf-8;' }),
    `curation-report-${run.id}.csv`
  );
}

// ── PDF export ────────────────────────────────────────────────────────────────

export async function exportAsPDF(run: CurationRun): Promise<void> {
  // Dynamic import to avoid jspdf in the initial bundle
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  const PAGE_W = 210;
  const MARGIN = 14;
  const COL_W = PAGE_W - MARGIN * 2;
  let y = 20;

  const line = (text: string, size = 10, bold = false) => {
    doc.setFontSize(size);
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    const lines = doc.splitTextToSize(text, COL_W);
    doc.text(lines, MARGIN, y);
    y += lines.length * (size * 0.4) + 2;
    if (y > 270) { doc.addPage(); y = 20; }
  };

  const separator = () => {
    doc.setDrawColor(200, 200, 200);
    doc.line(MARGIN, y, PAGE_W - MARGIN, y);
    y += 4;
  };

  // Header
  line('Curation Report', 16, true);
  line(`Run: ${run.id}`, 8);
  line(`Source: ${run.sourceDirectory}`, 8);
  line(`Mode: ${run.mode.replace(/_/g, ' ')} | Service: ${run.serviceType}`, 8);
  line(`Completed: ${run.completedAt ?? run.createdAt}`, 8);
  y += 4;
  separator();

  // Summary
  line('Summary', 12, true);
  line(`Total files: ${run.totalFiles}  |  AI reviewed: ${run.aiReviewedCount}  |  Auto sorted: ${run.autoSortedCount}`, 9);
  line(`Best selects: ${run.bestSelectsCount}  |  Usable: ${run.usableCount}  |  Rejects: ${run.rejectCount}  |  Duplicates: ${run.duplicateCount}`, 9);
  if (run.actualCostCents !== undefined) {
    line(`Estimated cost: $${((run.estimatedCostCents || 0) / 100).toFixed(2)}  |  Actual cost: $${(run.actualCostCents / 100).toFixed(2)}`, 9);
  }
  y += 4;
  separator();

  // Folder plan
  line('Folder Plan', 12, true);
  for (const folder of run.folderPlan) {
    line(`${folder.folderName}  (${folder.files.length} files, ${folder.confidence}% confidence)`, 10, true);
    const accepted = folder.files.filter(f => f.staffDecision === 'accepted').length;
    const rejected = folder.files.filter(f => f.staffDecision === 'rejected').length;
    const pending = folder.files.filter(f => !f.staffDecision || f.staffDecision === 'pending').length;
    line(`  Accepted: ${accepted}  |  Rejected: ${rejected}  |  Pending: ${pending}`, 8);
    y += 2;
  }
  separator();

  // Top files per folder
  line('Top Selections', 12, true);
  for (const folder of run.folderPlan) {
    const top5 = folder.files
      .filter(f => f.staffDecision !== 'rejected')
      .sort((a, b) => b.scores.overall - a.scores.overall)
      .slice(0, 5);
    if (top5.length === 0) continue;
    line(`${folder.folderName}`, 10, true);
    for (const f of top5) {
      line(`  • ${f.fileName}  [${f.scores.overall}] ${f.wasReviewedByAI ? '(AI)' : '(Auto)'} — ${f.explanation.slice(0, 80)}${f.explanation.length > 80 ? '…' : ''}`, 8);
    }
    y += 2;
  }

  doc.save(`curation-report-${run.id}.pdf`);
}

// ── Shared helper ─────────────────────────────────────────────────────────────

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
