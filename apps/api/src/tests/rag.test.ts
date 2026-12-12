import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { AddressInfo } from 'node:net';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { createApp, type AppInstance } from '../app.js';
import { loadConfig } from '../config.js';
import type { DocumentBriefResult, GroundedAnswerResult, LlmProvider, RetrievedContextInput } from '../services/llm.js';
import { parseDocumentBuffer } from '../services/parser.js';
import { isDocumentOverviewQuestion } from '../services/rag.js';

/**
 * Deterministic local embedding + grounded answer provider for isolated CI-safe tests.
 * Uses bag-of-words hashed projections (256-d) so semantic + lexical tests are repeatable and fast.
 */
class DeterministicTestLlm implements LlmProvider {
  private embedOne(text: string): Float32Array {
    const vec = new Float32Array(256);
    const tokens = text
      .toLowerCase()
      .replace(/[^a-z0-9$%]+/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 2);
    for (const token of tokens) {
      let h = 2166136261;
      for (let i = 0; i < token.length; i++) {
        h ^= token.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      const idx = Math.abs(h) % vec.length;
      vec[idx] += 1;
    }
    let norm = 0;
    for (let i = 0; i < vec.length; i++) norm += vec[i] * vec[i];
    norm = Math.sqrt(norm);
    if (norm > 0) {
      for (let i = 0; i < vec.length; i++) vec[i] /= norm;
    }
    return vec;
  }

  async embedTexts(texts: string[]): Promise<Float32Array[]> {
    return texts.map((t) => this.embedOne(t));
  }

  async generateDocumentBrief(params: {
    filename: string;
    pageCount: number;
    tableCount: number;
    sampleChunks: string[];
  }): Promise<DocumentBriefResult> {
    return {
      docType: params.tableCount > 0 ? 'Structured Report' : 'Policy Document',
      summary: `Brief for ${params.filename} (${params.pageCount} pages, ${params.tableCount} tables).`,
      keyTopics: ['compliance', 'pricing', 'terms'],
      suggestedQuestions: [`What are the key details in ${params.filename}?`],
    };
  }

  async generateGroundedAnswer(params: {
    question: string;
    history: Array<{ role: 'user' | 'assistant'; content: string }>;
    contexts: RetrievedContextInput[];
  }): Promise<GroundedAnswerResult> {
    if (isDocumentOverviewQuestion(params.question) && params.contexts.length > 0) {
      const top = params.contexts[0];
      return {
        abstained: false,
        abstentionReason: null,
        answer: `Overview of ${top.documentTitle} (v${top.versionNumber}): ${top.content.slice(0, 240)} [${top.index}]`,
        citedIndices: [top.index],
      };
    }

    const testStop = new Set(['what', 'when', 'where', 'which', 'with', 'from', 'that', 'this', 'does', 'and', 'the', 'for', 'are']);
    const qTokens = params.question
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 3 && !testStop.has(t));

    // Check whether at least 2 meaningful whole-word question terms appear in top retrieved contexts
    const matching = params.contexts.filter((ctx) => {
      const lower = ctx.content.toLowerCase();
      const hits = qTokens.filter((t) => new RegExp(`\\b${t}\\b`, 'i').test(lower)).length;
      return hits >= Math.min(2, Math.max(1, qTokens.length));
    });

    if (matching.length === 0) {
      return {
        abstained: true,
        abstentionReason: 'No matching evidence found in the retrieved active document excerpts.',
        answer: 'I could not find a reliable answer to this in your active documents.',
        citedIndices: [],
      };
    }

    const top = matching[0];
    return {
      abstained: false,
      abstentionReason: null,
      answer: `Based on ${top.documentTitle} (v${top.versionNumber}): ${top.content.slice(0, 260)} [${top.index}]`,
      citedIndices: [top.index],
    };
  }
}

async function buildTableHeavyPdf(): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  // Page 1: Title, prose, and 4-column SLA/Pricing table
  const page1 = pdf.addPage([612, 792]);
  page1.drawText('Master Service Agreement & Pricing', { x: 50, y: 740, size: 18, font: bold });
  page1.drawText('1. Service Tiers and Penalties', { x: 50, y: 705, size: 13, font: bold });
  page1.drawText('All enterprise customers receive dedicated account support under the tiers below.', {
    x: 50,
    y: 685,
    size: 10,
    font,
  });

  const rows1 = [
    ['Plan', 'Monthly Fee', 'Uptime SLA', 'Penalty Cap'],
    ['Starter', '$500/mo', '99.50%', '$5,000'],
    ['Growth', '$1,800/mo', '99.90%', '$25,000'],
    ['Enterprise', '$4,800/mo', '99.99%', '$120,000'],
  ];
  const colXs1 = [50, 175, 295, 415];
  rows1.forEach((row, rIdx) => {
    const y = 645 - rIdx * 22;
    row.forEach((cell, cIdx) => {
      page1.drawText(cell, {
        x: colXs1[cIdx],
        y,
        size: 10,
        font: rIdx === 0 ? bold : font,
      });
    });
  });

  // Page 2: Regional compliance table
  const page2 = pdf.addPage([612, 792]);
  page2.drawText('2. Regional Compliance Matrix', { x: 50, y: 730, size: 14, font: bold });
  const rows2 = [
    ['Region', 'Retention Days', 'Encryption Standard'],
    ['EU-West', '365 days', 'AES-256-GCM'],
    ['US-East', '730 days', 'FIPS-140-3'],
  ];
  const colXs2 = [50, 210, 360];
  rows2.forEach((row, rIdx) => {
    const y = 690 - rIdx * 22;
    row.forEach((cell, cIdx) => {
      page2.drawText(cell, {
        x: colXs2[cIdx],
        y,
        size: 10,
        font: rIdx === 0 ? bold : font,
      });
    });
  });

  const bytes = await pdf.save();
  return Buffer.from(bytes);
}

let tempDir = '';
let instance: AppInstance;
let baseUrl = '';

before(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'virallens-test-'));
  const cfg = loadConfig({
    dataDir: tempDir,
    jwtSecret: 'test-secret-key-for-unit-suite',
    openaiApiKey: 'test-not-used-because-overridden',
  });
  instance = createApp(cfg, new DeterministicTestLlm());
  await new Promise<void>((resolve) => {
    const srv = instance.app.listen(0, () => {
      const addr = srv.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      // Store server close handle cleanly on instance
      const origClose = instance.close;
      instance.close = () => {
        srv.close();
        origClose();
      };
      resolve();
    });
  });
});

after(() => {
  instance.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

async function apiJson(
  method: string,
  route: string,
  token?: string,
  body?: unknown
): Promise<{ status: number; data: any }> {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function uploadBuffer(
  route: string,
  token: string,
  filename: string,
  mimeType: string,
  buffer: Buffer
): Promise<{ status: number; data: any }> {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(buffer)], { type: mimeType }), filename);
  const res = await fetch(`${baseUrl}${route}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

test('parses multi-page table-heavy PDF into Markdown tables with accurate page numbers', async () => {
  const pdfBuf = await buildTableHeavyPdf();
  const parsed = await parseDocumentBuffer(pdfBuf, 'sla_pricing.pdf', 'application/pdf');

  assert.equal(parsed.pageCount, 2);
  assert.ok(parsed.tableCount >= 2, `Expected at least 2 tables, got ${parsed.tableCount}`);

  const tableBlocks = parsed.blocks.filter((b) => b.type === 'table');
  assert.ok(tableBlocks.some((b) => b.pageNumber === 1 && b.text.includes('| Enterprise | $4,800/mo | 99.99% | $120,000 |')));
  assert.ok(tableBlocks.some((b) => b.pageNumber === 2 && b.text.includes('| EU-West | 365 days | AES-256-GCM |')));
});

test('enforces strict multi-tenant isolation, active-version-only RAG, abstention, and true hard delete', async () => {
  // 1. Two independent users sign up
  const signupA = await apiJson('POST', '/api/auth/signup', undefined, {
    email: 'alice@example.com',
    name: 'Alice',
    password: 'StrongPassword123!',
  });
  assert.equal(signupA.status, 201);
  const tokenA = signupA.data.token as string;

  const signupB = await apiJson('POST', '/api/auth/signup', undefined, {
    email: 'bob@example.com',
    name: 'Bob',
    password: 'StrongPassword123!',
  });
  assert.equal(signupB.status, 201);
  const tokenB = signupB.data.token as string;

  // 2. Alice uploads a table-heavy PDF & a versioned policy document
  const pdfBuf = await buildTableHeavyPdf();
  const pdfUpload = await uploadBuffer('/api/documents', tokenA, 'sla_pricing.pdf', 'application/pdf', pdfBuf);
  assert.equal(pdfUpload.status, 201);
  const pdfDocId = pdfUpload.data.document.id as string;

  const v1Text = Buffer.from('# Termination Policy\nEarly termination penalty fee is $10,000 with 30 days notice.\n');
  const v1Upload = await uploadBuffer('/api/documents', tokenA, 'vendor_policy.md', 'text/markdown', v1Text);
  assert.equal(v1Upload.status, 201);
  assert.equal(v1Upload.data.document.activeVersion.versionNumber, 1);
  const policyDocId = v1Upload.data.document.id as string;

  // 3. Bob cannot view, version, or delete Alice's documents, and Bob's RAG cannot see Alice's data
  const bobGet = await apiJson('GET', `/api/documents/${policyDocId}`, tokenB);
  assert.equal(bobGet.status, 404);

  const bobDelete = await apiJson('DELETE', `/api/documents/${policyDocId}`, tokenB);
  assert.equal(bobDelete.status, 404);

  const bobThread = await apiJson('POST', '/api/chats', tokenB, { title: 'Bob chat' });
  assert.equal(bobThread.status, 201);
  const bobAsk = await apiJson('POST', `/api/chats/${bobThread.data.thread.id}/messages`, tokenB, {
    question: 'What is the Enterprise monthly fee and penalty cap?',
  });
  assert.equal(bobAsk.status, 201);
  assert.equal(bobAsk.data.assistantMessage.abstained, true);
  assert.equal(bobAsk.data.assistantMessage.citations.length, 0);

  // 4. Alice uploads v2 of vendor_policy.md; v1 must NEVER appear in answers
  const v2Text = Buffer.from('# Termination Policy\nEarly termination penalty fee is $25,000 with 60 days notice.\n');
  const v2Upload = await uploadBuffer('/api/documents', tokenA, 'vendor_policy.md', 'text/markdown', v2Text);
  assert.equal(v2Upload.status, 201);
  assert.equal(v2Upload.data.replacedPreviousVersion, true);
  assert.equal(v2Upload.data.previousVersionNumber, 1);
  assert.equal(v2Upload.data.document.activeVersion.versionNumber, 2);

  // Grab storage paths before delete so we can prove physical disk cleanup later
  const versionRowsBeforeDelete = instance.appDb.db
    .prepare('SELECT storage_path, is_active FROM document_versions WHERE document_id = ? ORDER BY version_number ASC')
    .all(policyDocId) as Array<{ storage_path: string; is_active: number }>;
  assert.equal(versionRowsBeforeDelete.length, 2);
  assert.equal(versionRowsBeforeDelete[0].is_active, 0);
  assert.equal(versionRowsBeforeDelete[1].is_active, 1);
  for (const row of versionRowsBeforeDelete) {
    assert.equal(fs.existsSync(row.storage_path), true);
  }

  // Alice asks about the termination penalty -> must cite v2 ($25,000), never v1 ($10,000)
  const aliceThread = await apiJson('POST', '/api/chats', tokenA, { title: 'Alice chat' });
  const askPolicy = await apiJson('POST', `/api/chats/${aliceThread.data.thread.id}/messages`, tokenA, {
    question: 'What is the early termination penalty fee?',
  });
  assert.equal(askPolicy.status, 201);
  assert.equal(askPolicy.data.assistantMessage.abstained, false);
  assert.ok(askPolicy.data.assistantMessage.content.includes('$25,000'));
  assert.ok(!askPolicy.data.assistantMessage.content.includes('$10,000'));
  assert.equal(askPolicy.data.assistantMessage.citations[0].versionNumber, 2);

  // Alice asks about the PDF table -> must retrieve table row accurately with page 1 citation
  const askPdfTable = await apiJson('POST', `/api/chats/${aliceThread.data.thread.id}/messages`, tokenA, {
    question: 'What is the Enterprise monthly fee and penalty cap?',
    documentScopeId: pdfDocId,
  });
  assert.equal(askPdfTable.status, 201);
  assert.equal(askPdfTable.data.assistantMessage.abstained, false);
  assert.ok(askPdfTable.data.assistantMessage.content.includes('$4,800/mo'));
  assert.equal(askPdfTable.data.assistantMessage.citations[0].chunkType, 'table');
  assert.equal(askPdfTable.data.assistantMessage.citations[0].pageStart, 1);

  // 5. Alice asks general overview questions ("what this pdf about", "summarize the pdf") -> returns grounded overview, does NOT abstain
  const askOverview = await apiJson('POST', `/api/chats/${aliceThread.data.thread.id}/messages`, tokenA, {
    question: 'what this pdf about',
    documentScopeId: pdfDocId,
  });
  assert.equal(askOverview.status, 201);
  assert.equal(askOverview.data.assistantMessage.abstained, false);
  assert.ok(askOverview.data.assistantMessage.citations.length >= 1);

  const askSummarize = await apiJson('POST', `/api/chats/${aliceThread.data.thread.id}/messages`, tokenA, {
    question: 'summarize the pdf',
    documentScopeId: pdfDocId,
  });
  assert.equal(askSummarize.status, 201);
  assert.equal(askSummarize.data.assistantMessage.abstained, false);

  // 6. Alice asks an out-of-scope question -> must abstain rather than fabricate
  const askMissing = await apiJson('POST', `/api/chats/${aliceThread.data.thread.id}/messages`, tokenA, {
    question: 'What is the CEO home street address and favorite color?',
  });
  assert.equal(askMissing.status, 201);
  assert.equal(askMissing.data.assistantMessage.abstained, true);
  assert.equal(askMissing.data.assistantMessage.citations.length, 0);

  // 6. Alice hard-deletes vendor_policy.md -> zero DB rows, zero FTS rows, zero disk files, follow-up abstains
  const delRes = await apiJson('DELETE', `/api/documents/${policyDocId}`, tokenA);
  assert.equal(delRes.status, 200);
  assert.equal(delRes.data.deletedVersions, 2);
  assert.equal(delRes.data.deletedFiles, 2);

  for (const row of versionRowsBeforeDelete) {
    assert.equal(fs.existsSync(row.storage_path), false);
  }
  const remainingDocs = instance.appDb.db
    .prepare('SELECT COUNT(*) AS cnt FROM documents WHERE id = ?')
    .get(policyDocId) as { cnt: number };
  const remainingChunks = instance.appDb.db
    .prepare('SELECT COUNT(*) AS cnt FROM chunks WHERE document_id = ?')
    .get(policyDocId) as { cnt: number };
  const remainingFts = instance.appDb.db
    .prepare('SELECT COUNT(*) AS cnt FROM chunks_fts WHERE document_id = ?')
    .get(policyDocId) as { cnt: number };

  assert.equal(remainingDocs.cnt, 0);
  assert.equal(remainingChunks.cnt, 0);
  assert.equal(remainingFts.cnt, 0);

  const askAfterDelete = await apiJson('POST', `/api/chats/${aliceThread.data.thread.id}/messages`, tokenA, {
    question: 'What is the early termination notice period?',
    documentScopeId: null,
  });
  assert.equal(askAfterDelete.status, 201);
  assert.equal(askAfterDelete.data.assistantMessage.abstained, true);

  // 7. Hard-delete the remaining PDF too and verify complete cleanup across DB + disk
  const delPdf = await apiJson('DELETE', `/api/documents/${pdfDocId}`, tokenA);
  assert.equal(delPdf.status, 200);
  const allDocsLeft = instance.appDb.db
    .prepare('SELECT COUNT(*) AS cnt FROM documents')
    .get() as { cnt: number };
  assert.equal(allDocsLeft.cnt, 0);
});
