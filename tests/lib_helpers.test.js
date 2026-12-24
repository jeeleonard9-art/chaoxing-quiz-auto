// 不连浏览器的 lib 辅助函数测试
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { CDP_URL, resolveCdpUrl, cssEscape, workUrlKey } = require('../scripts/lib');

test('resolveCdpUrl: --port 优先于默认地址', () => {
  assert.strictEqual(resolveCdpUrl({}), CDP_URL);
  assert.strictEqual(resolveCdpUrl({ port: '9333' }), 'http://127.0.0.1:9333');
  assert.throws(() => resolveCdpUrl({ port: true }), /需要一个值/);
});

test('cssEscape: 转义引号与反斜杠', () => {
  assert.strictEqual(cssEscape('1001'), '1001');
  assert.strictEqual(cssEscape('a"b'), 'a\\"b');
  assert.strictEqual(cssEscape('a\\b'), 'a\\\\b');
});

test('workUrlKey: 用 workId/answerId 识别同一份作业', () => {
  const a = 'https://mooc1-api.chaoxing.com/mooc-ans/mooc2/work/dowork?courseId=1&workId=9&answerId=8&cpi=7';
  const b = 'https://mooc1-api.chaoxing.com/mooc-ans/mooc2/work/dowork?answerId=8&workId=9&courseId=1';
  const c = 'https://mooc1-api.chaoxing.com/mooc-ans/mooc2/work/dowork?workId=9&answerId=99';
  assert.strictEqual(workUrlKey(a), workUrlKey(b));
  assert.notStrictEqual(workUrlKey(a), workUrlKey(c));
});
