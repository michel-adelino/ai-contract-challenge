import 'dotenv/config';
import { createApp } from './app.js';

const PORT = Number(process.env.PORT || 3001);
const app = createApp();

app.listen(PORT, () => {
  console.log(`[api] Contracts Connected API listening on http://localhost:${PORT}`);
  console.log(
    `[api] Gemini AI: ${process.env.GEMINI_API_KEY ? `enabled (${process.env.GEMINI_MODEL || 'gemini-3.8-flash'})` : 'disabled (manual fallback mode)'}`,
  );
  console.log(`[api] OpenAPI docs: http://localhost:${PORT}/api/docs`);
});
