import path from 'node:path';
import mammoth from 'mammoth';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';

export type ParsedBlockType = 'heading' | 'paragraph' | 'table';

export interface ParsedBlock {
  type: ParsedBlockType;
  pageNumber: number;
  sectionTitle: string | null;
  text: string;
  headingLevel?: number;
}

export interface ParsedDocument {
  blocks: ParsedBlock[];
  pageCount: number;
  tableCount: number;
  plainPreview: string;
}

interface RawPdfItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface PdfCell {
  xStart: number;
  xEnd: number;
  text: string;
}

interface PdfLine {
  y: number;
  height: number;
  cells: PdfCell[];
  fullText: string;
}

function escapeMarkdownCell(val: string): string {
  return val.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
}

function median(values: number[], fallback: number): number {
  if (values.length === 0) return fallback;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function buildLineCells(items: RawPdfItem[]): PdfLine | null {
  const clean = items
    .filter((i) => i.str.trim().length > 0)
    .sort((a, b) => a.x - b.x);

  if (clean.length === 0) return null;

  const avgHeight = median(
    clean.map((i) => i.height).filter((h) => h > 0),
    10
  );
  // Gap threshold: large horizontal whitespace indicates separate table columns
  const charWidths = clean
    .filter((i) => i.str.length > 0 && i.width > 0)
    .map((i) => i.width / i.str.length);
  const medianCharWidth = median(charWidths, avgHeight * 0.52);
  const cellGapThreshold = Math.max(12, medianCharWidth * 2.4);

  const cells: PdfCell[] = [];
  let current: PdfCell = {
    xStart: clean[0].x,
    xEnd: clean[0].x + Math.max(clean[0].width, medianCharWidth),
    text: clean[0].str,
  };

  for (let i = 1; i < clean.length; i++) {
    const item = clean[i];
    const gap = item.x - current.xEnd;
    if (gap > cellGapThreshold) {
      current.text = current.text.replace(/\s+/g, ' ').trim();
      if (current.text) cells.push(current);
      current = {
        xStart: item.x,
        xEnd: item.x + Math.max(item.width, medianCharWidth),
        text: item.str,
      };
    } else {
      const needsSpace = gap > medianCharWidth * 0.25 && !current.text.endsWith(' ') && !item.str.startsWith(' ');
      current.text += (needsSpace ? ' ' : '') + item.str;
      current.xEnd = Math.max(current.xEnd, item.x + Math.max(item.width, medianCharWidth));
    }
  }
  current.text = current.text.replace(/\s+/g, ' ').trim();
  if (current.text) cells.push(current);

  if (cells.length === 0) return null;
  return {
    y: clean[0].y,
    height: avgHeight,
    cells,
    fullText: cells.map((c) => c.text).join(' '),
  };
}

function formatTableLinesAsMarkdown(tableLines: PdfLine[]): string {
  // Cluster cell xStart positions into canonical columns
  const allCells = tableLines.flatMap((line) => line.cells);
  const anchors: number[] = [];
  const colTol = 18;

  for (const cell of [...allCells].sort((a, b) => a.xStart - b.xStart)) {
    const existingIdx = anchors.findIndex((ax) => Math.abs(ax - cell.xStart) <= colTol);
    if (existingIdx === -1) {
      anchors.push(cell.xStart);
    } else {
      anchors[existingIdx] = (anchors[existingIdx] + cell.xStart) / 2;
    }
  }
  anchors.sort((a, b) => a - b);

  // If clustering collapsed into 1 column, fallback to max cell count alignment
  const colCount = Math.max(anchors.length, Math.max(...tableLines.map((l) => l.cells.length)));
  if (anchors.length < 2) {
    const rows = tableLines.map((line) => {
      const padded = Array.from({ length: colCount }, (_, idx) => escapeMarkdownCell(line.cells[idx]?.text ?? ''));
      return `| ${padded.join(' | ')} |`;
    });
    const header = rows[0];
    const separator = `| ${Array(colCount).fill('---').join(' | ')} |`;
    return [header, separator, ...rows.slice(1)].join('\n');
  }

  const grid: string[][] = [];
  for (const line of tableLines) {
    const row = Array(anchors.length).fill('') as string[];
    for (const cell of line.cells) {
      let bestCol = 0;
      let bestDist = Infinity;
      for (let c = 0; c < anchors.length; c++) {
        const dist = Math.abs(cell.xStart - anchors[c]);
        if (dist < bestDist) {
          bestDist = dist;
          bestCol = c;
        }
      }
      row[bestCol] = row[bestCol]
        ? `${row[bestCol]} ${escapeMarkdownCell(cell.text)}`.trim()
        : escapeMarkdownCell(cell.text);
    }
    grid.push(row);
  }

  // Drop columns that are completely empty across every row
  const nonEmptyCols = anchors
    .map((_, idx) => idx)
    .filter((idx) => grid.some((r) => r[idx].length > 0));

  const trimmedGrid = grid.map((r) => nonEmptyCols.map((idx) => r[idx] || ''));
  const finalCols = nonEmptyCols.length;
  if (finalCols < 2 || trimmedGrid.length === 0) {
    return tableLines.map((l) => l.fullText).join('\n');
  }

  const headerRow = `| ${trimmedGrid[0].join(' | ')} |`;
  const sepRow = `| ${Array(finalCols).fill('---').join(' | ')} |`;
  const bodyRows = trimmedGrid.slice(1).map((r) => `| ${r.join(' | ')} |`);
  return [headerRow, sepRow, ...bodyRows].join('\n');
}

async function parsePdfBuffer(buffer: Buffer): Promise<ParsedDocument> {
  const data = new Uint8Array(buffer);
  const loadingTask = pdfjsLib.getDocument({
    data,
    useSystemFonts: true,
    disableFontFace: true,
    verbosity: 0,
  });
  const pdf = await loadingTask.promise;
  const pageCount = pdf.numPages;

  const pageLinesList: Array<{ pageNumber: number; lines: PdfLine[] }> = [];
  const allFontHeights: number[] = [];

  for (let p = 1; p <= pageCount; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    const rawItems: RawPdfItem[] = [];

    for (const item of content.items) {
      if (!('str' in item) || !item.str) continue;
      const t = item.transform;
      const height = Math.max(Math.abs(item.height || 0), Math.hypot(t[0], t[1]));
      if (height > 0) allFontHeights.push(height);
      rawItems.push({
        str: item.str,
        x: t[4],
        y: t[5],
        width: item.width || 0,
        height: height || 10,
      });
    }

    // Group items by Y coordinate into visual rows (top-to-bottom)
    rawItems.sort((a, b) => b.y - a.y || a.x - b.x);
    const rowGroups: RawPdfItem[][] = [];
    for (const item of rawItems) {
      const tol = Math.max(3, item.height * 0.45);
      const lastGroup = rowGroups[rowGroups.length - 1];
      if (lastGroup && Math.abs(lastGroup[0].y - item.y) <= tol) {
        lastGroup.push(item);
      } else {
        rowGroups.push([item]);
      }
    }

    const lines: PdfLine[] = [];
    for (const group of rowGroups) {
      const line = buildLineCells(group);
      if (line) lines.push(line);
    }
    pageLinesList.push({ pageNumber: p, lines });
  }

  const bodyFontHeight = median(allFontHeights, 10);
  const blocks: ParsedBlock[] = [];
  let currentSection: string | null = null;
  let tableCount = 0;

  for (const { pageNumber, lines } of pageLinesList) {
    let i = 0;
    let paragraphBuffer: string[] = [];

    const flushParagraph = () => {
      if (paragraphBuffer.length === 0) return;
      const text = paragraphBuffer.join(' ').replace(/\s+/g, ' ').trim();
      if (text) {
        blocks.push({
          type: 'paragraph',
          pageNumber,
          sectionTitle: currentSection,
          text,
        });
      }
      paragraphBuffer = [];
    };

    while (i < lines.length) {
      const line = lines[i];

      // Check for table start: 2+ consecutive multi-cell lines with normal vertical spacing
      if (line.cells.length >= 2) {
        const tableGroup: PdfLine[] = [line];
        let j = i + 1;
        while (j < lines.length) {
          const next = lines[j];
          const yGap = tableGroup[tableGroup.length - 1].y - next.y;
          const maxRowGap = Math.max(32, bodyFontHeight * 3.4);
          if (next.cells.length >= 2 && yGap <= maxRowGap) {
            tableGroup.push(next);
            j++;
          } else {
            break;
          }
        }

        if (tableGroup.length >= 2) {
          flushParagraph();
          const mdTable = formatTableLinesAsMarkdown(tableGroup);
          blocks.push({
            type: 'table',
            pageNumber,
            sectionTitle: currentSection,
            text: mdTable,
          });
          tableCount++;
          i = j;
          continue;
        }
      }

      // Check heading heuristic
      const isHeadingSize = line.height >= bodyFontHeight * 1.16 && line.fullText.length <= 120;
      const isNumberedSection = /^(?:\d+(?:\.\d+)*\.?\s+[A-Z]|Section\s+\d+|Article\s+\d+|Appendix\s+[A-Z])/i.test(
        line.fullText
      ) && line.fullText.length <= 100;

      if (isHeadingSize || (isNumberedSection && line.cells.length === 1)) {
        flushParagraph();
        currentSection = line.fullText;
        const level = line.height >= bodyFontHeight * 1.45 ? 1 : 2;
        blocks.push({
          type: 'heading',
          pageNumber,
          sectionTitle: currentSection,
          headingLevel: level,
          text: `${'#'.repeat(level)} ${line.fullText}`,
        });
        i++;
        continue;
      }

      // Otherwise treat as prose line
      const prevLine = i > 0 ? lines[i - 1] : null;
      const gap = prevLine ? prevLine.y - line.y : 0;
      const isBullet = /^([-*•]|\d+[.)])\s+/.test(line.fullText);
      if (paragraphBuffer.length > 0 && (isBullet || gap > line.height * 2.1)) {
        flushParagraph();
      }
      paragraphBuffer.push(line.fullText);
      i++;
    }

    flushParagraph();
  }

  const plainPreview = blocks
    .slice(0, 20)
    .map((b) => b.text)
    .join('\n\n')
    .slice(0, 3000);

  return { blocks, pageCount, tableCount, plainPreview };
}

function parseCsvRows(raw: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const next = raw[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(cell.trim());
        cell = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(cell.trim());
        if (row.some((c) => c.length > 0)) rows.push(row);
        row = [];
        cell = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        row.push(cell.trim());
        if (row.some((c) => c.length > 0)) rows.push(row);
        row = [];
        cell = '';
      } else {
        cell += ch;
      }
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some((c) => c.length > 0)) rows.push(row);
  }
  return rows;
}

function parseCsvBuffer(buffer: Buffer, filename: string): ParsedDocument {
  const rows = parseCsvRows(buffer.toString('utf8'));
  if (rows.length === 0) {
    return { blocks: [], pageCount: 1, tableCount: 0, plainPreview: '' };
  }
  const colCount = Math.max(...rows.map((r) => r.length));
  const normalizeRow = (r: string[]) =>
    `| ${Array.from({ length: colCount }, (_, idx) => escapeMarkdownCell(r[idx] ?? '')).join(' | ')} |`;

  const header = normalizeRow(rows[0]);
  const sep = `| ${Array(colCount).fill('---').join(' | ')} |`;
  const body = rows.slice(1).map(normalizeRow);
  const tableText = [header, sep, ...body].join('\n');

  const section = path.basename(filename, path.extname(filename));
  return {
    blocks: [
      { type: 'heading', pageNumber: 1, sectionTitle: section, headingLevel: 1, text: `# ${section}` },
      { type: 'table', pageNumber: 1, sectionTitle: section, text: tableText },
    ],
    pageCount: 1,
    tableCount: 1,
    plainPreview: tableText.slice(0, 3000),
  };
}

function stripHtmlTags(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function parseDocxBuffer(buffer: Buffer): Promise<ParsedDocument> {
  const result = await mammoth.convertToHtml({ buffer });
  const html = result.value || '';
  const blocks: ParsedBlock[] = [];
  let currentSection: string | null = null;
  let tableCount = 0;

  // Match headings, tables, and paragraphs in document order
  const tokenRegex = /<(h[1-6]|table|p|ul|ol)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(html)) !== null) {
    const tag = match[1].toLowerCase();
    const inner = match[2];

    if (tag.startsWith('h')) {
      const text = stripHtmlTags(inner);
      if (!text) continue;
      const level = Number(tag.slice(1)) || 2;
      currentSection = text;
      blocks.push({
        type: 'heading',
        pageNumber: 1,
        sectionTitle: currentSection,
        headingLevel: level,
        text: `${'#'.repeat(Math.min(level, 3))} ${text}`,
      });
    } else if (tag === 'table') {
      const trMatches = [...inner.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)];
      const rows: string[][] = [];
      for (const tr of trMatches) {
        const cells = [...tr[1].matchAll(/<(t[dh])\b[^>]*>([\s\S]*?)<\/\1>/gi)].map((c) =>
          escapeMarkdownCell(stripHtmlTags(c[2]))
        );
        if (cells.length > 0) rows.push(cells);
      }
      if (rows.length >= 1) {
        const colCount = Math.max(...rows.map((r) => r.length));
        const fmt = (r: string[]) =>
          `| ${Array.from({ length: colCount }, (_, idx) => r[idx] ?? '').join(' | ')} |`;
        const sep = `| ${Array(colCount).fill('---').join(' | ')} |`;
        const mdTable = [fmt(rows[0]), sep, ...rows.slice(1).map(fmt)].join('\n');
        blocks.push({
          type: 'table',
          pageNumber: 1,
          sectionTitle: currentSection,
          text: mdTable,
        });
        tableCount++;
      }
    } else {
      const text = stripHtmlTags(inner);
      if (text) {
        blocks.push({
          type: 'paragraph',
          pageNumber: 1,
          sectionTitle: currentSection,
          text,
        });
      }
    }
  }

  return {
    blocks,
    pageCount: Math.max(1, Math.ceil(blocks.length / 18)),
    tableCount,
    plainPreview: blocks
      .slice(0, 20)
      .map((b) => b.text)
      .join('\n\n')
      .slice(0, 3000),
  };
}

function parseMarkdownOrText(buffer: Buffer): ParsedDocument {
  const raw = buffer.toString('utf8').replace(/\r\n/g, '\n');
  const lines = raw.split('\n');
  const blocks: ParsedBlock[] = [];
  let currentSection: string | null = null;
  let tableCount = 0;
  let i = 0;
  let para: string[] = [];

  const flushPara = () => {
    if (para.length === 0) return;
    const text = para.join('\n').trim();
    if (text) {
      blocks.push({ type: 'paragraph', pageNumber: 1, sectionTitle: currentSection, text });
    }
    para = [];
  };

  while (i < lines.length) {
    const line = lines[i];
    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      flushPara();
      currentSection = headingMatch[2].trim();
      blocks.push({
        type: 'heading',
        pageNumber: 1,
        sectionTitle: currentSection,
        headingLevel: headingMatch[1].length,
        text: line.trim(),
      });
      i++;
      continue;
    }

    // Detect Markdown table block
    if (line.trim().startsWith('|') && i + 1 < lines.length && /^\|[\s:|-]+\|/.test(lines[i + 1].trim())) {
      flushPara();
      const tableLines: string[] = [line.trim()];
      let j = i + 1;
      while (j < lines.length && lines[j].trim().startsWith('|')) {
        tableLines.push(lines[j].trim());
        j++;
      }
      blocks.push({
        type: 'table',
        pageNumber: 1,
        sectionTitle: currentSection,
        text: tableLines.join('\n'),
      });
      tableCount++;
      i = j;
      continue;
    }

    if (line.trim() === '') {
      flushPara();
    } else {
      para.push(line.trimEnd());
    }
    i++;
  }
  flushPara();

  return {
    blocks,
    pageCount: 1,
    tableCount,
    plainPreview: blocks
      .slice(0, 20)
      .map((b) => b.text)
      .join('\n\n')
      .slice(0, 3000),
  };
}

export async function parseDocumentBuffer(
  buffer: Buffer,
  originalFilename: string,
  mimeType: string
): Promise<ParsedDocument> {
  const ext = path.extname(originalFilename).toLowerCase();

  if (ext === '.pdf' || mimeType === 'application/pdf') {
    return parsePdfBuffer(buffer);
  }
  if (
    ext === '.docx' ||
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    return parseDocxBuffer(buffer);
  }
  if (ext === '.csv' || mimeType === 'text/csv') {
    return parseCsvBuffer(buffer, originalFilename);
  }
  if (ext === '.md' || ext === '.markdown' || ext === '.txt' || mimeType.startsWith('text/')) {
    return parseMarkdownOrText(buffer);
  }

  throw new Error(`Unsupported file type "${ext || mimeType}". Supported formats: PDF, DOCX, MD, TXT, CSV.`);
}
