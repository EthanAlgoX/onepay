import { createHmac, timingSafeEqual } from 'node:crypto';

// Only for the OnePay test relay. Verify exactly the bytes received before parsing.
export function verifyWebhook({ body, timestamp, signature, secret, projectId }) {
  if (
    !(body instanceof Uint8Array) ||
    body.length > 16384 ||
    typeof timestamp !== 'string' ||
    !/^[0-9]{10}$/.test(timestamp) ||
    Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > 300 ||
    typeof signature !== 'string' ||
    !/^v1=[0-9a-f]{64}$/.test(signature) ||
    typeof secret !== 'string' ||
    !/^whsec_[0-9a-f]{64}$/.test(secret) ||
    typeof projectId !== 'string' ||
    !/^prj_[0-9a-f]{32}$/.test(projectId)
  )
    return null;
  const expected = createHmac('sha256', secret)
    .update(timestamp + '.')
    .update(body)
    .digest();
  if (!timingSafeEqual(expected, Buffer.from(signature.slice(3), 'hex'))) return null;
  try {
    const event = JSON.parse(Buffer.from(body).toString('utf8'));
    if (
      event?.mode !== 'test' ||
      event.projectId !== projectId ||
      typeof event.id !== 'string' ||
      !/^evt_[0-9a-f]{32}$/.test(event.id) ||
      typeof event.type !== 'string' ||
      !/^[a-z]+\.[a-z]+$/.test(event.type) ||
      typeof event.createdAt !== 'string' ||
      !Number.isFinite(Date.parse(event.createdAt)) ||
      !event.data ||
      typeof event.data !== 'object' ||
      Array.isArray(event.data)
    )
      return null;
    return event;
  } catch {
    return null;
  }
}
