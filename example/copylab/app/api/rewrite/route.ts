const edits = [
  ['在目前这个阶段', '目前'],
  ['在接下来的时间里', '接下来'],
  ['进行一个详细的说明', '详细说明'],
  ['进行一下讨论', '讨论'],
  ['与此同时', '同时'],
  ['如果说', '如果'],
  ['有关于', '关于'],
  ['我们将会', '我们会'],
  ['在这个过程中', '期间'],
  ['从而能够', '以便'],
  ['我个人认为', '我认为'],
  ['基于这个原因', '因此'],
  ['进行整理', '整理'],
  ['进行优化', '优化'],
  ['进行修改', '修改'],
  ['这个问题的解决方案', '解决办法'],
  ['非常非常', '非常'],
  ['能够帮助大家', '能帮大家'],
  ['请大家务必记得', '请记得'],
  ['这个事情', '这件事'],
];

function rewrite(text: string) {
  let edited = text.trim();
  for (const [verbose, compact] of edits) edited = edited.replaceAll(verbose, compact);
  return edited
    .split(/\r?\n/)
    .map((line) => {
      const sentence = line
        .trim()
        .replace(/([\u4e00-\u9fff])[,，]\s*/gu, '$1，')
        .replace(/\s*([。！？；])/gu, '$1')
        .replace(/([，。！？])\1+/gu, '$1')
        .replace(/([\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/gu, '$1');
      return /[\u4e00-\u9fff]$/u.test(sentence) ? sentence + '。' : sentence;
    })
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  if (typeof body?.text !== 'string' || !body.text.trim() || body.text.length > 1000) {
    return Response.json({ error: '请填写 1 到 1000 字的中文段落。' }, { status: 400 });
  }
  return Response.json({ result: rewrite(body.text) });
}
