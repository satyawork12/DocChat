import { Router } from 'express';
import multer from 'multer';
import type { AuthenticatedRequest } from '../middleware/auth.js';
import { DocumentError, DocumentService } from '../services/documents.js';

export function createDocumentsRouter(documentService: DocumentService, maxUploadBytes: number) {
  const router = Router();
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxUploadBytes },
  });

  router.get('/', (req: AuthenticatedRequest, res) => {
    const documents = documentService.listDocuments(req.user!.id);
    res.json({ documents });
  });

  router.get('/:id', (req: AuthenticatedRequest, res) => {
    const detail = documentService.getDocumentDetail(req.user!.id, String(req.params.id));
    if (!detail) {
      res.status(404).json({ error: 'Document not found' });
      return;
    }
    res.json({ document: detail });
  });

  router.post('/', upload.single('file'), async (req: AuthenticatedRequest, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'Please attach a file using the "file" field.' });
      return;
    }

    try {
      const result = await documentService.uploadDocument({
        userId: req.user!.id,
        buffer: req.file.buffer,
        originalFilename: req.file.originalname,
        mimeType: req.file.mimetype,
      });
      res.status(201).json(result);
    } catch (err) {
      if (err instanceof DocumentError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      const status = typeof (err as { status?: number })?.status === 'number' ? (err as { status: number }).status : 400;
      const message = err instanceof Error ? err.message : 'Failed to process uploaded document';
      res.status(status).json({ error: message });
    }
  });

  router.post('/:id/versions', upload.single('file'), async (req: AuthenticatedRequest, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'Please attach a file using the "file" field.' });
      return;
    }

    try {
      const result = await documentService.uploadDocument({
        userId: req.user!.id,
        buffer: req.file.buffer,
        originalFilename: req.file.originalname,
        mimeType: req.file.mimetype,
        targetDocumentId: String(req.params.id),
      });
      res.status(201).json(result);
    } catch (err) {
      if (err instanceof DocumentError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      const status = typeof (err as { status?: number })?.status === 'number' ? (err as { status: number }).status : 400;
      const message = err instanceof Error ? err.message : 'Failed to upload new document version';
      res.status(status).json({ error: message });
    }
  });

  router.delete('/:id', (req: AuthenticatedRequest, res) => {
    try {
      const summary = documentService.deleteDocument(req.user!.id, String(req.params.id));
      res.json({ deleted: true, ...summary });
    } catch (err) {
      if (err instanceof DocumentError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'Failed to delete document' });
    }
  });

  return router;
}
