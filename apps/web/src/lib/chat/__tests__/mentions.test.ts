import {
  applyMentionCompletion,
  extractMentionTokens,
  extractMentionedUserIds,
  findActiveMentionQuery,
  getMentionHandle,
  segmentMessageBody,
} from '../mentions';

const members = [
  { userId: 'u1', name: 'Ahmad Tahir', email: 'ahmadtahir1399@gmail.com' },
  { userId: 'u2', name: 'Ada Lovelace', email: 'ada@example.com' },
  { userId: 'u3', name: 'Grace Hopper', email: null },
];

describe('chat mentions', () => {
  it('matches email local parts, joined names and single name words', () => {
    expect(extractMentionedUserIds('ping @ahmadtahir1399', members)).toEqual(['u1']);
    expect(extractMentionedUserIds('hey @adalovelace and @grace', members).sort()).toEqual([
      'u2',
      'u3',
    ]);
  });

  it('still resolves a pasted full email address to its owner', () => {
    expect(extractMentionedUserIds('@ahmadtahir1399@gmail.com', members)).toEqual(['u1']);
  });

  it('ignores email addresses that are not mentions and trailing punctuation', () => {
    expect(extractMentionTokens('mail ada@example.com now')).toEqual([]);
    expect(extractMentionTokens('thanks @ada.')).toEqual(['ada']);
    expect(extractMentionedUserIds('thanks @ada.', members)).toEqual(['u2']);
  });

  it('builds ascii handles from the email or the name', () => {
    expect(getMentionHandle(members[0]!)).toBe('ahmadtahir1399');
    expect(getMentionHandle(members[2]!)).toBe('gracehopper');
  });

  it('segments bodies into text, mentions and links', () => {
    expect(segmentMessageBody('hi @ada see https://example.com/x.')).toEqual([
      { kind: 'text', value: 'hi ' },
      { kind: 'mention', value: '@ada', token: 'ada' },
      { kind: 'text', value: ' see ' },
      { kind: 'link', value: 'https://example.com/x' },
      { kind: 'text', value: '.' },
    ]);
  });

  it('finds the partial mention at the caret and completes it', () => {
    const value = 'hello @ad';
    expect(findActiveMentionQuery(value, value.length)).toEqual({ query: 'ad', start: 6 });
    expect(findActiveMentionQuery('mail ada@ex', 11)).toBeNull();
    expect(applyMentionCompletion(value, value.length, 'ada')).toEqual({
      value: 'hello @ada ',
      caret: 11,
    });
  });
});
