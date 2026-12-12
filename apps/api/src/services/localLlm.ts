import type { DocumentBriefResult, GroundedAnswerResult, LlmProvider, RetrievedContextInput } from './llm.js';
import { isDocumentOverviewQuestion } from './rag.js';

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by', 'from', 'as',
  'what', 'which', 'who', 'whom', 'when', 'where', 'why', 'how',
  'do', 'does', 'did', 'can', 'could', 'would', 'should', 'will',
  'this', 'that', 'these', 'those', 'it', 'its', 'my', 'your', 'our',
  'and', 'or', 'not', 'but', 'if', 'about', 'into', 'tell', 'me', 'show',
]);

function hashAdd(vec: Float32Array, token: string, weight: number): void {
  let h = 2166136261;
  for (let i = 0; i < token.length; i++) {
    h ^= token.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const idx = Math.abs(h) % vec.length;
  vec[idx] += weight;
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9$%._-]+/g, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/^[._-]+|[._-]+$/g, ''))
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

export class LocalExtractiveLlmProvider implements LlmProvider {
  async embedTexts(texts: string[]): Promise<Float32Array[]> {
    return texts.map((text) => {
      const vec = new Float32Array(512);
      const tokens = tokenize(text);
      for (const tok of tokens) {
        hashAdd(vec, `w:${tok}`, 1.4);
        if (tok.length >= 4) {
          for (let i = 0; i <= tok.length - 3; i++) {
            hashAdd(vec, `c:${tok.slice(i, i + 3)}`, 0.35);
          }
        }
      }
      let norm = 0;
      for (let i = 0; i < vec.length; i++) norm += vec[i] * vec[i];
      norm = Math.sqrt(norm);
      if (norm > 0) {
        for (let i = 0; i < vec.length; i++) vec[i] /= norm;
      }
      return vec;
    });
  }

  async generateDocumentBrief(params: {
    filename: string;
    pageCount: number;
    tableCount: number;
    sampleChunks: string[];
  }): Promise<DocumentBriefResult> {
    const joined = params.sampleChunks.join('\n\n');
    const lower = joined.toLowerCase();

    let docType = 'Document';
    if (/(agreement|contract|sla|liability|indemn|termination)/i.test(lower)) {
      docType = 'Contract / Agreement';
    } else if (/(policy|compliance|retention|employee|handbook)/i.test(lower)) {
      docType = 'Policy';
    } else if (/(pricing|revenue|invoice|fee|budget|quarterly)/i.test(lower)) {
      docType = 'Financial / Pricing';
    } else if (params.tableCount > 0) {
      docType = 'Structured Report';
    }

    // Pull first 2 clean prose sentences or heading lines for a grounded extractive summary
    const cleanLines = joined
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 15 && !l.startsWith('|'));
    const excerptSummary = cleanLines.slice(0, 2).join(' ').slice(0, 260);

    const freq = new Map<string, number>();
    for (const tok of tokenize(joined)) {
      if (tok.length >= 4 && !/^\d+$/.test(tok)) {
        freq.set(tok, (freq.get(tok) || 0) + 1);
      }
    }
    const keyTopics = [...freq.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([w]) => w);

    const suggestedQuestions: string[] = [];
    if (params.tableCount > 0) {
      suggestedQuestions.push(`What pricing tiers, fees, or metrics are listed in the tables of ${params.filename}?`);
    }
    if (keyTopics.length >= 2) {
      suggestedQuestions.push(`What does ${params.filename} state about ${keyTopics[0]} and ${keyTopics[1]}?`);
    }
    suggestedQuestions.push(`Summarize the key terms or requirements in ${params.filename}.`);

    return {
      docType,
      summary: excerptSummary
        ? `${excerptSummary}${excerptSummary.length >= 260 ? '...' : ''} (${params.pageCount} pages, ${params.tableCount} tables.)`
        : `Indexed ${params.filename} (${params.pageCount} pages, ${params.tableCount} tables).`,
      keyTopics,
      suggestedQuestions: suggestedQuestions.slice(0, 3),
    };
  }

  async generateGroundedAnswer(params: {
    question: string;
    history: Array<{ role: 'user' | 'assistant'; content: string }>;
    contexts: RetrievedContextInput[];
  }): Promise<GroundedAnswerResult> {
    if (isDocumentOverviewQuestion(params.question) && params.contexts.length > 0) {
      const topContexts = params.contexts.slice(0, 4);
      const sections: string[] = [];
      const citedIndices: number[] = [];

      for (const ctx of topContexts) {
        citedIndices.push(ctx.index);
        if (ctx.chunkType === 'table') {
          const tableLines = ctx.content
            .split('\n')
            .map((l) => l.trim())
            .filter(Boolean);
          const preview = tableLines.slice(0, 6).join('\n');
          sections.push(
            `**${ctx.documentTitle}** (v${ctx.versionNumber}, Page ${ctx.pageStart}${ctx.sectionTitle ? ` — ${ctx.sectionTitle}` : ''}) [${ctx.index}]:\n\n${preview}`
          );
        } else {
          const snippet = ctx.content.replace(/\n+/g, ' ').trim().slice(0, 320);
          sections.push(
            `**${ctx.documentTitle}** (v${ctx.versionNumber}, Page ${ctx.pageStart}${ctx.sectionTitle ? ` — ${ctx.sectionTitle}` : ''}): ${snippet}${ctx.content.length > 320 ? '...' : ''} [${ctx.index}]`
          );
        }
      }

      return {
        abstained: false,
        abstentionReason: null,
        answer: `Here is an overview from your active documents:\n\n${sections.join('\n\n')}`,
        citedIndices,
      };
    }

    const qTokens = Array.from(new Set(tokenize(params.question)));
    if (qTokens.length === 0 || params.contexts.length === 0) {
      return {
        abstained: true,
        abstentionReason: 'No meaningful search terms or active document context were available.',
        answer: 'I could not find a reliable answer to this in your active documents.',
        citedIndices: [],
      };
    }

    const minTermHits = qTokens.length >= 3 ? 2 : 1;
    const scoredContexts = params.contexts
      .map((ctx) => {
        const lower = ctx.content.toLowerCase();
        const hits = qTokens.filter((t) => new RegExp(`(^|[^a-z0-9])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`, 'i').test(lower));
        return { ctx, hitCount: hits.length };
      })
      .filter((item) => item.hitCount >= minTermHits)
      .sort((a, b) => b.hitCount - a.hitCount || b.ctx.score - a.ctx.score);

    if (scoredContexts.length === 0) {
      return {
        abstained: true,
        abstentionReason: 'Retrieved excerpts lacked sufficient lexical and semantic overlap with your question.',
        answer: 'I could not find a reliable answer to this in your active documents.',
        citedIndices: [],
      };
    }

    const topContexts = scoredContexts.slice(0, 3).map((s) => s.ctx);
    const sections: string[] = [];
    const citedIndices: number[] = [];

    for (const ctx of topContexts) {
      citedIndices.push(ctx.index);
      if (ctx.chunkType === 'table') {
        const lines = ctx.content.split('\n').filter((l) => l.trim().length > 0);
        const tableStart = lines.findIndex((l) => l.trim().startsWith('|'));
        const tableLines = tableStart >= 0 ? lines.slice(tableStart) : lines;
        const header = tableLines.slice(0, 2);
        const dataRows = tableLines.slice(2);
        const matchedRows = dataRows.filter((row) =>
          qTokens.some((t) => row.toLowerCase().includes(t))
        );
        const rowsToShow = matchedRows.length > 0 ? matchedRows.slice(0, 5) : dataRows.slice(0, 4);
        const renderedTable = [...header, ...rowsToShow].join('\n');
        sections.push(
          `From **${ctx.documentTitle}** (v${ctx.versionNumber}, Page ${ctx.pageStart}) [${ctx.index}]:\n\n${renderedTable}`
        );
      } else {
        const sentences = ctx.content
          .replace(/\n+/g, ' ')
          .split(/(?<=[.!?])\s+/)
          .filter((s) => s.trim().length > 0);
        const matchedSentences = sentences.filter((s) =>
          qTokens.some((t) => s.toLowerCase().includes(t))
        );
        const snippet = (matchedSentences.length > 0 ? matchedSentences : sentences).slice(0, 3).join(' ');
        sections.push(`From **${ctx.documentTitle}** (v${ctx.versionNumber}, Page ${ctx.pageStart}): ${snippet} [${ctx.index}]`);
      }
    }

    return {
      abstained: false,
      abstentionReason: null,
      answer: sections.join('\n\n'),
      citedIndices,
    };
  }
}
