import crypto from 'node:crypto';
import type { ChatMessageDTO, ChatThreadDTO, CitationDTO } from '@virallens/shared';
import type { AppDatabase } from '../db/database.js';
import { bufferToFloat32 } from './documents.js';
import type { LlmProvider, RetrievedContextInput } from './llm.js';

interface ActiveChunkRow {
  id: string;
  document_id: string;
  document_title: string;
  version_id: string;
  version_number: number;
  page_start: number;
  page_end: number;
  section_title: string | null;
  chunk_type: 'text' | 'table';
  content: string;
  embedding: Uint8Array;
}

interface ThreadRow {
  id: string;
  user_id: string;
  title: string;
  document_scope_id: string | null;
  created_at: string;
  updated_at: string;
}

interface MessageRow {
  id: string;
  thread_id: string;
  user_id: string;
  role: 'user' | 'assistant';
  content: string;
  abstained: number;
  abstention_reason: string | null;
  citations_json: string;
  created_at: string;
}

function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    const va = a[i];
    const vb = b[i];
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by', 'from', 'as',
  'what', 'which', 'who', 'whom', 'when', 'where', 'why', 'how',
  'do', 'does', 'did', 'can', 'could', 'would', 'should', 'will',
  'this', 'that', 'these', 'those', 'it', 'its', 'my', 'your', 'our',
  'and', 'or', 'not', 'but', 'if', 'about', 'into', 'tell', 'me', 'show',
]);

export function isDocumentOverviewQuestion(question: string): boolean {
  const q = question.trim().toLowerCase();
  if (
    /^(?:please\s+)?(?:summarize|summary|overview|tl;?dr|describe|explain)\b(?:\s+(?:of|about))?(?:\s+(?:this|the|my|all|these))?\s*(?:pdf|doc|document|documents|files?|contract|policy|report|manual|it|this)?[?.!]*$/i.test(
      q
    )
  ) {
    return true;
  }
  if (
    /\b(?:what(?:\s*(?:'s|is|are))?|tell\s+me)\s+(?:this|the|my|these)?\s*(?:pdf|doc|document|documents|files?|contract|policy|report|manual)\s*(?:is\s+)?(?:about|contains?|covers?|says?|includes?)[?.!]*$/i.test(
      q
    )
  ) {
    return true;
  }
  if (
    /\bwhat(?:\s*(?:'s|is))?\s+in\s+(?:this|the|my)\s+(?:pdf|doc|document|documents|files?)\b/i.test(q)
  ) {
    return true;
  }
  if (
    /\b(?:summarize|summary|key\s+(?:points|takeaways|topics|terms)|main\s+(?:points|topics))\b/i.test(q) &&
    !/\b(refund|salary|ceo|address|password|wifi|parking)\b/i.test(q) &&
    q.split(/\s+/).length <= 12
  ) {
    return true;
  }
  return false;
}

function buildFtsQuery(question: string): { ftsQuery: string; terms: string[] } {
  const tokens = question
    .toLowerCase()
    .replace(/[^a-z0-9_.\-$%]+/g, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/^[.\-]+|[.\-]+$/g, ''))
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));

  const unique = Array.from(new Set(tokens)).slice(0, 12);
  if (unique.length === 0) return { ftsQuery: '', terms: [] };

  // Quote each token cleanly so punctuation like '$' or '-' never causes an FTS5 syntax error
  const ftsQuery = unique.map((t) => `"${t.replace(/"/g, '')}"`).join(' OR ');
  return { ftsQuery, terms: unique };
}

function remapCitationsAndText(
  answer: string,
  citedIndices: number[],
  contexts: RetrievedContextInput[]
): { content: string; citations: CitationDTO[] } {
  const orderedUnique = Array.from(new Set(citedIndices)).sort((a, b) => a - b);
  const remap = new Map<number, number>();
  const citations: CitationDTO[] = [];

  orderedUnique.forEach((oldIdx, pos) => {
    const ctx = contexts.find((c) => c.index === oldIdx);
    if (!ctx) return;
    const newIdx = citations.length + 1;
    remap.set(oldIdx, newIdx);
    citations.push({
      index: newIdx,
      chunkId: ctx.chunkId,
      documentId: ctx.documentId,
      documentTitle: ctx.documentTitle,
      versionId: ctx.versionId,
      versionNumber: ctx.versionNumber,
      pageStart: ctx.pageStart,
      pageEnd: ctx.pageEnd,
      sectionTitle: ctx.sectionTitle,
      chunkType: ctx.chunkType,
      excerpt: ctx.content,
      score: Number(ctx.score.toFixed(4)),
    });
  });

  const remappedText = answer.replace(/\[(\d+(?:\s*,\s*\d+)*)\]/g, (_full, groupStr: string) => {
    const mappedTags = groupStr
      .split(',')
      .map((s) => remap.get(Number(s.trim())))
      .filter((n): n is number => n !== undefined)
      .map((n) => `[${n}]`);
    return mappedTags.join('');
  });

  return { content: remappedText.trim(), citations };
}

export class RagError extends Error {
  constructor(message: string, public readonly statusCode: number) {
    super(message);
    this.name = 'RagError';
  }
}

export class RagService {
  constructor(private readonly appDb: AppDatabase, private readonly llm: LlmProvider) {}

  listThreads(userId: string): ChatThreadDTO[] {
    const rows = this.appDb.db
      .prepare(
        `SELECT t.*, (SELECT COUNT(*) FROM chat_messages m WHERE m.thread_id = t.id) AS msg_count
         FROM chat_threads t
         WHERE t.user_id = ?
         ORDER BY t.updated_at DESC`
      )
      .all(userId) as unknown as Array<ThreadRow & { msg_count: number }>;

    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      documentScopeId: r.document_scope_id,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      messageCount: r.msg_count,
    }));
  }

  createThread(userId: string, title?: string, documentScopeId?: string | null): ChatThreadDTO {
    if (documentScopeId) {
      const owned = this.appDb.db
        .prepare('SELECT id FROM documents WHERE id = ? AND user_id = ?')
        .get(documentScopeId, userId);
      if (!owned) {
        throw new RagError('Scoped document not found', 404);
      }
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const cleanTitle = (title || 'New Conversation').trim().slice(0, 120) || 'New Conversation';

    this.appDb.db
      .prepare(
        'INSERT INTO chat_threads (id, user_id, title, document_scope_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(id, userId, cleanTitle, documentScopeId || null, now, now);

    return {
      id,
      title: cleanTitle,
      documentScopeId: documentScopeId || null,
      createdAt: now,
      updatedAt: now,
      messageCount: 0,
    };
  }

  updateThreadScope(userId: string, threadId: string, documentScopeId: string | null): ChatThreadDTO {
    const thread = this.appDb.db
      .prepare('SELECT * FROM chat_threads WHERE id = ? AND user_id = ?')
      .get(threadId, userId) as ThreadRow | undefined;
    if (!thread) {
      throw new RagError('Chat thread not found', 404);
    }
    if (documentScopeId) {
      const owned = this.appDb.db
        .prepare('SELECT id FROM documents WHERE id = ? AND user_id = ?')
        .get(documentScopeId, userId);
      if (!owned) {
        throw new RagError('Scoped document not found', 404);
      }
    }
    const now = new Date().toISOString();
    this.appDb.db
      .prepare('UPDATE chat_threads SET document_scope_id = ?, updated_at = ? WHERE id = ? AND user_id = ?')
      .run(documentScopeId, now, threadId, userId);

    return {
      id: thread.id,
      title: thread.title,
      documentScopeId,
      createdAt: thread.created_at,
      updatedAt: now,
    };
  }

  getThreadMessages(userId: string, threadId: string): { thread: ChatThreadDTO; messages: ChatMessageDTO[] } {
    const thread = this.appDb.db
      .prepare('SELECT * FROM chat_threads WHERE id = ? AND user_id = ?')
      .get(threadId, userId) as ThreadRow | undefined;

    if (!thread) {
      throw new RagError('Chat thread not found', 404);
    }

    const msgRows = this.appDb.db
      .prepare('SELECT * FROM chat_messages WHERE thread_id = ? AND user_id = ? ORDER BY created_at ASC')
      .all(threadId, userId) as unknown as MessageRow[];

    return {
      thread: {
        id: thread.id,
        title: thread.title,
        documentScopeId: thread.document_scope_id,
        createdAt: thread.created_at,
        updatedAt: thread.updated_at,
      },
      messages: msgRows.map((m) => ({
        id: m.id,
        threadId: m.thread_id,
        role: m.role,
        content: m.content,
        abstained: m.abstained === 1,
        abstentionReason: m.abstention_reason,
        citations: JSON.parse(m.citations_json) as CitationDTO[],
        createdAt: m.created_at,
      })),
    };
  }

  deleteThread(userId: string, threadId: string): void {
    const res = this.appDb.db
      .prepare('DELETE FROM chat_threads WHERE id = ? AND user_id = ?')
      .run(threadId, userId);
    if (res.changes === 0) {
      throw new RagError('Chat thread not found', 404);
    }
  }

  async retrieveActiveChunks(params: {
    userId: string;
    question: string;
    documentScopeId?: string | null;
    topK?: number;
  }): Promise<{
    contexts: RetrievedContextInput[];
    maxVectorScore: number;
    hasLexicalMatch: boolean;
    totalActiveChunks: number;
  }> {
    const topK = params.topK ?? 8;
    const sqlParams: (string | number)[] = [params.userId];
    let scopeFilter = '';
    if (params.documentScopeId) {
      scopeFilter = ' AND c.document_id = ?';
      sqlParams.push(params.documentScopeId);
    }

    const activeRows = this.appDb.db
      .prepare(
        `SELECT
           c.id, c.document_id, d.title AS document_title,
           c.version_id, dv.version_number,
           c.page_start, c.page_end, c.section_title, c.chunk_type, c.content, c.embedding
         FROM chunks c
         JOIN document_versions dv ON dv.id = c.version_id
         JOIN documents d ON d.id = c.document_id
         WHERE c.user_id = ? AND dv.is_active = 1${scopeFilter}`
      )
      .all(...sqlParams) as unknown as ActiveChunkRow[];

    if (activeRows.length === 0) {
      return { contexts: [], maxVectorScore: 0, hasLexicalMatch: false, totalActiveChunks: 0 };
    }

    if (isDocumentOverviewQuestion(params.question)) {
      const overviewParams: (string | number)[] = [params.userId];
      let overviewScope = '';
      if (params.documentScopeId) {
        overviewScope = ' AND c.document_id = ?';
        overviewParams.push(params.documentScopeId);
      }

      const overviewRows = this.appDb.db
        .prepare(
          `SELECT
             c.id, c.document_id, d.title AS document_title,
             c.version_id, dv.version_number,
             c.page_start, c.page_end, c.section_title, c.chunk_type, c.content, c.embedding
           FROM chunks c
           JOIN document_versions dv ON dv.id = c.version_id
           JOIN documents d ON d.id = c.document_id
           WHERE c.user_id = ? AND dv.is_active = 1${overviewScope}
           ORDER BY d.updated_at DESC, c.chunk_index ASC
           LIMIT ?`
        )
        .all(...overviewParams, topK) as unknown as ActiveChunkRow[];

      const contexts: RetrievedContextInput[] = overviewRows.map((row, idx) => ({
        index: idx + 1,
        chunkId: row.id,
        documentId: row.document_id,
        documentTitle: row.document_title,
        versionId: row.version_id,
        versionNumber: row.version_number,
        pageStart: row.page_start,
        pageEnd: row.page_end,
        sectionTitle: row.section_title,
        chunkType: row.chunk_type,
        content: row.content,
        score: 1,
      }));

      return {
        contexts,
        maxVectorScore: 1,
        hasLexicalMatch: true,
        totalActiveChunks: activeRows.length,
      };
    }

    const [queryVec] = await this.llm.embedTexts([params.question]);
    const vectorScored = activeRows.map((row) => ({
      row,
      vecScore: cosineSimilarity(queryVec, bufferToFloat32(row.embedding)),
    }));
    vectorScored.sort((a, b) => b.vecScore - a.vecScore);
    const maxVectorScore = vectorScored[0]?.vecScore ?? 0;

    // Lexical BM25 search via FTS5 strictly scoped to user_id and active versions
    const { ftsQuery, terms } = buildFtsQuery(params.question);
    const ftsRankMap = new Map<string, number>();

    if (ftsQuery) {
      try {
        const ftsParams: string[] = [ftsQuery, params.userId];
        let ftsScope = '';
        if (params.documentScopeId) {
          ftsScope = ' AND fts.document_id = ?';
          ftsParams.push(params.documentScopeId);
        }

        const ftsRows = this.appDb.db
          .prepare(
            `SELECT fts.chunk_id
             FROM chunks_fts fts
             JOIN document_versions dv ON dv.id = fts.version_id
             WHERE fts MATCH ? AND fts.user_id = ? AND dv.is_active = 1${ftsScope}
             ORDER BY bm25(chunks_fts) ASC
             LIMIT 25`
          )
          .all(...ftsParams) as Array<{ chunk_id: string }>;

        ftsRows.forEach((r, idx) => {
          ftsRankMap.set(r.chunk_id, idx + 1);
        });
      } catch {
        // Fallback safely if FTS query contains unexpected characters
      }
    }

    // Reciprocal Rank Fusion + exact lexical overlap check
    const vecRankMap = new Map<string, { rank: number; score: number }>();
    vectorScored.forEach((item, idx) => {
      vecRankMap.set(item.row.id, { rank: idx + 1, score: item.vecScore });
    });

    const rowMap = new Map(activeRows.map((r) => [r.id, r]));
    const fused: Array<{ row: ActiveChunkRow; rrfScore: number; vecScore: number; exactHits: number }> = [];

    for (const [chunkId, row] of rowMap) {
      const vecInfo = vecRankMap.get(chunkId);
      const ftsRank = ftsRankMap.get(chunkId);
      const vecScore = vecInfo?.score ?? 0;
      const lowerContent = row.content.toLowerCase();
      const exactHits = terms.filter((t) => {
        const escaped = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i').test(lowerContent);
      }).length;

      let rrf = 0;
      if (vecInfo && vecInfo.rank <= 30) {
        rrf += 1 / (50 + vecInfo.rank);
      }
      if (ftsRank !== undefined) {
        rrf += 1.15 / (50 + ftsRank);
      }
      if (exactHits > 0) {
        rrf += Math.min(0.015, exactHits * 0.003);
      }

      if (rrf > 0) {
        fused.push({ row, rrfScore: rrf, vecScore, exactHits });
      }
    }

    fused.sort((a, b) => b.rrfScore - a.rrfScore || b.vecScore - a.vecScore);
    const top = fused.slice(0, topK);
    const hasLexicalMatch = top.some((t) => ftsRankMap.has(t.row.id) || t.exactHits >= 2);

    const contexts: RetrievedContextInput[] = top.map((item, idx) => ({
      index: idx + 1,
      chunkId: item.row.id,
      documentId: item.row.document_id,
      documentTitle: item.row.document_title,
      versionId: item.row.version_id,
      versionNumber: item.row.version_number,
      pageStart: item.row.page_start,
      pageEnd: item.row.page_end,
      sectionTitle: item.row.section_title,
      chunkType: item.row.chunk_type,
      content: item.row.content,
      score: item.vecScore,
    }));

    return {
      contexts,
      maxVectorScore,
      hasLexicalMatch,
      totalActiveChunks: activeRows.length,
    };
  }

  async askInThread(params: {
    userId: string;
    threadId: string;
    question: string;
    documentScopeId?: string | null;
  }): Promise<{ userMessage: ChatMessageDTO; assistantMessage: ChatMessageDTO; thread: ChatThreadDTO }> {
    const cleanQuestion = params.question.trim();
    if (!cleanQuestion) {
      throw new RagError('Question cannot be empty', 400);
    }

    const thread = this.appDb.db
      .prepare('SELECT * FROM chat_threads WHERE id = ? AND user_id = ?')
      .get(params.threadId, params.userId) as ThreadRow | undefined;

    if (!thread) {
      throw new RagError('Chat thread not found', 404);
    }

    const effectiveScopeId =
      params.documentScopeId !== undefined ? params.documentScopeId : thread.document_scope_id;

    if (effectiveScopeId) {
      const ownedDoc = this.appDb.db
        .prepare('SELECT id FROM documents WHERE id = ? AND user_id = ?')
        .get(effectiveScopeId, params.userId);
      if (!ownedDoc) {
        throw new RagError('Selected document no longer exists or is inaccessible', 404);
      }
    }

    const priorMsgs = this.appDb.db
      .prepare('SELECT role, content FROM chat_messages WHERE thread_id = ? AND user_id = ? ORDER BY created_at ASC')
      .all(params.threadId, params.userId) as Array<{ role: 'user' | 'assistant'; content: string }>;

    const userMsgId = crypto.randomUUID();
    const userMsgTime = new Date().toISOString();

    this.appDb.db
      .prepare(
        `INSERT INTO chat_messages (id, thread_id, user_id, role, content, abstained, abstention_reason, citations_json, created_at)
         VALUES (?, ?, ?, 'user', ?, 0, NULL, '[]', ?)`
      )
      .run(userMsgId, params.threadId, params.userId, cleanQuestion, userMsgTime);

    // Update thread title from the very first question
    let updatedTitle = thread.title;
    if (priorMsgs.length === 0 && (thread.title === 'New Conversation' || !thread.title)) {
      updatedTitle = cleanQuestion.length > 58 ? `${cleanQuestion.slice(0, 55)}...` : cleanQuestion;
    }

    const retrieval = await this.retrieveActiveChunks({
      userId: params.userId,
      question: cleanQuestion,
      documentScopeId: effectiveScopeId,
      topK: 8,
    });

    let finalContent = '';
    let abstained = false;
    let abstentionReason: string | null = null;
    let citations: CitationDTO[] = [];

    if (retrieval.totalActiveChunks === 0) {
      abstained = true;
      abstentionReason = effectiveScopeId
        ? 'No indexed content was found for the selected document.'
        : 'You have not uploaded any documents yet.';
      finalContent = effectiveScopeId
        ? 'I cannot answer yet because the selected document has no active indexed content.'
        : 'You have not uploaded any documents yet. Upload a PDF, DOCX, CSV, or Markdown file to start asking questions.';
    } else if (retrieval.maxVectorScore < 0.21 && !retrieval.hasLexicalMatch) {
      // Deterministic abstention gate before LLM call when similarity & lexical match are both near zero
      abstained = true;
      abstentionReason = 'No sufficiently relevant passages or table rows matched your question in your active documents.';
      finalContent =
        'I could not find a reliable answer to this in your active documents. None of your uploaded sections matched this topic closely enough to cite safely.';
    } else {
      const llmResp = await this.llm.generateGroundedAnswer({
        question: cleanQuestion,
        history: priorMsgs,
        contexts: retrieval.contexts,
      });

      if (llmResp.abstained) {
        abstained = true;
        abstentionReason = llmResp.abstentionReason;
        finalContent = llmResp.answer;
        citations = [];
      } else {
        const remapped = remapCitationsAndText(llmResp.answer, llmResp.citedIndices, retrieval.contexts);
        if (remapped.citations.length === 0) {
          abstained = true;
          abstentionReason = 'Answer lacked verifiable document citations.';
          finalContent = 'I could not find a reliable, verifiable answer to this in your active documents.';
        } else {
          finalContent = remapped.content;
          citations = remapped.citations;
        }
      }
    }

    const assistantMsgId = crypto.randomUUID();
    const assistantMsgTime = new Date().toISOString();

    this.appDb.transaction(() => {
      this.appDb.db
        .prepare(
          `INSERT INTO chat_messages (id, thread_id, user_id, role, content, abstained, abstention_reason, citations_json, created_at)
           VALUES (?, ?, ?, 'assistant', ?, ?, ?, ?, ?)`
        )
        .run(
          assistantMsgId,
          params.threadId,
          params.userId,
          finalContent,
          abstained ? 1 : 0,
          abstentionReason,
          JSON.stringify(citations),
          assistantMsgTime
        );

      this.appDb.db
        .prepare('UPDATE chat_threads SET title = ?, document_scope_id = ?, updated_at = ? WHERE id = ? AND user_id = ?')
        .run(updatedTitle, effectiveScopeId || null, assistantMsgTime, params.threadId, params.userId);
    });

    return {
      thread: {
        id: thread.id,
        title: updatedTitle,
        documentScopeId: effectiveScopeId || null,
        createdAt: thread.created_at,
        updatedAt: assistantMsgTime,
      },
      userMessage: {
        id: userMsgId,
        threadId: params.threadId,
        role: 'user',
        content: cleanQuestion,
        abstained: false,
        abstentionReason: null,
        citations: [],
        createdAt: userMsgTime,
      },
      assistantMessage: {
        id: assistantMsgId,
        threadId: params.threadId,
        role: 'assistant',
        content: finalContent,
        abstained,
        abstentionReason,
        citations,
        createdAt: assistantMsgTime,
      },
    };
  }
}
