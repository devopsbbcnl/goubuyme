const create = jest.fn();
jest.mock('@anthropic-ai/sdk', () => ({ __esModule: true, default: jest.fn(() => ({ messages: { create } })) }));
jest.mock('../../config/db', () => ({ __esModule: true, default: {} }));

import { HELP_SEED } from '../help/content';
import { HELP_AUDIENCES, MAX_HELP_BODY, MAX_HELP_SUMMARY, MAX_HELP_TITLE, SLUG_RE, audienceWhere, loggable, rank } from '../help/rules';
import { NOT_COVERED, answerQuestion, buildPrompt, parseAnswer } from '../help/ask.service';

const pool = HELP_SEED;
const reply = (text: string, stop_reason = 'end_turn') => ({ content: [{ type: 'text', text }], stop_reason, usage: { input_tokens: 1, output_tokens: 1 } });

beforeEach(() => create.mockReset());

describe('starter articles', () => {
  it('have unique, web-safe slugs and fit the limits the admin form enforces', () => {
    expect(new Set(pool.map((a) => a.slug)).size).toBe(pool.length);
    for (const a of pool) {
      expect(a.slug).toMatch(SLUG_RE);
      expect(HELP_AUDIENCES).toContain(a.audience);
      expect(a.title.length).toBeLessThanOrEqual(MAX_HELP_TITLE);
      expect(a.summary.length).toBeLessThanOrEqual(MAX_HELP_SUMMARY);
      expect(a.body.length).toBeLessThanOrEqual(MAX_HELP_BODY);
    }
  });
});

describe('search', () => {
  it('puts the article about the question first', () => {
    expect(rank(pool, 'how do I cancel my order')[0].slug).toBe('cancel-an-order');
    expect(rank(pool, 'when do riders get paid')[0].slug).toBe('rider-earnings');
  });
  it('returns nothing for unrelated words', () => {
    expect(rank(pool, 'quantum astrophysics')).toEqual([]);
  });
  it('limits one audience to its own and shared articles', () => {
    expect(audienceWhere('VENDOR')).toEqual({ audience: { in: ['ALL', 'VENDOR'] } });
    expect(audienceWhere('nonsense')).toEqual({});
  });
  it('never logs emails or phone numbers', () => {
    expect(loggable('Where is my order')).toBe('where is my order');
    expect(loggable('email me at a@b.com')).toBeNull();
    expect(loggable('call 0803 123 4567')).toBeNull();
  });
});

describe('ask', () => {
  it('removes contact details before the question leaves us', () => {
    const p = buildPrompt('refund please, a@b.com 08031234567', pool.slice(0, 1));
    expect(p).not.toContain('a@b.com');
    expect(p).not.toContain('08031234567');
  });
  it('only keeps sources that were supplied', () => {
    expect(parseAnswer('Do this.\nSOURCES: cancel-an-order, made-up', ['cancel-an-order'])).toEqual({ answered: true, answer: 'Do this.', sources: ['cancel-an-order'] });
    expect(parseAnswer('No idea.\nSOURCES: NONE', ['cancel-an-order']).answered).toBe(false);
  });
  it('makes no paid call when switched off', async () => {
    const out = await answerQuestion('cancel order', pool, false);
    expect(create).not.toHaveBeenCalled();
    expect(out).toMatchObject({ ai: false, called: false, answer: '' });
    expect(out.related).toContain('cancel-an-order');
  });
  it('makes no paid call when no article matches', async () => {
    const out = await answerQuestion('quantum astrophysics', pool, true);
    expect(create).not.toHaveBeenCalled();
    expect(out.answer).toBe(NOT_COVERED);
  });
  it('answers from the articles with its source', async () => {
    create.mockResolvedValue(reply('Open the order.\nSOURCES: cancel-an-order'));
    const out = await answerQuestion('cancel order', pool, true);
    expect(out).toMatchObject({ answered: true, ai: true, called: true, related: ['cancel-an-order'] });
    expect(create.mock.calls[0][0]).toMatchObject({ model: 'claude-haiku-5-5', thinking: { type: 'disabled' } });
  });
  it('falls back to the articles on a refusal or an error', async () => {
    create.mockResolvedValueOnce(reply('', 'refusal'));
    expect(await answerQuestion('cancel order', pool, true)).toMatchObject({ ai: false, called: true, answer: '' });
    create.mockRejectedValueOnce(new Error('down'));
    expect(await answerQuestion('cancel order', pool, true)).toMatchObject({ ai: false, called: true, answer: '' });
  });
});
