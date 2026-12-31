import type { NextRequest } from 'next/server';
import { platform } from '../../../lib/platform';
export const runtime = 'nodejs';
export function GET(req: NextRequest) {
  return platform(req, 'console');
}
export const POST = GET;
