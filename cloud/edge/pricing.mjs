// Only the Sites service understands these extra test channels and plans.
// Keep channel labels and the quote calculation together across Sites clients.
export const channelLabels = { alipay: '支付宝', wechat: '微信支付', creem: 'Creem', stripe: 'Stripe' };
export const usesUsd = (channel) => channel === 'creem' || channel === 'stripe';
export const enabledChannels = (wechat = false, stripe = false) => [
  'alipay',
  ...(wechat ? ['wechat'] : []),
  'creem',
  ...(stripe ? ['stripe'] : []),
];

// Normalize each explicitly paired provider before calling the same bounded
// price and currency parser as local projects. Never silently replace Creem.
const overseas =
  /(?<![a-z_])(?:creem\s*(?:、|和|与|及|\/|\+|,|&|\band\b)\s*stripe|stripe\s*(?:、|和|与|及|\/|\+|,|&|\band\b)\s*creem)(?![a-z_])/i;
const pair =
  /(?:支付宝|alipay)\s*(?:、|和|与|及|\/|\+|,)\s*(?:微信支付|微信|wechat\s*pay|wechat)|(?:微信支付|微信|wechat\s*pay|wechat)\s*(?:、|和|与|及|\/|\+|,)\s*(?:支付宝|alipay)/gi;

export function cloudPricing(text) {
  if (typeof text !== 'string' || !text.trim() || text.length > 1000)
    throw Error('请输入 1000 字以内的定价指令。');
  const normalized = text.normalize('NFKC');
  const compact = normalized.replace(/\s+/g, '');
  if (/(?:sk|rk)_(?:test|live)_[a-z0-9_-]{10,}/i.test(normalized))
    throw Error('模拟支付无需渠道密钥，请移除后重试。');
  if (
    /(?:不|无|取消|关闭|禁用|停用|移除|删除|不要|不支持|不用|不开启)(?:每月|按月|包月|月付|月订阅|订阅|微信|wechat|支付宝|alipay|creem|stripe)|自动续|连续包月|自动扣/i.test(
      compact,
    )
  )
    throw Error('请只写需要启用的渠道和周期。月订阅需手动续费，不支持自动扣款。');
  const monthly = /(?:月订阅|每月|月付|按月|包月)/.test(normalized);
  if (
    monthly &&
    /每包|次数包|一次性购买|(?:每月|按月)[^,。;、]{0,12}(?:免费|赠送|试用|送)|(?:免费|试用|赠送)(?:额度|次数)?(?:每月|按月)/.test(
      compact,
    )
  )
    throw Error('请用“终身免费 1 次，每月 20 次”描述月订阅，不支持每月重置免费额度或混合次数包。');
  const combined = normalized.replace(pair, '支付宝');
  const wechat = combined !== normalized;
  if (/微信|wechat/i.test(combined))
    throw Error('微信支付与支付宝共用人民币价格，请写“支付宝和微信支付 19.90 元”。');
  const international = combined.replace(overseas, 'Creem');
  const stripe = international !== combined;
  if (/stripe/i.test(international))
    throw Error('Stripe 模拟支付与 Creem 共用美元价格，请写“Creem 和 Stripe 4.99 美元”。');
  const pricing = international
    .replace(/(?:每月订阅|按月订阅|月订阅|月付|按月|包月)/g, ',')
    .replace(/每月/g, '每包');
  return { pricing, monthly, wechat, stripe };
}
