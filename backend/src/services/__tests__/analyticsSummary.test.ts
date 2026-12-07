jest.mock('../../config/db', () => ({ __esModule: true, default: {} }));

import { cleanFacts, stubSummary, summaryText } from '../analyticsSummary.service';
import { verifyNumbers } from '../smois/aiGuard';

const onboarding = {
  role: 'VENDOR',
  window: 'Last 30d',
  funnelMode: 'snapshot',
  cohortSize: null,
  stages: [
    { label: 'Signed up', count: 120, dropOffFromPrev: 0, pctOfTop: 100, medianHoursFromSignup: null },
    { label: 'Verified email', count: 84, dropOffFromPrev: 36, pctOfTop: 70, medianHoursFromSignup: 0.4 },
  ],
  stuck: { stage: 'Never verified email', olderThanHours: 24, total: 30 },
};

describe('cleanFacts', () => {
  it('keeps the figures a page is allowed to send', () => {
    const facts = cleanFacts('onboarding', onboarding);
    expect(facts).not.toBeNull();
    expect((facts!.stages as unknown[]).length).toBe(2);
  });

  it('drops personal details even if a page sends them', () => {
    const facts = cleanFacts('onboarding', {
      ...onboarding,
      stuck: { ...onboarding.stuck, users: [{ name: 'Ada', email: 'ada@example.com', phone: '0803' }] },
      email: 'leak@example.com',
    });
    const json = JSON.stringify(facts);
    expect(json).not.toMatch(/ada@example\.com|leak@example\.com|0803|Ada/);
  });

  it('rejects a payload of the wrong shape', () => {
    expect(cleanFacts('onboarding', { stages: 'nope' })).toBeNull();
    expect(cleanFacts('app-usage', onboarding)).toBeNull();
  });
});

describe('number check', () => {
  it('flags a figure the model made up and accepts ones from the data', () => {
    const facts = cleanFacts('onboarding', onboarding)!;
    const summary = {
      headline: '84 of 120 vendors verified their email.',
      overview: '36 did not, and 30 have been stuck for over 24 hours. Conversion is 47%.',
      keyPoints: [], watchOuts: [], nextSteps: [], caveats: [],
    };
    const { unverified } = verifyNumbers(summaryText(summary), facts);
    expect(unverified).toEqual(['47%']);
  });

  it('the local stub only uses figures from the data', () => {
    const facts = cleanFacts('onboarding', onboarding)!;
    const { unverified } = verifyNumbers(summaryText(stubSummary('onboarding', facts)), facts);
    expect(unverified).toEqual([]);
  });
});
