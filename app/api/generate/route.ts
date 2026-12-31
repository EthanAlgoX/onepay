import { handle } from '../../../lib/http';
import type { NextRequest } from 'next/server';
export const runtime = 'nodejs';
export function POST(req: NextRequest) {
  return handle(req, { generate: true });
}
