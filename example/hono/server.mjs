import { Hono } from 'hono';
import { serve } from '@hono/node-server';

const app = new Hono();
app.get('/', (c) => c.text('POST /api/rewrite · JSON {"text":"hello"}'));
app.post('/api/rewrite', async (c) => {
  const { text } = await c.req.json();
  if (!text) return c.json({ error: '请输入一段文字。' }, 400);
  return c.json({ result: String(text).trim().replace(/\s+/g, ' ') });
});
serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 3196 });
