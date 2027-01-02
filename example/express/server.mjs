import express from 'express';

const app = express();
app.use(express.json());
app.use(express.static('public'));
app.post('/api/rewrite', (req, res) => {
  const text = String(req.body?.text ?? '').trim();
  if (!text) return res.status(400).json({ error: '请输入一段文字。' });
  return res.json({ result: text.replace(/我觉得|实际上|非常地|归根结底|可以说|基本上|总的来说/g, '') });
});
app.listen(3195, '127.0.0.1', () => console.log('http://127.0.0.1:3195/'));
