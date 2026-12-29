import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

// Bundle pure shared modules for fast Node test execution
await build({
  entryPoints: [
    path.join(root, 'shared/tokenOptimizer.ts'),
    path.join(root, 'shared/markdownBuilder.ts'),
    path.join(root, 'shared/languageUtils.ts'),
  ],
  outdir: path.join(root, 'tests/.compiled'),
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  format: 'esm',
});

const optimizer = await import(
  pathToFileURL(path.join(root, 'tests/.compiled/tokenOptimizer.mjs')).href
);
const mdBuilder = await import(
  pathToFileURL(path.join(root, 'tests/.compiled/markdownBuilder.mjs')).href
);
const langUtils = await import(
  pathToFileURL(path.join(root, 'tests/.compiled/languageUtils.mjs')).href
);

test('compressTranscriptDelta strips fillers and stutters while preserving key data', () => {
  const raw =
    'Um, so, basically we we we need to cut API latency from 420ms to 115ms by July 14, you know, um, yeah.';
  const res = optimizer.compressTranscriptDelta(raw, true);

  assert.ok(res.compressed.includes('420ms'));
  assert.ok(res.compressed.includes('115ms'));
  assert.ok(res.compressed.includes('July 14'));
  assert.ok(!/\bum\b/i.test(res.compressed));
  assert.ok(!/we we we/i.test(res.compressed));
  assert.ok(res.savedTokensEst > 0);
});

test('evaluateMeaningfulness rejects small talk and passes substantive updates', () => {
  const smallTalk = optimizer.evaluateMeaningfulness('yeah okay sounds good thanks bye', 10);
  assert.equal(smallTalk.pass, false);

  const highSignal = optimizer.evaluateMeaningfulness(
    'API v2 latency hit 115ms deadline July 14',
    10
  );
  assert.equal(highSignal.pass, true);
});

test('capRollingDigest keeps O(1) bounded rolling context', () => {
  const longText = Array.from({ length: 220 }, (_, i) => `word${i}`).join(' ');
  const capped = optimizer.capRollingDigest(longText, 80);
  const words = capped.split(/\s+/);
  // 80 words + '...' separator
  assert.ok(words.length <= 82);
  assert.ok(capped.includes('word0'));
  assert.ok(capped.includes('word219'));
});

test('appendDeltaToMarkdown inserts points, checkboxes, decisions, and questions cleanly', () => {
  const initial = mdBuilder.createInitialMarkdown(
    'Weekly Sync',
    'engineering',
    '2026-12-29T10:00:00.000Z'
  );
  const updated = mdBuilder.appendDeltaToMarkdown(
    initial,
    {
      skip: false,
      points: ['Latency dropped to 115ms'],
      actions: [{ text: 'Finish PKCE migration', owner: 'Alex' }],
      decisions: ['Ship beta July 14'],
      questions: ['Need Legal SOC2 sign-off?'],
      digest: 'Sync digest',
      inputTokens: 120,
      outputTokens: 50,
      savedTokensEstimate: 200,
      estimatedCostUsd: 0.00004,
    },
    '01:20'
  );

  assert.ok(updated.includes('- `[01:20]` Latency dropped to 115ms'));
  assert.ok(updated.includes('- [ ] Finish PKCE migration **(Alex)** `[01:20]`'));
  assert.ok(updated.includes('- **[Decision 01:20]** Ship beta July 14'));
  assert.ok(updated.includes('- `[01:20]` Need Legal SOC2 sign-off?'));
});

test('buildPrintablePdfHtml creates styled light-theme PDF HTML with embedded screenshots', () => {
  const html = mdBuilder.buildPrintablePdfHtml('<h2>Key Points</h2><ul><li>Ship v2</li></ul>', {
    title: 'Launch Review',
    markdown: '',
    createdAt: '2026-12-29T10:00:00.000Z',
    durationSec: 125,
    mode: 'engineering',
    includeScreenshots: true,
    screenshots: [
      {
        id: 's1',
        timestamp: '2026-12-29T10:01:00.000Z',
        elapsedSec: 60,
        sourceName: 'Screen 1',
        filePath: '',
        dataUrl: 'data:image/jpeg;base64,AAAA',
        width: 960,
        height: 540,
        byteSize: 20480,
        hash: 'abc',
        title: 'Latency Chart',
        summary: 'Shows 72% drop in p95 latency.',
        bullets: ['p95 down to 115ms'],
        tokensUsed: 260,
      },
    ],
    tokenStats: optimizer.EMPTY_TOKEN_STATS,
  });

  assert.ok(html.includes('Launch Review'));
  assert.ok(html.includes('Latency Chart'));
  assert.ok(html.includes('data:image/jpeg;base64,AAAA'));
  assert.ok(html.includes('@page'));
});

test('extractActionTasks and appendActionTaskToMarkdown parse and append tasks cleanly', () => {
  const initial = mdBuilder.createInitialMarkdown(
    'Design Review',
    'general',
    '2026-12-29T10:00:00.000Z'
  );
  const withTask = mdBuilder.appendActionTaskToMarkdown(
    initial,
    'Send final mockups',
    'Maya',
    '05:10'
  );
  const tasks = mdBuilder.extractActionTasks(withTask);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].checked, false);
  assert.equal(tasks[0].text, 'Send final mockups');
  assert.equal(tasks[0].owner, 'Maya');
  assert.equal(tasks[0].timestamp, '05:10');

  const recent = mdBuilder.extractRecentBullets(withTask, 5);
  assert.ok(recent.some((b) => b.includes('Send final mockups')));
});

test('EFFICIENCY_PRESETS default to unlimited tokenBudgetCap and include high-realtime', () => {
  assert.equal(optimizer.EFFICIENCY_PRESETS['ultra-lite'].tokenBudgetCap, 0);
  assert.equal(optimizer.EFFICIENCY_PRESETS['balanced'].tokenBudgetCap, 0);
  assert.equal(optimizer.EFFICIENCY_PRESETS['detailed'].tokenBudgetCap, 0);
  assert.equal(optimizer.EFFICIENCY_PRESETS['high-realtime'].tokenBudgetCap, 0);
  assert.equal(optimizer.EFFICIENCY_PRESETS['high-realtime'].liveScreenWatch, true);
  assert.ok(optimizer.EFFICIENCY_PRESETS['high-realtime'].chunkDurationSec <= 8);
});

test('multilingual detection and Unicode meaningfulness work for Taglish, Japanese, Spanish, and Korean', () => {
  const taglish = 'Kailangan natin i-deploy yung API update bukas nang 5 PM kasi may client demo.';
  assert.equal(langUtils.detectTextLanguage(taglish).name, 'Taglish');
  assert.equal(optimizer.evaluateMeaningfulness(taglish, 6).pass, true);

  const japanese = '明日のリリース前にAPIのレイテンシを100ms以下にする必要があります。';
  assert.equal(langUtils.detectTextLanguage(japanese).code, 'ja');
  assert.equal(optimizer.evaluateMeaningfulness(japanese, 6).pass, true);

  const spanish = 'Necesitamos aprobar el presupuesto del tercer trimestre antes del viernes.';
  assert.equal(langUtils.detectTextLanguage(spanish).code, 'es');
  assert.equal(optimizer.evaluateMeaningfulness(spanish, 6).pass, true);

  const korean = '이번 금요일까지 로그인 보안 패치를 완료해야 합니다.';
  assert.equal(langUtils.detectTextLanguage(korean).code, 'ko');
  assert.equal(optimizer.evaluateMeaningfulness(korean, 6).pass, true);
});

test('isLikelySttHallucination blocks classic silence hallucinations and repetition loops', () => {
  assert.equal(langUtils.isLikelySttHallucination('Thank you for watching.'), true);
  assert.equal(langUtils.isLikelySttHallucination('Please subscribe!'), true);
  assert.equal(langUtils.isLikelySttHallucination('ご視聴ありがとうございました'), true);
  assert.equal(langUtils.isLikelySttHallucination('you you you you you you you'), true);
  assert.equal(langUtils.isLikelySttHallucination('[music]'), true);
  assert.equal(
    langUtils.isLikelySttHallucination('Can you explain time complexity of binary search?'),
    false
  );
  assert.equal(optimizer.evaluateMeaningfulness('Thank you for watching.', 3).pass, false);
});

test('interview-qa note template routes questions and answers to proper sections', () => {
  const md = mdBuilder.createInitialMarkdown(
    'Backend Interview',
    'interview',
    '2026-12-29T10:00:00.000Z',
    'interview-qa'
  );
  const updated = mdBuilder.appendDeltaToMarkdown(
    md,
    {
      skip: false,
      topic: 'System Design',
      points: ['Use Redis sorted sets for sliding-window rate limiting'],
      actions: [],
      decisions: [],
      questions: ['How would you design a distributed rate limiter?'],
      digest: 'Rate limiter design',
      inputTokens: 100,
      outputTokens: 50,
      savedTokensEstimate: 80,
      estimatedCostUsd: 0.00003,
    },
    '02:15',
    'Meeting'
  );
  assert.ok(updated.includes('## Questions Asked'));
  assert.ok(updated.includes('How would you design a distributed rate limiter?'));
  assert.ok(updated.includes('**System Design:** Use Redis sorted sets'));
});
