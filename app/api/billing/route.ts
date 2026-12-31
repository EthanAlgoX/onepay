import type { NextRequest } from 'next/server';
import { handle } from '../../../lib/http';
import { integrate } from '../../../lib/project';
export const runtime = 'nodejs';
export function GET(req: NextRequest) {
  return handle(req);
}
export function POST(req: NextRequest) {
  return handle(req, { apply: (text) => integrate(text).offer });
}
