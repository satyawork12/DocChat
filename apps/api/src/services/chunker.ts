import type { ParsedBlock } from './parser.js';

export interface DocumentChunkInput {
  chunkIndex: number;
  pageStart: number;
  pageEnd: number;
  sectionTitle: string | null;
  chunkType: 'text' | 'table';
  content: string;
  tokenEstimate: number;
}

const MAX_TEXT_CHARS = 1350;
const OVERLAP_CHARS = 180;
const MAX_TABLE_CHARS = 1750;

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function splitTableKeepingHeader(
  tableText: string,
  sectionTitle: string | null,
  pageNumber: number
): Omit<DocumentChunkInput, 'chunkIndex'>[] {
  const lines = tableText
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  if (tableText.length <= MAX_TABLE_CHARS || lines.length <= 3) {
    const prefix = sectionTitle ? `Section: ${sectionTitle}\n` : '';
    const content = `${prefix}${tableText}`;
    return [
      {
        pageStart: pageNumber,
        pageEnd: pageNumber,
        sectionTitle,
        chunkType: 'table',
        content,
        tokenEstimate: estimateTokens(content),
      },
    ];
  }

  // Repeat header + separator on every split table chunk so column semantics are never lost
  const header = lines[0];
  const separator = /^\|[\s:|-]+\|/.test(lines[1]) ? lines[1] : null;
  const headerBlock = separator ? [header, separator] : [header];
  const dataRows = separator ? lines.slice(2) : lines.slice(1);
  const prefix = sectionTitle ? `Section: ${sectionTitle}\n` : '';
  const baseOverhead = prefix.length + headerBlock.join('\n').length + 2;

  const chunks: Omit<DocumentChunkInput, 'chunkIndex'>[] = [];
  let currentRows: string[] = [];
  let currentLen = baseOverhead;

  for (const row of dataRows) {
    if (currentRows.length > 0 && currentLen + row.length + 1 > MAX_TABLE_CHARS) {
      const content = `${prefix}${[...headerBlock, ...currentRows].join('\n')}`;
      chunks.push({
        pageStart: pageNumber,
        pageEnd: pageNumber,
        sectionTitle,
        chunkType: 'table',
        content,
        tokenEstimate: estimateTokens(content),
      });
      currentRows = [row];
      currentLen = baseOverhead + row.length + 1;
    } else {
      currentRows.push(row);
      currentLen += row.length + 1;
    }
  }

  if (currentRows.length > 0) {
    const content = `${prefix}${[...headerBlock, ...currentRows].join('\n')}`;
    chunks.push({
      pageStart: pageNumber,
      pageEnd: pageNumber,
      sectionTitle,
      chunkType: 'table',
      content,
      tokenEstimate: estimateTokens(content),
    });
  }

  return chunks;
}

function splitLongText(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text];
  const sentences = text.split(/(?<=[.!?])\s+/);
  const parts: string[] = [];
  let current = '';

  for (const sentence of sentences) {
    if (sentence.length > maxChars) {
      if (current) {
        parts.push(current.trim());
        current = '';
      }
      for (let i = 0; i < sentence.length; i += maxChars - OVERLAP_CHARS) {
        parts.push(sentence.slice(i, i + maxChars).trim());
      }
      continue;
    }
    if (current && current.length + sentence.length + 1 > maxChars) {
      parts.push(current.trim());
      const overlap = current.slice(-OVERLAP_CHARS);
      current = `${overlap} ${sentence}`.trim();
    } else {
      current = current ? `${current} ${sentence}` : sentence;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

export function chunkParsedBlocks(blocks: ParsedBlock[]): DocumentChunkInput[] {
  const results: Omit<DocumentChunkInput, 'chunkIndex'>[] = [];
  let textBuffer: ParsedBlock[] = [];
  let textLen = 0;

  const flushTextBuffer = () => {
    if (textBuffer.length === 0) return;
    const section = textBuffer[textBuffer.length - 1].sectionTitle ?? textBuffer[0].sectionTitle;
    const pageStart = textBuffer[0].pageNumber;
    const pageEnd = textBuffer[textBuffer.length - 1].pageNumber;
    const joined = textBuffer.map((b) => b.text).join('\n\n').trim();

    if (joined) {
      const slices = splitLongText(joined, MAX_TEXT_CHARS);
      for (const slice of slices) {
        results.push({
          pageStart,
          pageEnd,
          sectionTitle: section,
          chunkType: 'text',
          content: slice,
          tokenEstimate: estimateTokens(slice),
        });
      }
    }

    // Carry brief trailing paragraph overlap if the last block was a paragraph
    const last = textBuffer[textBuffer.length - 1];
    textBuffer = [];
    textLen = 0;
    if (last.type === 'paragraph' && last.text.length > 40) {
      const tail = last.text.slice(-OVERLAP_CHARS).trim();
      if (tail.length > 25 && results.length > 0) {
        // Overlap is already preserved inside splitLongText; keep inter-block flush clean at section/table boundaries.
      }
    }
  };

  for (const block of blocks) {
    if (block.type === 'table') {
      flushTextBuffer();
      const tableChunks = splitTableKeepingHeader(block.text, block.sectionTitle, block.pageNumber);
      results.push(...tableChunks);
      continue;
    }

    if (block.type === 'heading') {
      // Start a fresh section chunk if buffer already has meaningful prose
      if (textLen > 350) {
        flushTextBuffer();
      }
      textBuffer.push(block);
      textLen += block.text.length + 2;
      continue;
    }

    // Paragraph block
    if (textLen > 0 && textLen + block.text.length + 2 > MAX_TEXT_CHARS) {
      flushTextBuffer();
    }
    textBuffer.push(block);
    textLen += block.text.length + 2;
  }

  flushTextBuffer();

  return results.map((chunk, idx) => ({
    ...chunk,
    chunkIndex: idx,
  }));
}
