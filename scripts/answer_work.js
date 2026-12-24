// 逐题用真实鼠标/键盘作答超星作业，并逐题回读校验
// 用法: node scripts/answer_work.js --answers answers.json [--url <作业链接>] [--keep] [--gap 700] [--port 9222]
//   --answers  答案表（见 references/answer_format.md）
//   --url      作业未在浏览器中打开时，用它打开
//   --keep     跳过清空，直接在现有状态上作答
//   --gap      每题之间的间隔毫秒（默认 700）
//   --port     CDP 端口（默认 9222，或环境变量 CDP_URL）
'use strict';

const fs = require('fs');
const {
  connect, disconnect, openWorkPage, qidMap, questionMode, slotCount, editorSpec,
  readChoice, readEditor, resetForm, syncAll, mouseClick, typeIntoEditor,
  resolveCdpUrl, cssEscape
} = require('./lib');
const {
  distribute, validateAnswers, parseArgs, normalizeChoice,
  flagString, parseGap, wantsHelp
} = require('./answers_util');

const HELP = `用法: node scripts/answer_work.js --answers answers.json [--url <作业链接>] [--keep] [--gap 700] [--port 9222]

逐题鼠标/键盘作答，并回读平台写入值。不提交。

选项:
  --answers <文件>  答案表，默认 answers.json
  --url <链接>      作业页未打开时用它打开
  --keep            不清空表单，在现有状态上作答
  --gap <毫秒>      每题间隔，默认 700
  --port <端口>     CDP 端口，默认 9222
  --help            显示本说明

示例:
  node scripts/answer_work.js --answers answers.json
  node scripts/answer_work.js --answers answers.json --url "https://mooc1-api.chaoxing.com/mooc-ans/mooc2/work/dowork?..." --port 9222
`;

const args = parseArgs();
if (wantsHelp(args)) {
  console.log(HELP);
  process.exit(0);
}

(async () => {
  const gap = parseGap(flagString(args, 'gap', '700'));
  const answersFile = flagString(args, 'answers', 'answers.json');
  const pageUrl = args.url === undefined ? undefined : flagString(args, 'url');
  const cdpUrl = resolveCdpUrl(args);

  if (!fs.existsSync(answersFile)) throw new Error(`答案表不存在: ${answersFile}`);
  let answers;
  try {
    answers = JSON.parse(fs.readFileSync(answersFile, 'utf8'));
  } catch (e) {
    throw new Error(`答案表不是合法 JSON: ${answersFile}\n${e.message}`);
  }
  const errs = validateAnswers(answers);
  if (errs.length) {
    console.error('答案表校验未通过:');
    errs.forEach(e => console.error('  - ' + e));
    process.exit(2);
  }
  const choice = {};
  for (const [k, v] of Object.entries(answers.choice || {})) choice[k] = normalizeChoice(v);
  const fill = answers.fill || {};

  const { browser, ctx } = await connect(cdpUrl);
  try {
    const page = await openWorkPage(ctx, pageUrl);
    await page.bringToFront();

    const map = await qidMap(page);
    const qids = Object.values(map);
    const failures = [];
    if (!Object.keys(map).length) throw new Error('作业页没有解析到任何题目');

    const missing = Object.keys(map).filter(n => !(n in choice) && !(n in fill));
    if (missing.length) {
      throw new Error('答案表缺少题号: ' + missing.join(', ') + '。请按 questions.json 补全后再作答。');
    }

    if (!args.keep) {
      const ok = await resetForm(page, qids);
      console.log('[阶段0] 表单清空：' + (ok ? '成功' : '异常'));
      if (!ok) throw new Error('清空表单失败，中止');
    }

    // ---------------- 客观题 ----------------
    const choiceNums = Object.keys(choice).map(Number).sort((a, b) => a - b);
    for (const num of choiceNums) {
      const qid = map[String(num)];
      const want = String(choice[String(num)]);
      if (!qid) { failures.push(`第${num}题 找不到 qid`); continue; }

      const isBool = want === 'true' || want === 'false';
      const letters = isBool ? [want] : want.split('');
      let ok = false;

      for (let attempt = 1; attempt <= 2 && !ok; attempt++) {
        for (const L of letters) {
          const loc = page.locator(`div.answerBg[qid="${cssEscape(qid)}"] span[data="${cssEscape(L)}"]`).first();
          if (await loc.count() === 0) { failures.push(`第${num}题 找不到选项 ${L}`); break; }
          const clicked = await mouseClick(page, loc);
          if (!clicked) { failures.push(`第${num}题 选项 ${L} 无法点击（元素不可见）`); break; }
          await page.waitForTimeout(gap);
        }
        const st = await readChoice(page, qid);
        const gotSet = (st.val || '').split('').sort().join('');
        const wantSet = letters.join('').split('').sort().join('');
        ok = isBool ? st.val === want : (gotSet === wantSet && letters.every(l => st.marked.includes(l)));
        if (!ok) {
          console.log(`  第${num}题 第${attempt}次点击未生效（值=${st.val} 标记=[${st.marked}]），重试`);
          await page.waitForTimeout(900);
        }
      }
      const label = want === 'true' ? '对' : want === 'false' ? '错' : want;
      console.log(`[客观题] 第 ${num} 题 → ${label}  ${ok ? '成功' : '失败'}`);
      if (!ok) failures.push(`第${num}题 客观题未选中`);
      await page.waitForTimeout(gap);
    }

    // ---------------- 填空题 / 主观题 ----------------
    const fillNums = Object.keys(fill).map(Number).sort((a, b) => a - b);
    for (const num of fillNums) {
      const qid = map[String(num)];
      const list = fill[String(num)];
      if (!qid) { failures.push(`第${num}题 找不到 qid`); continue; }
      const mode = await questionMode(page, qid);
      const slots = await slotCount(page, qid);
      if (!slots) {
        failures.push(`第${num}题 页面上没有可填空位`);
        console.log(`[填空题] 第 ${num} 题 → 失败`);
        continue;
      }
      const blanks = distribute(list, slots);
      const cont = page.locator(`#question${cssEscape(qid)}`);

      for (let j = 1; j <= blanks.length; j++) {
        const txt = blanks[j - 1];
        const spec = await editorSpec(page, qid, j);
        let ok = false;

        for (let attempt = 1; attempt <= 2 && !ok; attempt++) {
          if (spec.textareaName) {
            await page.evaluate((n) => {
              try { const ed = UE.getEditor(n); ed.setContent(''); ed.sync(); } catch (e) {}
            }, spec.textareaName);
          }
          if (spec.iframeIndex >= 0) {
            const fr = cont.locator('div[id$="_iframeholder"] > iframe').nth(spec.iframeIndex);
            if (await fr.count() > 0) {
              const typed = await typeIntoEditor(page, fr, txt);
              if (!typed) {
                console.log(`  第${num}题 第${j}处 编辑器不可见，重试`);
              }
            }
          }
          const got = spec.textareaName ? await readEditor(page, spec.textareaName) : { content: '' };
          ok = got.content === txt || got.textarea === txt;
          if (!ok) {
            console.log(`  第${num}题 第${j}处 第${attempt}次输入未生效（得到="${got.content}"），重试`);
            await page.waitForTimeout(900);
          }
        }
        if (!ok) failures.push(`第${num}题 第${j}处 未填入（期望 ${txt}）`);
      }
      console.log(`[${mode === 'subjective' ? '主观题' : '填空题'}] 第 ${num} 题 → ${blanks.join(' | ')}  ${failures.filter(f => f.startsWith(`第${num}题 第`) || f.startsWith(`第${num}题 页面`)).length ? '失败' : '成功'}`);
      await page.waitForTimeout(gap);
    }

    // ---------------- 复核 ----------------
    await syncAll(page, qids);
    let bad = 0;
    console.log('\n================ 复核 ================');
    for (const num of choiceNums) {
      const st = await readChoice(page, map[String(num)]);
      const want = String(choice[String(num)]);
      const letters = (want === 'true' || want === 'false') ? [want] : want.split('');
      const gotSet = (st.val || '').split('').sort().join('');
      const wantSet = letters.join('').split('').sort().join('');
      const ok = want === 'true' || want === 'false' ? st.val === want : gotSet === wantSet;
      if (!ok) bad++;
      console.log(`${ok ? '✓' : '✗'} 第${num}题 [${st.val}] 期望 [${want}]`);
    }
    for (const num of fillNums) {
      const qid = map[String(num)];
      const slots = await slotCount(page, qid);
      const blanks = distribute(fill[String(num)], slots);
      if (!slots || !blanks.length) {
        bad++;
        console.log(`✗ 第${num}题 页面上没有可填空位`);
        continue;
      }
      for (let j = 1; j <= blanks.length; j++) {
        const spec = await editorSpec(page, qid, j);
        const got = spec.textareaName ? await readEditor(page, spec.textareaName) : { content: '' };
        const ok = got.content === blanks[j - 1] || got.textarea === blanks[j - 1];
        if (!ok) bad++;
        console.log(`${ok ? '✓' : '✗'} 第${num}题 第${j}处 [${got.content}] 期望 [${blanks[j - 1]}]`);
      }
    }
    console.log(`\n复核：不一致 ${bad} 处`);
    if (failures.length) { console.log('\n--- 失败明细 ---'); failures.forEach(f => console.log(f)); }
    console.log('\n确认全绿后再执行: node scripts/submit_work.js');
    if (bad > 0 || failures.length) process.exitCode = 2;
  } finally {
    await disconnect(browser);
  }
})().catch(e => { console.error('ERR', e.message || e); process.exit(1); });
