import { Router } from 'express';
import { z } from 'zod';
import type { AuthenticatedRequest } from '../middleware/auth.js';
import { RagError, RagService } from '../services/rag.js';

const createThreadSchema = z.object({
  title: z.string().trim().max(120).optional(),
  documentScopeId: z.string().uuid().nullable().optional(),
});

const updateScopeSchema = z.object({
  documentScopeId: z.string().uuid().nullable(),
});

const askSchema = z.object({
  question: z.string().trim().min(1, 'Question cannot be empty').max(4000),
  documentScopeId: z.string().uuid().nullable().optional(),
});

export function createChatsRouter(ragService: RagService) {
  const router = Router();

  router.get('/', (req: AuthenticatedRequest, res) => {
    const threads = ragService.listThreads(req.user!.id);
    res.json({ threads });
  });

  router.post('/', (req: AuthenticatedRequest, res) => {
    const parsed = createThreadSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid thread request' });
      return;
    }

    try {
      const thread = ragService.createThread(
        req.user!.id,
        parsed.data.title,
        parsed.data.documentScopeId ?? null
      );
      res.status(201).json({ thread });
    } catch (err) {
      if (err instanceof RagError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'Failed to create conversation' });
    }
  });

  router.get('/:id', (req: AuthenticatedRequest, res) => {
    try {
      const data = ragService.getThreadMessages(req.user!.id, String(req.params.id));
      res.json(data);
    } catch (err) {
      if (err instanceof RagError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'Failed to load conversation' });
    }
  });

  router.patch('/:id/scope', (req: AuthenticatedRequest, res) => {
    const parsed = updateScopeSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid scope' });
      return;
    }

    try {
      const thread = ragService.updateThreadScope(
        req.user!.id,
        String(req.params.id),
        parsed.data.documentScopeId
      );
      res.json({ thread });
    } catch (err) {
      if (err instanceof RagError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'Failed to update conversation scope' });
    }
  });

  router.post('/:id/messages', async (req: AuthenticatedRequest, res) => {
    const parsed = askSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid message payload' });
      return;
    }

    try {
      const result = await ragService.askInThread({
        userId: req.user!.id,
        threadId: String(req.params.id),
        question: parsed.data.question,
        documentScopeId: parsed.data.documentScopeId,
      });
      res.status(201).json(result);
    } catch (err) {
      if (err instanceof RagError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      const message = err instanceof Error ? err.message : 'Failed to generate answer';
      res.status(500).json({ error: message });
    }
  });

  router.delete('/:id', (req: AuthenticatedRequest, res) => {
    try {
      ragService.deleteThread(req.user!.id, String(req.params.id));
      res.json({ deleted: true });
    } catch (err) {
      if (err instanceof RagError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'Failed to delete conversation' });
    }
  });

  return router;
}
