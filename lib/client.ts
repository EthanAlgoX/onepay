import type { Snapshot } from './types';
export async function request(action: string, data: Record<string, unknown> = {}): Promise<Snapshot> {
  const mode = action === 'mode' ? data.mode : sessionStorage.getItem('onepay-v3-mode');
  const selected = mode === 'sandbox' ? 'sandbox' : 'mock';
  const headers = { 'x-onepay-mode': selected };
  const res = await fetch(
    action === 'generate' ? '/api/generate' : '/api/billing',
    action === 'state'
      ? { cache: 'no-store', headers }
      : {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...data, action }),
        },
  );
  const output = await res.json();
  if (!res.ok && action === 'state' && selected === 'sandbox' && output.error?.includes('沙箱已关闭')) {
    sessionStorage.removeItem('onepay-v3-mode');
    return request('state');
  }
  if (!res.ok) throw new Error(output.error || '请求未成功');
  if (action === 'mode') sessionStorage.setItem('onepay-v3-mode', selected);
  return output;
}
export const money = (channel: 'alipay' | 'creem', amount: number) =>
  (channel === 'alipay' ? '¥' : '$') + (amount / 100).toFixed(2);
export const provider = (ch: string) => (ch === 'alipay' ? '支付宝' : ch === 'creem' ? 'Creem' : '免费');
export const time = (d: number) =>
  new Date(d).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
