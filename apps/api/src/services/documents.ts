import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DocumentDetailDTO, DocumentDTO, DocumentVersionDTO, UploadResponseDTO } from '@virallens/shared';
import type { AppDatabase } from '../db/database.js';
import { chunkParsedBlocks } from './chunker.js';
import type { LlmProvider } from './llm.js';
import { parseDocumentBuffer } from './parser.js';

interface DocumentRow {
  id: string;
  user_id: string;
  title: string;
  normalized_name: string;
  active_version_id: string;
  created_at: string;
  updated_at: string;
}

interface DocumentVersionRow {
  id: string;
  document_id: string;
  user_id: string;
  version_number: number;
  original_filename: string;
  mime_type: string;
  file_size: number;
  storage_path: string;
  sha256: string;
  page_count: number;
  table_count: number;
  chunk_count: number;
  doc_type: string;
  summary: string;
  key_topics_json: string;
  suggested_questions_json: string;
  is_active: number;
  created_at: string;
}

function mapVersionRow(row: DocumentVersionRow): DocumentVersionDTO {
  return {
    id: row.id,
    documentId: row.document_id,
    versionNumber: row.version_number,
    originalFilename: row.original_filename,
    mimeType: row.mime_type,
    fileSize: row.file_size,
    pageCount: row.page_count,
    tableCount: row.table_count,
    chunkCount: row.chunk_count,
    docType: row.doc_type,
    summary: row.summary,
    keyTopics: JSON.parse(row.key_topics_json) as string[],
    suggestedQuestions: JSON.parse(row.suggested_questions_json) as string[],
    isActive: row.is_active === 1,
    createdAt: row.created_at,
  };
}

export function normalizeDocumentName(filename: string): string {
  return path.basename(filename).trim().toLowerCase();
}

export function float32ToBuffer(vec: Float32Array): Buffer {
  return Buffer.from(vec.buffer, vec.byteOffset, vec.byteLength);
}

export function bufferToFloat32(buf: Uint8Array): Float32Array {
  const aligned = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return new Float32Array(aligned);
}

export class DocumentError extends Error {
  constructor(message: string, public readonly statusCode: number) {
    super(message);
    this.name = 'DocumentError';
  }
}

export class DocumentService {
  constructor(private readonly appDb: AppDatabase, private readonly llm: LlmProvider) {}

  async uploadDocument(params: {
    userId: string;
    buffer: Buffer;
    originalFilename: string;
    mimeType: string;
    targetDocumentId?: string;
  }): Promise<UploadResponseDTO> {
    const safeFilename = path.basename(params.originalFilename || 'document.txt').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
    const parsed = await parseDocumentBuffer(params.buffer, safeFilename, params.mimeType);
    const chunks = chunkParsedBlocks(parsed.blocks);

    if (chunks.length === 0) {
      throw new DocumentError(
        'No readable text or tables could be extracted from this file. Scanned image-only PDFs without embedded text are not supported yet.',
        422
      );
    }

    // Generate embeddings & document brief before opening DB write lock
    const embeddings = await this.llm.embedTexts(chunks.map((c) => c.content));
    if (embeddings.length !== chunks.length) {
      throw new DocumentError('Embedding generation count mismatch', 500);
    }

    const brief = await this.llm.generateDocumentBrief({
      filename: safeFilename,
      pageCount: parsed.pageCount,
      tableCount: parsed.tableCount,
      sampleChunks: chunks.slice(0, 6).map((c) => c.content),
    });

    const normalizedName = normalizeDocumentName(safeFilename);
    const sha256 = crypto.createHash('sha256').update(params.buffer).digest('hex');
    const now = new Date().toISOString();

    const userUploadDir = path.join(this.appDb.uploadsDir, params.userId);
    fs.mkdirSync(userUploadDir, { recursive: true });
    const versionId = crypto.randomUUID();
    const storagePath = path.join(userUploadDir, `${versionId}_${safeFilename}`);
    fs.writeFileSync(storagePath, params.buffer);

    let documentId = '';
    let replacedPreviousVersion = false;
    let previousVersionNumber: number | null = null;
    let newVersionNumber = 1;

    try {
      this.appDb.transaction(() => {
        let existingDoc: DocumentRow | undefined;
        if (params.targetDocumentId) {
          existingDoc = this.appDb.db
            .prepare('SELECT * FROM documents WHERE id = ? AND user_id = ?')
            .get(params.targetDocumentId, params.userId) as DocumentRow | undefined;
          if (!existingDoc) {
            throw new DocumentError('Target document not found', 404);
          }
        } else {
          existingDoc = this.appDb.db
            .prepare('SELECT * FROM documents WHERE user_id = ? AND normalized_name = ?')
            .get(params.userId, normalizedName) as DocumentRow | undefined;
        }

        if (existingDoc) {
          documentId = existingDoc.id;
          const maxRow = this.appDb.db
            .prepare('SELECT COALESCE(MAX(version_number), 0) AS max_ver FROM document_versions WHERE document_id = ? AND user_id = ?')
            .get(documentId, params.userId) as { max_ver: number };
          previousVersionNumber = maxRow.max_ver;
          newVersionNumber = previousVersionNumber + 1;
          replacedPreviousVersion = true;

          // Deactivate all prior versions and purge their FTS5 entries so old versions never leak
          this.appDb.db
            .prepare('UPDATE document_versions SET is_active = 0 WHERE document_id = ? AND user_id = ?')
            .run(documentId, params.userId);

          this.appDb.db
            .prepare('DELETE FROM chunks_fts WHERE document_id = ? AND user_id = ?')
            .run(documentId, params.userId);

          this.appDb.db
            .prepare('UPDATE documents SET active_version_id = ?, updated_at = ? WHERE id = ? AND user_id = ?')
            .run(versionId, now, documentId, params.userId);
        } else {
          documentId = crypto.randomUUID();
          this.appDb.db
            .prepare(
              'INSERT INTO documents (id, user_id, title, normalized_name, active_version_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
            )
            .run(documentId, params.userId, safeFilename, normalizedName, versionId, now, now);
        }

        this.appDb.db
          .prepare(
            `INSERT INTO document_versions (
              id, document_id, user_id, version_number, original_filename, mime_type, file_size,
              storage_path, sha256, page_count, table_count, chunk_count, doc_type, summary,
              key_topics_json, suggested_questions_json, is_active, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
          )
          .run(
            versionId,
            documentId,
            params.userId,
            newVersionNumber,
            safeFilename,
            params.mimeType || 'application/octet-stream',
            params.buffer.byteLength,
            storagePath,
            sha256,
            parsed.pageCount,
            parsed.tableCount,
            chunks.length,
            brief.docType,
            brief.summary,
            JSON.stringify(brief.keyTopics),
            JSON.stringify(brief.suggestedQuestions),
            now
          );

        const insertChunk = this.appDb.db.prepare(
          `INSERT INTO chunks (
            id, user_id, document_id, version_id, chunk_index, page_start, page_end,
            section_title, chunk_type, content, token_estimate, embedding, embedding_dim, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );

        const insertFts = this.appDb.db.prepare(
          'INSERT INTO chunks_fts (chunk_id, user_id, document_id, version_id, section_title, content) VALUES (?, ?, ?, ?, ?, ?)'
        );

        for (let i = 0; i < chunks.length; i++) {
          const chunk = chunks[i];
          const vec = embeddings[i];
          const chunkId = crypto.randomUUID();
          insertChunk.run(
            chunkId,
            params.userId,
            documentId,
            versionId,
            chunk.chunkIndex,
            chunk.pageStart,
            chunk.pageEnd,
            chunk.sectionTitle,
            chunk.chunkType,
            chunk.content,
            chunk.tokenEstimate,
            float32ToBuffer(vec),
            vec.length,
            now
          );
          insertFts.run(
            chunkId,
            params.userId,
            documentId,
            versionId,
            chunk.sectionTitle || '',
            chunk.content
          );
        }
      });
    } catch (err) {
      fs.rmSync(storagePath, { force: true });
      throw err;
    }

    const doc = this.getDocumentDetail(params.userId, documentId);
    if (!doc) {
      throw new DocumentError('Failed to load newly uploaded document', 500);
    }

    return {
      document: doc,
      replacedPreviousVersion,
      previousVersionNumber,
    };
  }

  listDocuments(userId: string): DocumentDTO[] {
    const docs = this.appDb.db
      .prepare('SELECT * FROM documents WHERE user_id = ? ORDER BY updated_at DESC')
      .all(userId) as unknown as DocumentRow[];

    const results: DocumentDTO[] = [];
    for (const doc of docs) {
      const activeVer = this.appDb.db
        .prepare('SELECT * FROM document_versions WHERE id = ? AND user_id = ?')
        .get(doc.active_version_id, userId) as DocumentVersionRow | undefined;

      if (!activeVer) continue;
      const countRow = this.appDb.db
        .prepare('SELECT COUNT(*) AS cnt FROM document_versions WHERE document_id = ? AND user_id = ?')
        .get(doc.id, userId) as { cnt: number };

      results.push({
        id: doc.id,
        title: doc.title,
        normalizedName: doc.normalized_name,
        activeVersionId: doc.active_version_id,
        activeVersion: mapVersionRow(activeVer),
        versionCount: countRow.cnt,
        createdAt: doc.created_at,
        updatedAt: doc.updated_at,
      });
    }
    return results;
  }

  getDocumentDetail(userId: string, documentId: string): DocumentDetailDTO | null {
    const doc = this.appDb.db
      .prepare('SELECT * FROM documents WHERE id = ? AND user_id = ?')
      .get(documentId, userId) as DocumentRow | undefined;

    if (!doc) return null;

    const versions = this.appDb.db
      .prepare('SELECT * FROM document_versions WHERE document_id = ? AND user_id = ? ORDER BY version_number DESC')
      .all(documentId, userId) as unknown as DocumentVersionRow[];

    const activeVer = versions.find((v) => v.id === doc.active_version_id) || versions[0];
    if (!activeVer) return null;

    return {
      id: doc.id,
      title: doc.title,
      normalizedName: doc.normalized_name,
      activeVersionId: doc.active_version_id,
      activeVersion: mapVersionRow(activeVer),
      versionCount: versions.length,
      createdAt: doc.created_at,
      updatedAt: doc.updated_at,
      versions: versions.map(mapVersionRow),
    };
  }

  deleteDocument(userId: string, documentId: string): { deletedVersions: number; deletedFiles: number } {
    const doc = this.appDb.db
      .prepare('SELECT id FROM documents WHERE id = ? AND user_id = ?')
      .get(documentId, userId) as { id: string } | undefined;

    if (!doc) {
      throw new DocumentError('Document not found', 404);
    }

    const versionRows = this.appDb.db
      .prepare('SELECT storage_path FROM document_versions WHERE document_id = ? AND user_id = ?')
      .all(documentId, userId) as Array<{ storage_path: string }>;

    this.appDb.transaction(() => {
      this.appDb.db
        .prepare('DELETE FROM chunks_fts WHERE document_id = ? AND user_id = ?')
        .run(documentId, userId);

      // Cascades document_versions and chunks via foreign keys
      this.appDb.db
        .prepare('DELETE FROM documents WHERE id = ? AND user_id = ?')
        .run(documentId, userId);
    });

    let deletedFiles = 0;
    for (const row of versionRows) {
      if (row.storage_path && fs.existsSync(row.storage_path)) {
        fs.rmSync(row.storage_path, { force: true });
        deletedFiles++;
      }
    }

    return {
      deletedVersions: versionRows.length,
      deletedFiles,
    };
  }
}
