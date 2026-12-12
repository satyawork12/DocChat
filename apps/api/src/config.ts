import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..', '..');

dotenv.config({ path: path.join(repoRoot, '.env') });
dotenv.config({ path: path.resolve(__dirname, '..', '.env') });

function stripWrappingQuotes(value: string | undefined): string {
  if (!value) return '';
  return value.trim().replace(/^[\s"'\u201c\u201d]+|[\s"'\u201c\u201d]+$/g, '');
}

export type LlmMode = 'auto' | 'openai' | 'local';

export interface AppConfig {
  port: number;
  corsOrigin: string;
  jwtSecret: string;
  dataDir: string;
  llmProvider: LlmMode;
  openaiApiKey: string;
  openaiBaseUrl: string;
  openaiChatModel: string;
  openaiEmbeddingModel: string;
  maxUploadBytes: number;
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const rawDataDir = process.env.DATA_DIR || path.resolve(__dirname, '..', 'data');
  const resolvedDataDir = path.isAbsolute(rawDataDir)
    ? rawDataDir
    : path.resolve(__dirname, '..', rawDataDir);

  const rawMode = stripWrappingQuotes(process.env.LLM_PROVIDER).toLowerCase();
  const llmProvider: LlmMode =
    rawMode === 'local' || rawMode === 'openai' || rawMode === 'auto' ? rawMode : 'auto';

  return {
    port: Number(process.env.PORT || 4000),
    corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:3000',
    jwtSecret: stripWrappingQuotes(process.env.JWT_SECRET) || 'virallens-dev-only-secret-change-in-prod',
    dataDir: resolvedDataDir,
    llmProvider,
    openaiApiKey: stripWrappingQuotes(process.env.OPENAI_API_KEY),
    openaiBaseUrl: stripWrappingQuotes(process.env.OPENAI_BASE_URL) || 'https://api.openai.com/v1',
    openaiChatModel: stripWrappingQuotes(process.env.OPENAI_CHAT_MODEL) || 'gpt-4o-mini',
    openaiEmbeddingModel: stripWrappingQuotes(process.env.OPENAI_EMBEDDING_MODEL) || 'text-embedding-3-small',
    maxUploadBytes: Number(process.env.MAX_UPLOAD_MB || 25) * 1024 * 1024,
    ...overrides,
  };
}
