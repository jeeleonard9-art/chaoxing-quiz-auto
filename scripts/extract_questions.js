// 抽取超星作业页的全部题目、选项与作答位置
// 用法: node scripts/extract_questions.js [--url <作业链接>] [--out questions.json] [--port 9222]
// 产出: questions.json（结构化） + questions.txt（人读版）
'use strict';

const fs = require('fs');
const path = require('path');
const { connect, disconnect, openWorkPage, extractQuestions, resolveCdpUrl } = require('./lib');
const { parseArgs, flagString, wantsHelp } = require('./answers_util');

const HELP = `用法: node scripts/extract_questions.js [--url <作业链接>] [--out questions.json] [--port 9222]

抽取作业页全部题目，写出结构化 JSON 与人读版文本。

选项:
  --url <链接>    作业页未打开时用它打开
  --out <文件>    JSON 输出路径，默认 questions.json；人读版写到同名 .txt
  --port <端口>   CDP 端口，默认 9222
  --help          显示本说明

示例:
  node scripts/extract_questions.js
  node scripts/extract_questions.js --url "https://mooc1-api.chaoxing.com/mooc-ans/mooc2/work/dowork?..." --out questions.json
`;

const args = parseArgs();
if (wantsHelp(args)) {
  console.log(HELP);
  process.exit(0);
}

(async () => {
  const outFile = flagString(args, 'out', 'questions.json');
  const pageUrl = args.url === undefined ? undefined : flagString(args, 'url');
  const cdpUrl = resolveCdpUrl(args);
  const txtFile = outFile.toLowerCase().endsWith('.json')
    ? outFile.slice(0, -5) + '.txt'
    : outFile + '.txt';

  const { browser, ctx } = await connect(cdpUrl);
  try {
    const page = await openWorkPage(ctx, pageUrl);
    await page.bringToFront();

    const data = await extractQuestions(page);
    if (!data.length) {
      throw new Error('作业页没有解析到任何题目。请确认当前是作答页且题目已加载。');
    }

    const lines = [];
    lines.push(`作业页: ${page.url()}`);
    lines.push(`共 ${data.length} 题`);
    data.forEach(q => {
      lines.push('');
      lines.push(`${q.num}. (${q.typeName}) ${q.title}`);
      if (q.options.length) {
        q.options.forEach(o => lines.push(`   ${o.letter}. ${o.text}`));
      } else if (q.blanks.length) {
        lines.push(`   [作答位置 ${q.blanks.length} 处: ${q.blanks.map(b => b.textareaName).join(', ')}]`);
      }
      if (q.note) lines.push(`   [提示] ${q.note}`);
    });
    fs.writeFileSync(txtFile, lines.join('\n'), 'utf8');

    const result = { source: page.url(), total: data.length, questions: data };
    fs.writeFileSync(outFile, JSON.stringify(result, null, 1), 'utf8');
    console.log(JSON.stringify(result, null, 1));
    console.error(`\n[extract] ${data.length} 题 → ${path.resolve(outFile)} 与 ${path.resolve(txtFile)}`);
  } finally {
    await disconnect(browser);
  }
})().catch(e => { console.error('ERR', e.message || e); process.exit(1); });
