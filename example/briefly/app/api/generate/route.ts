import { generateReport } from '../../../lib/report';
export async function POST(req: Request) {
  const { topic } = await req.json();
  if (typeof topic !== 'string' || !topic.trim() || topic.length > 160) {
    return Response.json({ error: '请填写报告主题' }, { status: 400 });
  }
  return Response.json({ result: generateReport(topic.trim()) });
}
