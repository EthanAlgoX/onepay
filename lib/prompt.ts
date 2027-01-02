export type Offer = { free: number; pack: number; cny: number; usd: number };

const numeral = /[\d零〇一二两三四五六七八九十百千万]+(?:[.点][\d零〇一二两三四五六七八九]+)?/g;
const countUnit = /^(?:次|张|份|篇|条|幅|个(?:报告|任务|结果|图片))/;
const freeBefore =
  /(?:免费|赠送|试用|初始送|先送|首送|白送)(?:试用|可用|使用|生成|体验|赠送|额度|次数|机会|提供|领取|共|为|有|前|[:=]){0,4}$/;
const freeAfter =
  /^(?:次|张|份|篇|条|幅|个)(?:报告|图片|图|机会|生成|使用|试用|体验|调用)?(?:都是|均可|可以|可|是|都|为|的)?(?:终身|永久)?免费/;

function digits(s: string): string {
  return s.replace(/[零〇一二两三四五六七八九]/g, (c) =>
    String('零一二三四五六七八九'.indexOf(c === '两' ? '二' : c === '〇' ? '零' : c)),
  );
}

// Refuse colloquial abbreviations such as “一百二”, which can mean 102 or 120.
function integer(raw: string): number {
  if (/^\d+$/.test(raw)) return Number(raw);
  const s = digits(raw);
  const units: Record<string, number> = { 十: 10, 百: 100, 千: 1000, 万: 10000 };
  if (/^\d$/.test(s)) return Number(s);
  if (/^(?:[1-9]?十[1-9]?|[1-9])万$/.test(s)) return integer(s.slice(0, -1)) * 10000;
  let total = 0,
    previous = Infinity;
  for (const part of s.replace(/^十/, '1十').matchAll(/(0?)([1-9])([十百千万]?)|./g)) {
    const [, zero, n, unit] = part;
    const scale = units[unit] ?? 1;
    const gap = previous !== Infinity && previous > scale * 10;
    if (!n || scale >= previous || gap !== Boolean(zero)) {
      throw new Error('数字含义不清，请改用阿拉伯数字，例如 120 次。');
    }
    total += Number(n) * scale;
    previous = scale;
  }
  return total;
}

function price(raw: string): number {
  const [whole, fraction = ''] = raw.split(/[.点]/);
  if (fraction.length > 2) throw new Error('价格最多保留两位小数，请明确到分或美分。');
  const cents = integer(whole) * 100 + Number(digits(fraction).padEnd(2, '0'));
  if (!Number.isSafeInteger(cents) || cents < 1 || cents > 99_999_999) {
    throw new Error('每包价格应在 0.01 到 999999.99 元或美元之间。');
  }
  return cents;
}

function currency(left: string, right: string): 'cny' | 'usd' | undefined {
  const channel = left
    .replace(/(?:¥|us\$|\$|rmb|cny|usd|美元|美金|美刀|人民币)$/, '')
    .replace(/(?:用|走|收取?|价格|定价|售价|付款|支付|为|是|[:=])+$/, '');
  const domestic = /(?:支付宝|alipay|国内|境内|中国|大陆)$/.test(channel);
  const foreign = /(?:creem|海外|国外|境外|国际)$/.test(channel);
  const dollar = /(?:\$|usd|美元|美金|美刀)$/.test(left) || /^(?:usd|美元|美金|美刀|刀)/.test(right);
  const yuan = /(?:¥|rmb|cny|人民币)$/.test(left) || /^(?:元|块|人民币|rmb|cny)/.test(right);
  const wrongChannel =
    /^(?:美元|美金|美刀|usd)(?:用|走|通过|使用|via|\()(?:支付宝|alipay)/.test(right) ||
    /^(?:元|块|人民币|rmb|cny)(?:用|走|通过|使用|via|\()creem/.test(right);
  if (wrongChannel || ((dollar || foreign) && (yuan || domestic))) {
    throw new Error('价格与支付渠道不匹配，请用人民币标注支付宝价格，用美元标注 Creem 价格。');
  }
  if (dollar || foreign) return 'usd';
  if (yuan || domestic) return 'cny';
}

// English quotes use a complete sentence grammar. Reject any unconsumed
// terms, so a period, discount, or second tier cannot disappear on import.
const englishExample =
  'Try “3 free uses, then 20 credits for CNY 19.90 via Alipay or USD 4.99 via Creem.”';
const units = '(?:uses?|credits?|requests?|rewrites?|generations?|calls?|images?)';
const trial = new RegExp(
  '^(?:(?:give|offer|grant) (?:(?:each|every) user |users )?|(?:each|every) user (?:gets|receives) |users get )?' +
    '(no|zero|one|[0-9]+) (?:lifetime )?free ' +
    units +
    '(?: per user| for each user)?(?: ?[,.;:] ?| (?=then ))(?:then )?(.+)$',
);
const packFirst = new RegExp(
  '^(?:(?:sell|offer|buy|charge for) )?(?:(?:a )?(?:one-time )?pack of |a )?' +
    '([0-9]+)(?: (?:more |additional )?' +
    units +
    '| more|-credit pack)' +
    '(?: for | at | costs? | ?[:,] ?)(.+)$',
);
const priceFirst = new RegExp('^(?:charge |pay )?(.+) for (?:a pack of )?([0-9]+) ' + units + '$');

function englishPrice(part: string): ['cny' | 'usd', number] {
  const prefix = /^(alipay|creem)(?:\s*[:=]\s*| )/.exec(part);
  const suffix = / (?:(?:via|using|on|with) (alipay|creem)|\((alipay|creem)\))$/.exec(part);
  if (prefix && suffix) throw new Error(englishExample);
  const channel = prefix?.[1] ?? suffix?.[1] ?? suffix?.[2];
  const amount = part.slice(prefix?.[0].length ?? 0, suffix?.index);
  const match = /^(?:(cny|rmb|usd|us\$|¥|\$) ?)?(\d+(?:\.\d{1,2})?)(?: (cny|rmb|usd))?$/.exec(amount);
  if (!match || !!match[1] === !!match[3])
    throw new Error(
      'Give each price one currency and use at most two decimal places. ' + englishExample,
    );
  const unit = ['cny', 'rmb', '¥'].includes(match[1] ?? match[3]) ? 'cny' : 'usd';
  if (channel && channel !== (unit === 'cny' ? 'alipay' : 'creem')) {
    throw new Error('Use CNY or ¥ for Alipay and USD or $ for Creem.');
  }
  try {
    return [unit, price(match[2])];
  } catch {
    throw new Error('Prices must be between 0.01 and 999999.99.');
  }
}

function englishOffer(text: string): Offer {
  const sentence = text.trim().replace(/\s+/g, ' ').replace(/[.!]$/, '');
  const start = trial.exec(sentence);
  if (!start) throw new Error(englishExample);
  const free = start[1] === 'one' ? 1 : /^(no|zero)$/.test(start[1]) ? 0 : Number(start[1]);
  const packThenPrices = packFirst.exec(start[2]);
  const pricesThenPack = packThenPrices ? null : priceFirst.exec(start[2]);
  const pack = Number(packThenPrices?.[1] ?? pricesThenPack?.[2]);
  const prices = packThenPrices?.[2] ?? pricesThenPack?.[1];
  if (!prices) throw new Error(englishExample);
  if (free > 100_000 || pack < 1 || pack > 100_000)
    throw new Error('Use 0–100000 free uses and 1–100000 credits per pack.');
  if (/\d,\d/.test(prices)) throw new Error('Use a decimal point and omit thousands separators.');
  const parts = prices.split(/,? (?:or|and) |\s*[,/;]\s*/);
  if (parts.length !== 2) throw new Error(englishExample);
  const a = englishPrice(parts[0]),
    b = englishPrice(parts[1]);
  if (a[0] === b[0]) throw new Error('Provide one CNY price and one USD price.');
  const [cny, usd] = a[0] === 'cny' ? [a[1], b[1]] : [b[1], a[1]];
  return { free, pack, cny, usd };
}

/** Local, bounded grammar for a lifetime trial and one dual-priced pack. */
export function parsePrompt(text: string): Offer {
  if (typeof text !== 'string' || !text.trim() || text.length > 1000) {
    throw new Error(
      '请用 1000 字以内的一句话说明免费次数、每包次数和两地价格。 Use one quote of up to 1000 characters.',
    );
  }
  const normalized = text.normalize('NFKC').toLowerCase();
  const english = !/\p{Script=Han}/u.test(normalized) && /[a-z]/.test(normalized);
  if (
    /(?:op_(?:test|live|direct|admin|ops|service|invite|recovery|hook)|creem_(?:test|live|claim)|(?:sk|rk)_(?:test|live)|whsec|oplocal|ghp|github_pat)_[a-z0-9_-]+|-----begin |(?:api[_ -]?key|password|secret|token|密钥|密码|私钥)\s*[:=]|https?:\/\//.test(
      normalized,
    )
  ) {
    throw new Error(
      english
        ? 'Remove keys, credentials and URLs before entering a quote.'
        : '请移除密钥、凭据和网址，只填写报价。',
    );
  }
  if (english) return englishOffer(normalized);
  const s = normalized
    .replace(/(\d)\s+(?=\d)/g, '$1,')
    .replace(/\s+/g, '')
    .replace(/(?:不提供|不设|没有|无|取消|不)免费(?:额度|次数|试用)?/g, '免费0次')
    .replace(/一次性|一生|一辈子|统一|一共/g, '');
  if (
    /订阅|续费|续订|包[年月周季天]|(?:每|按)(?:个)?(?:月|年|周|星期|日|天|季|小时)|[年月周日]付|[年月周日]卡|[年月日周]度|重置|清零|到期|有效期|自动续|自动扣|\/(?:年|月|周|天|日)|monthly|yearly|daily|weekly|annual|recurring|subscription/.test(
      s,
    )
  ) {
    throw new Error('目前仅支持每人一次的终身免费额度和一次性次数包，暂不支持订阅、限时或周期重置。');
  }
  if (
    /微信|wechat|stripe|paypal|欧元|英镑|日元|港币|港元|€|discount|coupon|折扣|优惠|促销|打折|首单|满减|买[^,。;、]*送|每(?:次|份|张)收费?|\/(?:次|份|张)/.test(
      s,
    )
  ) {
    throw new Error(
      '目前仅支持支付宝人民币和 Creem 美元购买同一个次数包，请去掉其他渠道、促销或按次计价。',
    );
  }
  if (/(?:国内|境内)(?:用|走|使用)?creem|(?:国外|境外|海外)(?:用|走|使用)?(?:支付宝|alipay)/.test(s)) {
    throw new Error('目前国内使用支付宝，海外使用 Creem，请检查地区和收款方式。');
  }
  if (
    /(?:元|块|美金)[\d零一二两三四五六七八九十]+(?:角|毛|分|美分)|[\d一二两三四五六七八九十][角毛]|\d[.点]\d+[.点]\d/.test(
      s,
    )
  ) {
    throw new Error('价格请用一个完整的小数表示，例如 19.90 元或 4.99 美元。');
  }
  if (
    /\d,\d{3}(?!\d)|[负+−~至到-](?:¥|us\$|\$|cny|rmb|usd|人民币|美元)?[\d零一二三四五六七八九十]|(?:^|[^\d])\.\d|\d\.\.|\d[%折]|\d(?:元|美元)?[~-]/.test(
      s,
    )
  ) {
    throw new Error('请写明确的非负数字和两地单一价格，不要用范围、正负号或千位分隔符。');
  }
  const values: Partial<Offer> = {};
  const labels = { free: '免费次数', pack: '每包次数', cny: '支付宝人民币价格', usd: 'Creem 美元价格' };
  function record(key: keyof Offer, value: number) {
    if (values[key] !== undefined && values[key] !== value) {
      if (key === 'pack') throw new Error('每包次数有冲突，国内和海外必须使用相同的每包次数。');
      throw new Error(`${labels[key]}有冲突，请保留一个值。`);
    }
    values[key] = value;
  }
  for (const match of s.matchAll(numeral)) {
    const raw = match[0],
      left = s.slice(0, match.index),
      right = s.slice(match.index + raw.length);
    const isFree =
      (freeBefore.test(left) && !/(?:次|张|份|篇|幅)免费$/.test(left)) || freeAfter.test(right);
    // Ignore words such as “一包” and “同一份报告”, not an extra quantity rule.
    if (
      raw === '一' &&
      !isFree &&
      (/^(?:包|样|下|种|个|键|套|档|句话|起|律)/.test(right) || left.endsWith('同'))
    )
      continue;
    if (countUnit.test(right) || isFree) {
      if (/^(?:元|美元|块|美金|rmb|usd|cny)/.test(right) || /[¥$]$/.test(left)) {
        throw new Error('次数和金额混在一起了，请分开写明免费次数、每包次数和价格。');
      }
      if (/[点.]/.test(raw)) throw new Error('免费次数和每包次数必须是整数。');
      const count = integer(raw);
      if (count < (isFree ? 0 : 1) || count > 100_000) {
        throw new Error('免费次数应为 0 至 100000 的整数，每包次数应为 1 至 100000 的整数。');
      }
      record(isFree ? 'free' : 'pack', count);
      continue;
    }
    const unit = currency(left, right);
    if (unit) record(unit, price(raw));
    else throw new Error('有数字含义不清，请在次数后写“次”，在金额后写“元”或“美元”。');
  }
  const { free, pack, cny, usd } = values;
  if (free === undefined) throw new Error('请写明每人终身免费几次，没有免费额度可写“免费 0 次”。');
  if (pack === undefined) throw new Error('请写明一次购买包含几次，例如“每包 20 次”。');
  if (cny === undefined || usd === undefined)
    throw new Error('请同时写明支付宝价格和 Creem 价格，例如“国内 19.9 元，海外 4.99 美元”。');
  return { free, pack, cny, usd };
}
