import { loadConfig } from './config.js';
import { createApp } from './app.js';

const config = loadConfig();

if (config.llmProvider === 'openai' && !config.openaiApiKey) {
  console.error(
    '[API] ERROR: LLM_PROVIDER=openai requires OPENAI_API_KEY in .env or your environment.'
  );
  process.exit(1);
}

const { app, llmEngineName, close } = createApp(config);

const server = app.listen(config.port, () => {
  console.log(`[API] ViralLens DocChat listening on http://localhost:${config.port} (engine: ${llmEngineName})`);
});

function shutdown() {
  server.close(() => {
    close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
