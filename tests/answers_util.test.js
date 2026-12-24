// 单元测试：纯函数逻辑（不依赖浏览器）
// 运行: node --test
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const {
  distribute, validateAnswers, parseArgs, normalizeChoice,
  flagString, parsePort, parseGap
} = require('../scripts/answers_util');

test('distribute: 空位足够时原样保留', () => {
  assert.deepStrictEqual(distribute(['示例第一空', '示例第二空'], 2), ['示例第一空', '示例第二空']);
  assert.deepStrictEqual(distribute(['getWriter'], 1), ['getWriter']);
});

test('distribute: 空位少于答案数时用、合并进最后一个空位', () => {
  assert.deepStrictEqual(
    distribute(['getContextPath', 'getRealPath'], 1),
    ['getContextPath、getRealPath']
  );
  assert.deepStrictEqual(
    distribute(['a', 'b', 'c'], 2),
    ['a', 'b、c']
  );
});

test('distribute: 空位为 0 时返回空数组', () => {
  assert.deepStrictEqual(distribute(['x'], 0), []);
  assert.deepStrictEqual(distribute(['x'], undefined), []);
});

test('distribute: 字符串输入被当作单元素数组', () => {
  assert.deepStrictEqual(distribute('示例答案', 1), ['示例答案']);
});

test('normalizeChoice: 判断题大小写与选项字母', () => {
  assert.strictEqual(normalizeChoice('TRUE'), 'true');
  assert.strictEqual(normalizeChoice(' False '), 'false');
  assert.strictEqual(normalizeChoice('abd'), 'ABD');
  assert.strictEqual(normalizeChoice('C'), 'C');
});

test('validateAnswers: 合法答案表无错误', () => {
  const errs = validateAnswers({
    choice: { '1': 'C', '2': 'ABD', '3': 'true', '4': 'FALSE' },
    fill: { '5': ['示例第一空', '示例第二空'] }
  });
  assert.deepStrictEqual(errs, []);
});

test('validateAnswers: 能发现非法结构', () => {
  assert.ok(validateAnswers(null).length > 0);
  assert.ok(validateAnswers([]).length > 0);
  assert.ok(validateAnswers({ choice: { 'x': 'C' } }).some(e => e.includes('不是题号')));
  assert.ok(validateAnswers({ choice: { '1': '12' } }).some(e => e.includes('非法')));
  assert.ok(validateAnswers({ fill: { '1': [] } }).some(e => e.includes('空数组')));
  assert.ok(validateAnswers({ fill: { '1': [''] } }).some(e => e.includes('空字符串')));
  assert.ok(validateAnswers({ choice: { '1': '' } }).some(e => e.includes('为空')));
  assert.ok(validateAnswers({ choice: { '1': 'AAB' } }).some(e => e.includes('重复字母')));
  assert.ok(validateAnswers({ choice: { '1': 'A' }, fill: { '1': ['x'] } }).some(e => e.includes('同时出现')));
});

test('parseArgs: 解析 --key value 与布尔开关', () => {
  const a = parseArgs(['--answers', 'a.json', '--submit', '--gap', '900']);
  assert.strictEqual(a.answers, 'a.json');
  assert.strictEqual(a.submit, true);
  assert.strictEqual(a.gap, '900');
});

test('parseArgs: 支持 --key=value', () => {
  const a = parseArgs(['--answers=a.json', '--port=9333', '--submit']);
  assert.strictEqual(a.answers, 'a.json');
  assert.strictEqual(a.port, '9333');
  assert.strictEqual(a.submit, true);
});

test('flagString / parsePort / parseGap: 缺值与非法值', () => {
  assert.strictEqual(flagString({}, 'answers', 'answers.json'), 'answers.json');
  assert.throws(() => flagString({ answers: true }, 'answers'), /需要一个值/);
  assert.strictEqual(parsePort(undefined), 9222);
  assert.strictEqual(parsePort('9333'), 9333);
  assert.throws(() => parsePort('abc'), /无效端口/);
  assert.throws(() => parsePort('70000'), /无效端口/);
  assert.strictEqual(parseGap(undefined), 700);
  assert.strictEqual(parseGap('0'), 0);
  assert.throws(() => parseGap('-1'), /无效 --gap/);
});
