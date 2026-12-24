// 纯函数工具：答案分配、文本归一化、答案表校验
// 独立成模块，便于单元测试（tests/）在不连浏览器的情况下验证。
'use strict';

/**
 * 把答案数组分配到平台实际提供的空位。
 * 平台空位少于答案个数时，多余的答案用「、」合并进最后一个空位。
 * 例：['getContextPath','getRealPath'] 分配到 1 个空位 → ['getContextPath、getRealPath']
 */
function distribute(answers, slots) {
  if (!slots || slots <= 0) return [];
  const list = Array.isArray(answers) ? answers : [answers];
  if (list.length <= slots) return list.slice();
  const head = list.slice(0, slots - 1);
  head.push(list.slice(slots - 1).join('、'));
  return head;
}

/**
 * 规范化客观题答案：判断题 true/false 大小写不敏感；选项字母统一成大写。
 * 非法输入原样返回，交给 validateAnswers 报错。
 */
function normalizeChoice(value) {
  if (typeof value !== 'string') return value;
  const s = value.trim();
  if (/^(true|false)$/i.test(s)) return s.toLowerCase();
  if (/^[A-Za-z]+$/.test(s)) return s.toUpperCase();
  return s;
}

/**
 * 校验答案表结构。
 * @param {object} answers { choice:{}, fill:{} }
 * @returns {string[]} 问题列表
 */
function validateAnswers(answers) {
  const errs = [];
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) {
    errs.push('答案表必须是一个 JSON 对象，形如 { "choice": {...}, "fill": {...} }');
    return errs;
  }
  const choice = answers.choice || {};
  const fill = answers.fill || {};
  if (choice && (typeof choice !== 'object' || Array.isArray(choice))) {
    errs.push('choice 必须是对象，键为题号');
    return errs;
  }
  if (fill && (typeof fill !== 'object' || Array.isArray(fill))) {
    errs.push('fill 必须是对象，键为题号');
    return errs;
  }
  for (const [k, raw] of Object.entries(choice)) {
    if (!/^\d+$/.test(k)) errs.push(`choice 的键 "${k}" 不是题号`);
    if (typeof raw !== 'string' || !raw.trim().length) {
      errs.push(`第${k}题的选项答案为空`);
      continue;
    }
    const v = normalizeChoice(raw);
    if (v === 'true' || v === 'false') continue;
    if (!/^[A-Z]+$/.test(v)) {
      errs.push(`第${k}题的选项答案 "${raw}" 非法（应为字母；判断题用 true/false）`);
      continue;
    }
    if (new Set(v.split('')).size !== v.length) {
      errs.push(`第${k}题的选项答案 "${raw}" 含有重复字母（多选是切换式点击，重复会取消勾选）`);
    }
  }
  for (const [k, v] of Object.entries(fill)) {
    if (!/^\d+$/.test(k)) errs.push(`fill 的键 "${k}" 不是题号`);
    if (Object.prototype.hasOwnProperty.call(choice, k)) {
      errs.push(`第${k}题同时出现在 choice 与 fill 中`);
    }
    if (!Array.isArray(v) || !v.length) errs.push(`第${k}题的填空答案为空数组`);
    else if (v.some(x => typeof x !== 'string' || !x.trim())) {
      errs.push(`第${k}题的填空答案含有空字符串`);
    }
  }
  return errs;
}

/** 解析命令行参数 --key value / --key=value / --flag */
function parseArgs(argv = process.argv.slice(2)) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') {
      out._.push(...argv.slice(i + 1));
      break;
    }
    if (a.startsWith('--')) {
      const body = a.slice(2);
      const eq = body.indexOf('=');
      if (eq >= 0) {
        const key = body.slice(0, eq);
        const value = body.slice(eq + 1);
        out[key] = value.length ? value : true;
        continue;
      }
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) { out[body] = next; i++; }
      else out[body] = true;
    } else out._.push(a);
  }
  return out;
}

/** 读取字符串参数；开关形态（缺值）视为错误，避免把 true 当成路径。 */
function flagString(args, key, fallback) {
  if (!Object.prototype.hasOwnProperty.call(args, key)) return fallback;
  const v = args[key];
  if (v === true || v === '') {
    throw new Error(`--${key} 需要一个值。例如: --${key} <值>`);
  }
  return String(v);
}

function parsePort(value, fallback = 9222) {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 65535) {
    throw new Error(`无效端口: ${value}（应为 1–65535 的整数）`);
  }
  return n;
}

function parseGap(value, fallback = 700) {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) {
    throw new Error(`无效 --gap: ${value}（应为 >= 0 的整数毫秒）`);
  }
  return n;
}

function wantsHelp(args) {
  return !!(args && (args.help || args.h));
}

module.exports = {
  distribute, validateAnswers, parseArgs, normalizeChoice,
  flagString, parsePort, parseGap, wantsHelp
};

// ---------------------------------------------------------------------------
// CLI：node scripts/answers_util.js init [--questions questions.json] [--out answers.json]
// 从 questions.json 生成一份 answers.json 骨架，供 Agent 逐题填入推理结果。
// ---------------------------------------------------------------------------
if (require.main === module) {
  const fs = require('node:fs');
  const path = require('node:path');

  const HELP = `用法: node scripts/answers_util.js init [--questions questions.json] [--out answers.json]

从 questions.json 生成 answers.json 骨架（客观题与填空题槽位已列好，值为空待填）。

选项:
  --questions <文件>  题目文件，默认 questions.json
  --out <文件>        输出路径，默认 answers.json
  --help              显示本说明

示例:
  node scripts/answers_util.js init
  node scripts/answers_util.js init --questions questions.json --out answers.json
`;

  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error('ERR', e.message || e);
    process.exit(1);
  }

  if (wantsHelp(args) || args._[0] === 'help') {
    console.log(HELP);
    process.exit(0);
  }

  const cmd = args._[0];
  if (cmd !== 'init') {
    console.log(HELP);
    process.exit(1);
  }

  try {
    const qFile = path.resolve(flagString(args, 'questions', 'questions.json'));
    const outFile = path.resolve(flagString(args, 'out', 'answers.json'));
    if (!fs.existsSync(qFile)) {
      console.error(`找不到题目文件: ${qFile}\n请先运行: node scripts/extract_questions.js`);
      process.exit(1);
    }

    let data;
    try {
      data = JSON.parse(fs.readFileSync(qFile, 'utf8'));
    } catch (e) {
      console.error(`题目文件不是合法 JSON: ${qFile}\n${e.message}`);
      process.exit(1);
    }
    const questions = data.questions || data;
    if (!Array.isArray(questions) || !questions.length) {
      console.error(`题目文件里没有题目: ${qFile}`);
      process.exit(1);
    }
    const choice = {};
    const fill = {};

    for (const q of questions) {
      const num = String(q.num);
      if (q.mode === 'choice') {
        choice[num] = '';
      } else {
        const n = (q.blanks && q.blanks.length) || q.slots || 1;
        fill[num] = new Array(n).fill('');
      }
    }

    const skeleton = { choice, fill };
    fs.writeFileSync(outFile, JSON.stringify(skeleton, null, 2), 'utf8');

    console.log(`已生成答案表骨架: ${outFile}`);
    console.log(`  客观题 ${Object.keys(choice).length} 道，填空/主观题 ${Object.keys(fill).length} 道`);
    console.log('请阅读 questions.txt，逐题推理后把答案填入 answers.json 的对应位置。');
    console.log('格式要求见 references/answer_format.md，判分口径见 references/grading_rules.md。');
    process.exit(0);
  } catch (e) {
    console.error('ERR', e.message || e);
    process.exit(1);
  }
}
