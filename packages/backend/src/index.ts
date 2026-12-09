import 'dotenv/config';
import { createApp } from './app.js';
import { checkSuperDocBinary } from './docx/superdoc-service.js';

const PORT = Number(process.env.PORT || 3001);
const app = createApp();

const superdocCheck = checkSuperDocBinary();

app.listen(PORT, () => {
  console.log(`[api] Contracts Connected API listening on http://localhost:${PORT}`);
  console.log(
    `[api] Gemini AI: ${process.env.GEMINI_API_KEY ? `enabled (${process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite'})` : 'disabled (manual fallback mode)'}`,
  );
  if (superdocCheck.ok) {
    console.log(`[api] ${superdocCheck.message}`);
  } else {
    console.error(`[api] WARNING: Embedded SuperDoc CLI binary is missing — ${superdocCheck.message}`);
  }
  console.log(`[api] OpenAPI docs: http://localhost:${PORT}/api/docs`);
});
