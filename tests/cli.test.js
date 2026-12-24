// CLI 烟测：--help 与失败路径，不连接浏览器
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');

function run(script, args, opts = {}) {
  return spawnSync(process.execPath, [path.join(root, 'scripts', script), ...args], {
    encoding: 'utf8',
    cwd: opts.cwd || root,
    env: { ...process.env, ...(opts.env || {}) }
  });
}

test('各脚本 --help 退出码为 0 且含示例', () => {
  for (const script of [
    'takeover_browser.js',
    'extract_questions.js',
    'answer_work.js',
    'submit_work.js',
    'run_all.js',
    'answers_util.js'
  ]) {
    const r = run(script, ['--help']);
    assert.strictEqual(r.status, 0, `${script} --help 应成功\n${r.stderr}`);
    assert.match(r.stdout, /示例:/);
    assert.match(r.stdout, /用法:/);
  }
});

test('answer_work: --answers 缺值时立刻失败', () => {
  const r = run('answer_work.js', ['--answers']);
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stderr, /--answers 需要一个值/);
});

test('takeover_browser: 非法端口立刻失败', () => {
  const r = run('takeover_browser.js', ['--dry-run', '--port', 'abc']);
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stderr, /无效端口/);
});

test('answers_util init: 从合成 questions.json 生成骨架', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cqz-init-'));
  const questions = {
    questions: [
      { num: 1, mode: 'choice' },
      { num: 2, mode: 'blank', blanks: [{}, {}], slots: 2 },
      { num: 3, mode: 'subjective', slots: 1 }
    ]
  };
  fs.writeFileSync(path.join(dir, 'questions.json'), JSON.stringify(questions), 'utf8');
  const r = run('answers_util.js', ['init', '--questions', 'questions.json', '--out', 'answers.json'], { cwd: dir });
  assert.strictEqual(r.status, 0, r.stderr);
  const answers = JSON.parse(fs.readFileSync(path.join(dir, 'answers.json'), 'utf8'));
  assert.deepStrictEqual(answers.choice, { '1': '' });
  assert.deepStrictEqual(answers.fill, { '2': ['', ''], '3': [''] });
});

test('answers_util init: 非法 JSON 给出可读错误', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cqz-bad-'));
  fs.writeFileSync(path.join(dir, 'questions.json'), '{not json', 'utf8');
  const r = run('answers_util.js', ['init'], { cwd: dir });
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stderr, /不是合法 JSON/);
});
