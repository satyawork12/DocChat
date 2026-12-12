import OpenAI from 'openai';

export interface DocumentBriefResult {
  docType: string;
  summary: string;
  keyTopics: string[];
  suggestedQuestions: string[];
}

export interface RetrievedContextInput {
  index: number;
  chunkId: string;
  documentId: string;
  documentTitle: string;
  versionId: string;
  versionNumber: number;
  pageStart: number;
  pageEnd: number;
  sectionTitle: string | null;
  chunkType: 'text' | 'table';
  content: string;
  score: number;
}

export interface GroundedAnswerResult {
  answer: string;
  abstained: boolean;
  abstentionReason: string | null;
  citedIndices: number[];
}

export interface LlmProvider {
  embedTexts(texts: string[]): Promise<Float32Array[]>;
  generateDocumentBrief(params: {
    filename: string;
    pageCount: number;
    tableCount: number;
    sampleChunks: string[];
  }): Promise<DocumentBriefResult>;
  generateGroundedAnswer(params: {
    question: string;
    history: Array<{ role: 'user' | 'assistant'; content: string }>;
    contexts: RetrievedContextInput[];
  }): Promise<GroundedAnswerResult>;
}

export class OpenAiLlmProvider implements LlmProvider {
  private readonly client: OpenAI;

  constructor(
    apiKey: string,
    private readonly chatModel: string,
    private readonly embeddingModel: string,
    baseURL?: string
  ) {
    if (!apiKey) {
      throw new Error('OPENAI_API_KEY is required to run OpenAI embeddings and grounded chat.');
    }
    this.client = new OpenAI({
      apiKey,
      ...(baseURL ? { baseURL } : {}),
    });
  }

  async embedTexts(texts: string[]): Promise<Float32Array[]> {
    if (texts.length === 0) return [];
    const results: Float32Array[] = [];
    const batchSize = 64;

    for (let i = 0; i < texts.length; i += batchSize) {
      const batch = texts.slice(i, i + batchSize).map((t) => t.slice(0, 8000));
      const resp = await this.client.embeddings.create({
        model: this.embeddingModel,
        input: batch,
      });
      for (const item of resp.data) {
        results.push(Float32Array.from(item.embedding));
      }
    }
    return results;
  }

  async generateDocumentBrief(params: {
    filename: string;
    pageCount: number;
    tableCount: number;
    sampleChunks: string[];
  }): Promise<DocumentBriefResult> {
    const excerptBlock = params.sampleChunks
      .slice(0, 6)
      .map((c, idx) => `--- EXCERPT ${idx + 1} ---\n${c.slice(0, 1400)}`)
      .join('\n\n');

    try {
      const completion = await this.client.chat.completions.create({
        model: this.chatModel,
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'You analyze uploaded documents so users immediately understand what a document authored by someone else contains. Return strictly valid JSON with keys: "docType" (short label like "Contract", "Policy", "Financial Report", "Manual", "Data Table", "Document"), "summary" (2-3 crisp sentences grounded ONLY in the excerpts), "keyTopics" (array of 3-6 short topic strings), "suggestedQuestions" (array of 3-4 specific questions a user can ask that are directly answerable from these excerpts).',
          },
          {
            role: 'user',
            content: `Filename: ${params.filename}\nPages: ${params.pageCount}, Detected tables: ${params.tableCount}\n\n${excerptBlock}`,
          },
        ],
      });

      const raw = completion.choices[0]?.message?.content || '{}';
      const parsed = JSON.parse(raw) as Partial<DocumentBriefResult>;
      return {
        docType: typeof parsed.docType === 'string' && parsed.docType.trim() ? parsed.docType.trim() : 'Document',
        summary:
          typeof parsed.summary === 'string' && parsed.summary.trim()
            ? parsed.summary.trim()
            : `Uploaded ${params.filename} (${params.pageCount} pages, ${params.tableCount} tables).`,
        keyTopics: Array.isArray(parsed.keyTopics)
          ? parsed.keyTopics.filter((t): t is string => typeof t === 'string' && t.trim().length > 0).slice(0, 6)
          : [],
        suggestedQuestions: Array.isArray(parsed.suggestedQuestions)
          ? parsed.suggestedQuestions
              .filter((q): q is string => typeof q === 'string' && q.trim().length > 0)
              .slice(0, 4)
          : [],
      };
    } catch {
      return {
        docType: params.tableCount > 0 ? 'Structured Document' : 'Document',
        summary: `Indexed ${params.filename} (${params.pageCount} pages, ${params.tableCount} detected tables).`,
        keyTopics: [],
        suggestedQuestions: [
          `What are the main points covered in ${params.filename}?`,
          params.tableCount > 0 ? `Summarize the key figures in the tables of ${params.filename}.` : `What obligations or rules are stated in ${params.filename}?`,
        ],
      };
    }
  }

  async generateGroundedAnswer(params: {
    question: string;
    history: Array<{ role: 'user' | 'assistant'; content: string }>;
    contexts: RetrievedContextInput[];
  }): Promise<GroundedAnswerResult> {
    const contextBlock = params.contexts
      .map(
        (c) =>
          `[${c.index}] Document: "${c.documentTitle}" (v${c.versionNumber}, Page ${
            c.pageStart === c.pageEnd ? c.pageStart : `${c.pageStart}-${c.pageEnd}`
          }${c.sectionTitle ? `, Section: ${c.sectionTitle}` : ''}, Type: ${c.chunkType})\n${c.content}`
      )
      .join('\n\n====================\n\n');

    const recentHistory = params.history.slice(-6).map((m) => ({
      role: m.role,
      content: m.content.slice(0, 1000),
    }));

    const completion = await this.client.chat.completions.create({
      model: this.chatModel,
      temperature: 0.1,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content: [
            'You are a high-precision document research assistant. Users make real decisions based on your answers, so a wrong or guessed answer is worse than no answer.',
            '',
            'STRICT GROUNDING RULES:',
            '1. Answer ONLY using facts, numbers, dates, clauses, and table cells explicitly present in the provided numbered source excerpts [1]..[N].',
            '2. NEVER use outside knowledge, assumptions, or unstated extrapolations.',
            '3. Cite every factual claim inline using square brackets like [1] or [2]. When reading tables, read row and column headers carefully.',
            '4. If the provided excerpts do NOT contain enough information to answer the question reliably—or the question asks about something missing—you MUST abstain:',
            '   - Set "abstained": true',
            '   - Set "abstentionReason" to a short explanation of what was missing in the retrieved excerpts',
            '   - Set "answer" to: "I could not find a reliable answer to this in your active documents." followed by one brief sentence stating what information is missing.',
            '   - Set "citedIndices": []',
            '5. Otherwise set "abstained": false, "abstentionReason": null, write a clear, concise Markdown answer with inline [n] citations, and list every cited source index in "citedIndices".',
            '',
            'Return strictly valid JSON with keys: "abstained" (boolean), "abstentionReason" (string|null), "answer" (string), "citedIndices" (number[]).',
          ].join('\n'),
        },
        ...recentHistory,
        {
          role: 'user',
          content: `RETRIEVED DOCUMENT EXCERPTS:\n\n${contextBlock}\n\nUSER QUESTION:\n${params.question}`,
        },
      ],
    });

    const raw = completion.choices[0]?.message?.content || '{}';
    const parsed = JSON.parse(raw) as Partial<GroundedAnswerResult>;
    const abstained = Boolean(parsed.abstained);

    if (abstained) {
      return {
        abstained: true,
        abstentionReason:
          typeof parsed.abstentionReason === 'string' && parsed.abstentionReason.trim()
            ? parsed.abstentionReason.trim()
            : 'The retrieved document excerpts do not contain sufficient evidence to answer this question.',
        answer:
          typeof parsed.answer === 'string' && parsed.answer.trim()
            ? parsed.answer.trim()
            : 'I could not find a reliable answer to this in your active documents.',
        citedIndices: [],
      };
    }

    const answer = typeof parsed.answer === 'string' ? parsed.answer.trim() : '';
    const validSet = new Set(params.contexts.map((c) => c.index));
    const citedFromField = Array.isArray(parsed.citedIndices)
      ? parsed.citedIndices.filter((n): n is number => typeof n === 'number' && validSet.has(n))
      : [];

    const citedFromText = [...answer.matchAll(/\[(\d+(?:\s*,\s*\d+)*)\]/g)]
      .flatMap((m) => m[1].split(',').map((s) => Number(s.trim())))
      .filter((n) => validSet.has(n));

    const combinedIndices = Array.from(new Set([...citedFromText, ...citedFromField]));

    // Guard: if the model wrote an answer with zero citations, refuse rather than return ungrounded prose
    if (!answer || combinedIndices.length === 0) {
      return {
        abstained: true,
        abstentionReason: 'No supporting citations could be verified in your active documents.',
        answer: 'I could not find a reliable, verifiable answer to this in your active documents.',
        citedIndices: [],
      };
    }

    return {
      abstained: false,
      abstentionReason: null,
      answer,
      citedIndices: combinedIndices,
    };
  }
}
