import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import type { AppConfig } from './config.js';
import { AppDatabase } from './db/database.js';
import { createRequireAuth } from './middleware/auth.js';
import { createAuthRouter } from './routes/auth.js';
import { createChatsRouter } from './routes/chats.js';
import { createDocumentsRouter } from './routes/documents.js';
import { AuthService } from './services/auth.js';
import { DocumentService } from './services/documents.js';
import { OpenAiLlmProvider, type LlmProvider } from './services/llm.js';
import { LocalExtractiveLlmProvider } from './services/localLlm.js';
import { RagService } from './services/rag.js';

export interface AppInstance {
  app: express.Express;
  appDb: AppDatabase;
  llmEngineName: string;
  close: () => void;
}

export function createApp(config: AppConfig, llmOverride?: LlmProvider): AppInstance {
  const appDb = new AppDatabase(config.dataDir);
  const useLocal = config.llmProvider === 'local' || (config.llmProvider === 'auto' && !config.openaiApiKey);
  const llmEngineName = llmOverride
    ? 'custom'
    : useLocal
      ? 'local-extractive'
      : `openai:${config.openaiChatModel}`;
  const llm =
    llmOverride ??
    (useLocal
      ? new LocalExtractiveLlmProvider()
      : new OpenAiLlmProvider(
          config.openaiApiKey,
          config.openaiChatModel,
          config.openaiEmbeddingModel,
          config.openaiBaseUrl
        ));

  const authService = new AuthService(appDb, config.jwtSecret);
  const documentService = new DocumentService(appDb, llm);
  const ragService = new RagService(appDb, llm);
  const requireAuth = createRequireAuth(authService, config.jwtSecret);

  const app = express();
  app.use(
    cors({
      origin: config.corsOrigin.split(',').map((s) => s.trim()),
      credentials: true,
    })
  );
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'virallens-doc-chat-api',
      engine: llmEngineName,
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/auth', createAuthRouter(authService, requireAuth));
  app.use('/api/documents', requireAuth, createDocumentsRouter(documentService, config.maxUploadBytes));
  app.use('/api/chats', requireAuth, createChatsRouter(ragService));

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({
          error: `File exceeds the ${Math.round(config.maxUploadBytes / (1024 * 1024))} MB limit.`,
        });
        return;
      }
      res.status(400).json({ error: err.message });
      return;
    }
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    res.status(500).json({ error: message });
  });

  return {
    app,
    appDb,
    llmEngineName,
    close: () => appDb.close(),
  };
}
