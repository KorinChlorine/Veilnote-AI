import type { DeltaExtractionResult } from '../../shared/types';
import { compressTranscriptDelta } from '../../shared/tokenOptimizer';

export interface DemoStep {
  delayMs: number;
  elapsedSec: number;
  speaker: 'Meeting' | 'You';
  rawSpeech: string;
  delta?: Omit<DeltaExtractionResult, 'inputTokens' | 'outputTokens' | 'savedTokensEstimate' | 'estimatedCostUsd'>;
  silenceSkipSec?: number;
}

export const DEMO_MEETING_SCRIPT: DemoStep[] = [
  {
    delayMs: 900,
    elapsedSec: 18,
    speaker: 'Meeting',
    rawSpeech:
      'Um, hey everyone, thanks for joining. So, basically, we need to lock down the Q3 mobile launch date. Right now API v2 latency dropped from 420ms to 115ms after caching.',
    delta: {
      skip: false,
      points: ['API v2 latency improved from 420ms to 115ms after adding response caching.'],
      actions: [],
      decisions: [],
      questions: [],
      digest: 'Q3 mobile launch planning; API v2 latency cut from 420ms to 115ms.',
    },
  },
  {
    delayMs: 2600,
    elapsedSec: 44,
    speaker: 'Meeting',
    rawSpeech: 'Yeah, okay, sounds good, uh-huh, let me share my screen for a second.',
    silenceSkipSec: 22,
  },
  {
    delayMs: 2400,
    elapsedSec: 78,
    speaker: 'You',
    rawSpeech:
      'I can finish the OAuth PKCE migration by Thursday at 5 PM, and Maya will run the staging load test with 5,000 concurrent users on Friday morning.',
    delta: {
      skip: false,
      points: ['Staging load test targets 5,000 concurrent users before release freeze.'],
      actions: [
        { text: 'Complete OAuth PKCE migration by Thursday 5 PM', owner: 'You' },
        { text: 'Run 5,000-user staging load test Friday morning', owner: 'Maya' },
      ],
      decisions: [],
      questions: [],
      digest:
        'Q3 mobile launch; API v2 at 115ms. OAuth PKCE due Thu 5 PM; Maya runs 5k-user load test Fri.',
    },
  },
  {
    delayMs: 2800,
    elapsedSec: 112,
    speaker: 'Meeting',
    rawSpeech:
      'Awesome. Let us officially decide to launch the beta to 15% of enterprise accounts on July 14, and check with Legal whether SOC2 addendum sign-off is needed beforehand.',
    delta: {
      skip: false,
      points: ['Enterprise beta rollout starts at 15% cohort to monitor telemetry safely.'],
      actions: [{ text: 'Confirm SOC2 addendum requirement with Legal', owner: 'Elena' }],
      decisions: ['Approved 15% enterprise beta launch on July 14.'],
      questions: ['Does the July 14 beta require prior SOC2 addendum sign-off from Legal?'],
      digest:
        'Q3 mobile beta approved for July 14 (15% enterprise). API v2 115ms. OAuth due Thu, 5k load test Fri, Legal SOC2 check pending.',
    },
  },
];

export function buildDemoDeltaResult(step: DemoStep): DeltaExtractionResult {
  const { compressed, savedTokensEst } = compressTranscriptDelta(step.rawSpeech, true);
  if (!step.delta) {
    return {
      skip: true,
      transcript: compressed,
      points: [],
      actions: [],
      decisions: [],
      questions: [],
      digest: '',
      inputTokens: 0,
      outputTokens: 0,
      savedTokensEstimate: 265 + savedTokensEst,
      estimatedCostUsd: 0,
      skippedReason: 'Low-signal small talk — skipped LLM call (0 tokens)',
    };
  }
  return {
    ...step.delta,
    transcript: compressed,
    inputTokens: 148,
    outputTokens: 64,
    savedTokensEstimate: 190 + savedTokensEst,
    estimatedCostUsd: 0.00004,
  };
}
