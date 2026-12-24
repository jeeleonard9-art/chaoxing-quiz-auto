// 一键流程：抽取题目 → 逐题作答 → 提交（任务终点）
// 用法: node scripts/run_all.js --answers answers.json [--url <作业链接>] [--submit] [--gap 700] [--port 9222]
//
// 注意：answers.json 需要由使用者（或 AI 助手）根据抽取到的题目预先准备好，
//       本脚本只负责"读取答案 → 用真实鼠标作答 → 提交"。
//       提交完成即任务结束，不再做任何核分、复盘或归纳。
'use strict';

const { spawnSync } = require('child_process');
const path = require('path');
const { parseArgs, flagString, wantsHelp } = require('./answers_util');

const HELP = `用法: node scripts/run_all.js --answers answers.json [--url <作业链接>] [--submit] [--gap 700] [--port 9222]

一键：抽取 → 作答 →（可选提交）。答案表需事先准备好。

选项:
  --answers <文件>  答案表，默认 answers.json
  --url <链接>      作业页未打开时用它打开
  --submit          作答通过后继续提交
  --gap <毫秒>      每题间隔，默认 700
  --keep            传给 answer_work.js，不清空表单
  --no-save         传给 submit_work.js，跳过暂时保存
  --port <端口>     CDP 端口，默认 9222
  --help            显示本说明

示例:
  node scripts/run_all.js --answers answers.json
  node scripts/run_all.js --answers answers.json --submit --port 9222
`;

const args = parseArgs();
if (wantsHelp(args)) {
  console.log(HELP);
  process.exit(0);
}

const here = __dirname;

function run(script, extra) {
  console.log(`\n===== ${script} ${extra.join(' ')} =====`);
  const r = spawnSync(process.execPath, [path.join(here, script), ...extra], { stdio: 'inherit' });
  if (r.error) {
    console.error('ERR', r.error.message || r.error);
    return false;
  }
  return r.status === 0;
}

try {
  const common = [];
  if (args.url !== undefined) common.push('--url', flagString(args, 'url'));
  if (args.gap !== undefined) common.push('--gap', flagString(args, 'gap'));
  if (args.port !== undefined) common.push('--port', flagString(args, 'port'));

  const answers = flagString(args, 'answers', 'answers.json');
  const ansArgs = ['--answers', String(answers), ...common];
  if (args.keep) ansArgs.push('--keep');

  let ok = run('extract_questions.js', common);
  if (!ok) process.exit(1);

  ok = run('answer_work.js', ansArgs);
  if (!ok) {
    console.error('\n作答复核未通过，已中止（不提交）。请修正后重试。');
    process.exit(2);
  }

  if (args.submit) {
    const submitArgs = [...common];
    if (args['no-save']) submitArgs.push('--no-save');
    ok = run('submit_work.js', submitArgs);
    if (!ok) process.exit(3);
    console.log('\n===== 任务完成 =====');
    console.log('作业已提交。提交为不可更改的最终结果，流程到此结束。');
  } else {
    console.log('\n未指定 --submit，已停留在"已作答未提交"状态。');
    console.log('确认无误后执行: node scripts/submit_work.js');
  }
} catch (e) {
  console.error('ERR', e.message || e);
  process.exit(1);
}
