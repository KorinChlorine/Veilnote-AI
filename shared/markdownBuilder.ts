import type {
  DeltaExtractionResult,
  ExportPdfOptions,
  MeetingMode,
  NoteTemplate,
  ScreenshotEntry,
} from './types';
import { formatDuration, MEETING_MODE_META, NOTE_TEMPLATE_META } from './tokenOptimizer';

export function createInitialMarkdown(
  title: string,
  mode: MeetingMode,
  createdAtIso: string,
  template: NoteTemplate = 'structured'
): string {
  const dateStr = new Date(createdAtIso).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const modeLabel = MEETING_MODE_META[mode]?.label ?? 'General Meeting';
  const tplLabel = NOTE_TEMPLATE_META[template]?.short ?? 'Executive';

  const header = `# ${title}

> **Date:** ${dateStr} · **Mode:** ${modeLabel} · **Template:** ${tplLabel} · **VeilNote AI**
`;

  if (template === 'interview-qa') {
    return `${header}
## Key Discussion & Answers
<!-- Grounded interview answers and key topics will appear here -->

## Questions Asked
<!-- Questions asked by the interviewer or team will appear here -->

## Action Items
<!-- Next steps and follow-up tasks will appear here -->

## Decisions
<!-- Confirmed terms, role scope, or agreements will appear here -->

## Screen Context
<!-- Captured coding prompts, architecture diagrams, or slides will appear here -->
`;
  }

  if (template === 'cornell') {
    return `${header}
## Core Concepts & Notes
<!-- Verified concepts, definitions, and explanations will appear here -->

## Cues & Open Questions
<!-- Key review questions and unclear points will appear here -->

## Action Items
<!-- Assignments, study tasks, and deadlines will appear here -->

## Decisions
<!-- Key rules, exam dates, or confirmed facts will appear here -->

## Screen Context
<!-- Slides, formulas, and visual diagrams will appear here -->
`;
  }

  if (template === 'timeline') {
    return `${header}
## Meeting Timeline
<!-- Chronological verified takeaways will appear here -->

## Action Items
<!-- Action items with owners will appear here -->

## Decisions
<!-- Confirmed decisions will appear here -->

## Open Questions & Risks
<!-- Unresolved questions will appear here -->

## Screen Context
<!-- AI screenshot analyses will appear here -->
`;
  }

  if (template === 'tech-spec') {
    return `${header}
## Technical Notes & Specs
<!-- Verified APIs, metrics, and system details will appear here -->

## Decisions
<!-- Confirmed architecture & engineering decisions will appear here -->

## Action Items
<!-- Tickets, PRs, and owners will appear here -->

## Open Questions & Risks
<!-- Edge cases, bugs, and blockers will appear here -->

## Screen Context
<!-- Code snippets, diagrams, and dashboards will appear here -->
`;
  }

  return `${header}
## Key Points
<!-- Live verified key points will appear here automatically -->

## Action Items
<!-- Action items with owners will appear here -->

## Decisions
<!-- Confirmed decisions will appear here -->

## Open Questions & Risks
<!-- Unresolved questions or blockers will appear here -->

## Screen Context
<!-- AI screenshot analyses will appear here -->
`;
}

function insertLinesUnderSection(markdown: string, heading: string, lines: string[]): string {
  if (lines.length === 0) return markdown;
  const block = lines.join('\n');
  const escapedHeading = heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(^${escapedHeading}\\s*\\n(?:<!--[^>]*-->\\s*\\n)?)`, 'm');

  if (regex.test(markdown)) {
    // Find the section and append before the next `## ` heading (or EOF)
    const sectionHeaderMatch = markdown.match(new RegExp(`^${escapedHeading}\\s*$`, 'm'));
    if (!sectionHeaderMatch || sectionHeaderMatch.index === undefined) {
      return `${markdown.trimEnd()}\n\n${heading}\n${block}\n`;
    }
    const headerStart = sectionHeaderMatch.index;
    const afterHeader = headerStart + sectionHeaderMatch[0].length;
    const rest = markdown.slice(afterHeader);
    const nextHeadingIdx = rest.search(/\n##\s+/);

    if (nextHeadingIdx === -1) {
      const cleanedRest = rest.replace(/<!--[^>]*-->\s*\n?/g, '').trimEnd();
      return `${markdown.slice(0, afterHeader)}${cleanedRest ? `${cleanedRest}\n` : '\n'}${block}\n`;
    }

    const sectionBody = rest
      .slice(0, nextHeadingIdx)
      .replace(/<!--[^>]*-->\s*\n?/g, '')
      .trimEnd();
    const tail = rest.slice(nextHeadingIdx);
    return `${markdown.slice(0, afterHeader)}${sectionBody ? `${sectionBody}\n` : '\n'}${block}\n${tail}`;
  }

  return `${markdown.trimEnd()}\n\n${heading}\n${block}\n`;
}

function resolveSectionHeading(markdown: string, preferred: string[]): string {
  for (const h of preferred) {
    const escaped = h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`^${escaped}\\s*$`, 'm').test(markdown)) {
      return h;
    }
  }
  return preferred[0];
}

export function appendDeltaToMarkdown(
  currentMarkdown: string,
  delta: DeltaExtractionResult,
  elapsedLabel: string,
  speakerHint?: string
): string {
  let md = currentMarkdown;
  const tag = speakerHint && speakerHint !== 'Mixed' ? `${elapsedLabel} · ${speakerHint}` : elapsedLabel;
  const topicPrefix = delta.topic?.trim() ? `**${delta.topic.trim()}:** ` : '';

  if (delta.points.length > 0) {
    const targetHeading = resolveSectionHeading(md, [
      '## Key Points',
      '## Key Discussion & Answers',
      '## Core Concepts & Notes',
      '## Meeting Timeline',
      '## Technical Notes & Specs',
    ]);
    const lines = delta.points.map((p, i) => `- \`[${tag}]\` ${i === 0 ? topicPrefix : ''}${p.trim()}`);
    md = insertLinesUnderSection(md, targetHeading, lines);
  }

  if (delta.actions.length > 0) {
    const lines = delta.actions.map((a) => {
      const ownerTag = a.owner && a.owner.toLowerCase() !== 'unassigned' ? ` **(${a.owner})**` : '';
      return `- [ ] ${a.text.trim()}${ownerTag} \`[${elapsedLabel}]\``;
    });
    md = insertLinesUnderSection(md, '## Action Items', lines);
  }

  if (delta.decisions.length > 0) {
    const lines = delta.decisions.map((d) => `- **[Decision ${elapsedLabel}]** ${d.trim()}`);
    md = insertLinesUnderSection(md, '## Decisions', lines);
  }

  if (delta.questions.length > 0) {
    const qHeading = resolveSectionHeading(md, [
      '## Questions Asked',
      '## Cues & Open Questions',
      '## Open Questions & Risks',
    ]);
    const lines = delta.questions.map((q) => `- \`[${tag}]\` ${q.trim()}`);
    md = insertLinesUnderSection(md, qHeading, lines);
  }

  return md;
}

export function appendScreenshotToMarkdown(
  currentMarkdown: string,
  entry: ScreenshotEntry
): string {
  const timeLabel = formatDuration(entry.elapsedSec);
  const lines = [
    `- **📸 [${timeLabel}] ${entry.title}** — ${entry.summary}`,
    ...entry.bullets.map((b) => `  - ${b.trim()}`),
  ];
  return insertLinesUnderSection(currentMarkdown, '## Screen Context', lines);
}

export function appendBookmarkToMarkdown(
  currentMarkdown: string,
  elapsedLabel: string,
  note: string
): string {
  const line = `- ⭐ **Bookmarked Moment \`[${elapsedLabel}]\`**: ${note}`;
  return insertLinesUnderSection(currentMarkdown, '## Key Points', [line]);
}

export interface ParsedActionTask {
  checkboxIndex: number;
  checked: boolean;
  text: string;
  owner?: string;
  timestamp?: string;
}

export function extractActionTasks(markdown: string): ParsedActionTask[] {
  const tasks: ParsedActionTask[] = [];
  const regex = /^[ \t]*-\s+\[([ xX])\]\s+(.+)$/gm;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = regex.exec(markdown)) !== null) {
    const checked = match[1].toLowerCase() === 'x';
    let body = match[2].trim();
    let timestamp: string | undefined;
    let owner: string | undefined;

    const timeMatch = body.match(/`\[([^\]]+)\]`/);
    if (timeMatch) {
      timestamp = timeMatch[1];
      body = body.replace(timeMatch[0], '').trim();
    }
    const ownerMatch = body.match(/\*\*\(([^)]+)\)\*\*/);
    if (ownerMatch) {
      owner = ownerMatch[1].trim();
      body = body.replace(ownerMatch[0], '').trim();
    }

    tasks.push({
      checkboxIndex: idx++,
      checked,
      text: body,
      owner,
      timestamp,
    });
  }
  return tasks;
}

export function extractRecentBullets(markdown: string, limit = 6): string[] {
  const lines = markdown.split('\n');
  const bullets: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^-\s+(?:\[[ xX]\]\s+)?/.test(trimmed) && trimmed.length > 4) {
      bullets.push(
        trimmed
          .replace(/^-\s+/, '')
          .replace(/^\[[ xX]\]\s+/, '☐ ')
          .replace(/\*\*/g, '')
          .replace(/`/g, '')
      );
    }
  }
  return bullets.slice(-limit);
}

export function appendActionTaskToMarkdown(
  currentMarkdown: string,
  text: string,
  owner?: string,
  elapsedLabel?: string
): string {
  const ownerTag = owner?.trim() ? ` **(${owner.trim()})**` : '';
  const timeTag = elapsedLabel ? ` \`[${elapsedLabel}]\`` : '';
  return insertLinesUnderSection(currentMarkdown, '## Action Items', [
    `- [ ] ${text.trim()}${ownerTag}${timeTag}`,
  ]);
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildPrintablePdfHtml(
  renderedMarkdownHtml: string,
  options: ExportPdfOptions
): string {
  const dateStr = new Date(options.createdAt).toLocaleString(undefined, {
    dateStyle: 'full',
    timeStyle: 'short',
  });
  const modeLabel = MEETING_MODE_META[options.mode]?.label ?? 'General Meeting';
  const durationLabel = formatDuration(options.durationSec);
  const totalTokens = options.tokenStats.inputTokens + options.tokenStats.outputTokens;
  const isCompact = options.pdfStyle === 'compact';

  const screenshotsSection =
    options.includeScreenshots && options.screenshots.length > 0
      ? `
    <section class="screenshots-appendix">
      <h2>Captured Visual Context</h2>
      <div class="shot-grid">
        ${options.screenshots
          .map(
            (shot) => `
          <figure class="shot-card">
            <img src="${shot.dataUrl}" alt="${escapeHtml(shot.title)}" />
            <figcaption>
              <div class="shot-meta">
                <span class="shot-time">${formatDuration(shot.elapsedSec)}</span>
                <strong>${escapeHtml(shot.title)}</strong>
              </div>
              <p>${escapeHtml(shot.summary)}</p>
            </figcaption>
          </figure>
        `
          )
          .join('')}
      </div>
    </section>`
      : '';

  const transcriptSection =
    options.includeTranscript && options.transcripts && options.transcripts.length > 0
      ? `
    <section class="transcript-appendix">
      <h2>Compressed Transcript Log</h2>
      <div class="tr-list">
        ${options.transcripts
          .map(
            (t) => `
          <div class="tr-row">
            <span class="tr-time">${formatDuration(t.elapsedSec)}</span>
            <strong class="tr-speaker">${escapeHtml(t.speaker)}</strong>
            <span>${escapeHtml(t.compressedText)}</span>
          </div>
        `
          )
          .join('')}
      </div>
    </section>`
      : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>${escapeHtml(options.title)}</title>
<style>
  @page {
    size: A4;
    margin: ${isCompact ? '12mm 13mm 14mm 13mm' : '16mm 16mm 18mm 16mm'};
  }
  * { box-sizing: border-box; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, Helvetica, Arial, sans-serif;
    color: #18181b;
    background: #ffffff;
    font-size: ${isCompact ? '9.5pt' : '10.5pt'};
    line-height: ${isCompact ? '1.46' : '1.58'};
    margin: 0;
    padding: 0;
  }
  .doc-banner {
    border-bottom: 2px solid #18181b;
    padding-bottom: 12px;
    margin-bottom: 18px;
  }
  .brand-kicker {
    font-size: 8pt;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.14em;
    color: #52525b;
    margin-bottom: 4px;
  }
  .doc-title {
    font-size: ${isCompact ? '17pt' : '20pt'};
    font-weight: 800;
    color: #09090b;
    margin: 0;
    line-height: 1.2;
  }
  .meta-bar {
    display: flex;
    flex-wrap: wrap;
    gap: 7px;
    margin-top: 9px;
  }
  .meta-pill {
    font-size: 8.2pt;
    background: #f4f4f5;
    border: 1px solid #d4d4d8;
    color: #27272a;
    padding: 3px 9px;
    border-radius: 999px;
    font-weight: 500;
  }
  .markdown-body h1 { display: none; }
  .markdown-body h2 {
    font-size: ${isCompact ? '11.5pt' : '13pt'};
    font-weight: 700;
    color: #09090b;
    margin-top: 18px;
    margin-bottom: 8px;
    padding-bottom: 4px;
    border-bottom: 1px solid #e4e4e7;
    page-break-after: avoid;
  }
  .markdown-body h3 {
    font-size: 11pt;
    font-weight: 700;
    color: #27272a;
    margin-top: 12px;
    margin-bottom: 5px;
  }
  .markdown-body blockquote {
    margin: 10px 0 14px 0;
    padding: 8px 14px;
    border-left: 3px solid #18181b;
    background: #fafafa;
    color: #3f3f46;
    border-radius: 0 6px 6px 0;
    font-size: 9.2pt;
  }
  .markdown-body ul, .markdown-body ol {
    padding-left: 20px;
    margin: 6px 0 11px 0;
  }
  .markdown-body li {
    margin-bottom: ${isCompact ? '3px' : '5px'};
    break-inside: avoid;
  }
  .markdown-body code {
    font-family: "Cascadia Code", Consolas, monospace;
    font-size: 8.6pt;
    background: #f4f4f5;
    color: #18181b;
    padding: 1px 5px;
    border-radius: 4px;
  }
  .markdown-body pre {
    background: #18181b;
    color: #fafafa;
    padding: 11px;
    border-radius: 8px;
    overflow-x: auto;
    font-size: 8.5pt;
    break-inside: avoid;
  }
  .markdown-body pre code { background: transparent; color: inherit; padding: 0; }
  .markdown-body table {
    width: 100%;
    border-collapse: collapse;
    margin: 12px 0;
    font-size: 9.2pt;
  }
  .markdown-body th, .markdown-body td {
    border: 1px solid #d4d4d8;
    padding: 6px 10px;
    text-align: left;
  }
  .markdown-body th { background: #f4f4f5; font-weight: 700; }
  .markdown-body input[type="checkbox"] { margin-right: 6px; transform: translateY(1px); }
  .screenshots-appendix, .transcript-appendix {
    margin-top: 22px;
    page-break-before: auto;
  }
  .screenshots-appendix h2, .transcript-appendix h2 {
    font-size: 12.5pt;
    border-bottom: 1px solid #e4e4e7;
    padding-bottom: 4px;
    margin-bottom: 12px;
  }
  .shot-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
  }
  .shot-card {
    margin: 0;
    border: 1px solid #d4d4d8;
    border-radius: 8px;
    overflow: hidden;
    background: #fafafa;
    break-inside: avoid;
  }
  .shot-card img { width: 100%; height: auto; display: block; border-bottom: 1px solid #e4e4e7; }
  .shot-card figcaption { padding: 8px 10px; font-size: 8.6pt; }
  .shot-meta { display: flex; align-items: center; gap: 6px; margin-bottom: 4px; }
  .shot-time {
    background: #18181b;
    color: #ffffff;
    padding: 1px 6px;
    border-radius: 4px;
    font-size: 7.5pt;
    font-weight: 700;
  }
  .shot-card p { margin: 0; color: #52525b; }
  .tr-list { display: flex; flex-direction: column; gap: 6px; font-size: 8.8pt; }
  .tr-row { padding: 5px 8px; background: #fafafa; border: 1px solid #e4e4e7; border-radius: 6px; break-inside: avoid; }
  .tr-time { font-family: monospace; color: #52525b; margin-right: 6px; }
  .tr-speaker { margin-right: 6px; color: #18181b; }
  .doc-footer {
    margin-top: 26px;
    padding-top: 10px;
    border-top: 1px solid #e4e4e7;
    display: flex;
    justify-content: space-between;
    font-size: 8pt;
    color: #71717a;
  }
</style>
</head>
<body>
  <header class="doc-banner">
    <div class="brand-kicker">VeilNote Meeting Intelligence Report</div>
    <h1 class="doc-title">${escapeHtml(options.title)}</h1>
    <div class="meta-bar">
      <span class="meta-pill">Date: ${escapeHtml(dateStr)}</span>
      <span class="meta-pill">Duration: ${escapeHtml(durationLabel)}</span>
      <span class="meta-pill">Mode: ${escapeHtml(modeLabel)}</span>
      <span class="meta-pill">${totalTokens.toLocaleString()} tokens (~$${options.tokenStats.estimatedCostUsd.toFixed(4)})</span>
    </div>
  </header>

  <main class="markdown-body">
    ${renderedMarkdownHtml}
  </main>

  ${screenshotsSection}
  ${transcriptSection}

  <footer class="doc-footer">
    <span>Generated with VeilNote · Stealth Meeting Assistant</span>
    <span>Tokens saved by VAD & compression: ~${options.tokenStats.savedTokensEstimate.toLocaleString()}</span>
  </footer>
</body>
</html>`;
}
