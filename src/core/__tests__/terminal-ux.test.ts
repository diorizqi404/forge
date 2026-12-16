import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeCommandSuggestions,
  parseAssistantResponse,
} from '../terminal/suggestions.ts';
import {
  BRAILLE_SPINNER_FRAMES,
  formatElapsedSeconds,
  getSpinnerFrame,
  summarizeThinkingTail,
} from '../terminal/status.ts';

test('computes zsh-style command, skill, and history suggestions with inline ghost suffix', () => {
  const slash = computeCommandSuggestions({
    query: '/sk',
    skills: [
      {
        packageName: 'engineering',
        name: 'research-intelligence',
        description: 'Literature review and scholarly verification',
      },
    ],
  });
  assert.ok(slash.items.some((i) => i.command === '/skills'));
  assert.equal(slash.inlineGhostSuffix, 'ills');

  const atSkill = computeCommandSuggestions({
    query: '@res',
    skills: [
      {
        packageName: 'engineering',
        name: 'research-intelligence',
        description: 'Literature review and scholarly verification',
      },
    ],
  });
  assert.equal(atSkill.topCommand, '@research-intelligence ');
  assert.equal(atSkill.inlineGhostSuffix, 'earch-intelligence ');

  const hist = computeCommandSuggestions({
    query: 'forge pro',
    history: ['forge proposal run --project hackvidia-2027'],
  });
  assert.equal(hist.topCommand, 'forge proposal run --project hackvidia-2027');
  assert.equal(hist.inlineGhostSuffix, 'posal run --project hackvidia-2027');
});

test('parses complete and streaming ElicitationsGroup blocks without leaving raw XML', () => {
  const sample = [
    '### Ringkasan Rulebook',
    '- **Functionality:** 30%',
    '',
    '<ElicitationsGroup message="How would you like to proceed?">',
    '  <Elicitation label="Brainstorm web app ideas" query="Brainstorm 3 high-scoring ideas."/>',
    '  <Elicitation label="Design architecture" query="Design technical architecture."/>',
    '</ElicitationsGroup>',
  ].join('\n');

  const parsed = parseAssistantResponse(sample);
  assert.equal(parsed.cleanMarkdown.includes('<ElicitationsGroup'), false);
  assert.equal(parsed.cleanMarkdown.includes('Functionality'), true);
  assert.equal(parsed.elicitations?.message, 'How would you like to proceed?');
  assert.equal(parsed.elicitations?.items.length, 2);
  assert.equal(parsed.elicitations?.items[0].query, 'Brainstorm 3 high-scoring ideas.');

  // Partial streaming block should strip raw XML tail cleanly
  const streamingPartial = [
    'Berikut hasil analisis:',
    '<ElicitationsGroup message="Next steps">',
    '  <Elicitation label="Continue"',
  ].join('\n');
  const partialParsed = parseAssistantResponse(streamingPartial);
  assert.equal(partialParsed.cleanMarkdown, 'Berikut hasil analisis:');
});

test('cycles spinner frames, formats elapsed seconds, and summarizes reasoning tail', () => {
  assert.equal(getSpinnerFrame(0), BRAILLE_SPINNER_FRAMES[0]);
  assert.equal(getSpinnerFrame(BRAILLE_SPINNER_FRAMES.length + 2), BRAILLE_SPINNER_FRAMES[2]);
  assert.equal(formatElapsedSeconds(1500), '1.5s');
  assert.equal(formatElapsedSeconds(240), '0.2s');
  assert.equal(formatElapsedSeconds(-10), '0.0s');

  const tail = summarizeThinkingTail('Step 1\n\nEvaluating   architecture   tradeoffs for offline clinic sync', 40);
  assert.equal(tail.startsWith('...'), true);
  assert.equal(tail.endsWith('offline clinic sync'), true);
  assert.equal(tail.length <= 40, true);
});
