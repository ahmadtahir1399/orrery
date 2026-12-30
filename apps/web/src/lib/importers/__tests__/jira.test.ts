/**
 * @jest-environment node
 */

const fetchWithBackoffMock = jest.fn();

jest.mock('../fetch-with-backoff', () => ({
  fetchWithBackoff: (...args: unknown[]) => fetchWithBackoffMock(...args),
}));

import { adfToText, jiraImporter } from '../jira';
import { ImportSourceError } from '../errors';

type Route = { match: RegExp; status?: number; body: unknown; headers?: Record<string, string> };

function respond(route: Route) {
  const status = route.status ?? 200;
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => route.headers?.[name.toLowerCase()] ?? null },
    json: async () => route.body,
    text: async () => JSON.stringify(route.body),
    arrayBuffer: async () => new TextEncoder().encode(String(route.body)).buffer,
  };
}

function routeFetch(routes: Route[]) {
  fetchWithBackoffMock.mockImplementation(async (url: URL) => {
    const route = routes.find((candidate) => candidate.match.test(String(url)));
    if (!route) throw new Error(`unexpected request ${String(url)}`);
    return respond(route);
  });
}

function calls(pattern: RegExp) {
  return fetchWithBackoffMock.mock.calls.filter(([url]) => pattern.test(String(url))) as Array<
    [URL, RequestInit]
  >;
}

const connection = {
  apiBaseUrl: 'https://api.atlassian.com/ex/jira/cloud-1',
  authorization: 'Bearer oauth-token',
};

const adf = (text: string) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

describe('jiraImporter.parseSource', () => {
  beforeEach(() => {
    fetchWithBackoffMock.mockReset();
    routeFetch([
      { match: /\/rest\/api\/3\/field$/, body: [] },
      {
        match: /\/search\/jql$/,
        body: {
          issues: [{ id: '1', key: 'ACME-1', fields: { summary: 'First issue' } }],
          isLast: true,
        },
      },
    ]);
  });

  it('uses the OAuth connection base URL and bearer header when provided', async () => {
    const records = await jiraImporter.parseSource({ connection });

    const [[url, init]] = calls(/search\/jql/);
    expect(String(url)).toBe('https://api.atlassian.com/ex/jira/cloud-1/rest/api/3/search/jql');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer oauth-token');
    expect(records).toEqual([expect.objectContaining({ key: 'ACME-1', title: 'First issue' })]);
  });

  it('keeps the email + API token path working', async () => {
    await jiraImporter.parseSource({
      site: 'https://acme.atlassian.net/',
      email: 'a@example.com',
      apiToken: 'token',
    });

    const [[url, init]] = calls(/search\/jql/);
    expect(String(url)).toBe('https://acme.atlassian.net/rest/api/3/search/jql');
    expect((init.headers as Record<string, string>).Authorization).toBe(
      `Basic ${Buffer.from('a@example.com:token').toString('base64')}`
    );
  });

  it('explains how to fix a request with neither a connection nor credentials', async () => {
    await expect(jiraImporter.parseSource({})).rejects.toMatchObject({
      code: 'jira_credentials_missing',
      message: expect.stringMatching(/Connect Jira/),
    });
    expect(fetchWithBackoffMock).not.toHaveBeenCalled();
  });

  it('maps Jira HTTP failures to typed codes without echoing the response body', async () => {
    routeFetch([
      { match: /\/rest\/api\/3\/field$/, body: [] },
      { match: /\/search\/jql$/, status: 400, body: { errorMessages: ['secret detail'] } },
    ]);

    const error = await jiraImporter.parseSource({ connection }).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(ImportSourceError);
    expect(error).toMatchObject({ code: 'jira_query_invalid', status: 400 });
    expect((error as Error).message).not.toContain('secret detail');
  });

  it('imports issue type, every comment, the current sprint, attachments and account ids', async () => {
    routeFetch([
      {
        match: /\/rest\/api\/3\/field$/,
        body: [
          { id: 'summary', schema: null },
          { id: 'customfield_10020', schema: { custom: 'com.pyxis.greenhopper.jira:gh-sprint' } },
        ],
      },
      {
        match: /\/search\/jql$/,
        body: {
          isLast: true,
          issues: [
            {
              id: '1',
              key: 'ACME-1',
              fields: {
                summary: 'Login bug',
                issuetype: { name: 'Bug', subtask: false },
                assignee: { accountId: 'acc-1', displayName: 'Ada Lovelace' },
                comment: {
                  total: 2,
                  comments: [
                    {
                      author: { accountId: 'acc-2', displayName: 'Grace' },
                      body: adf('First'),
                      created: '2026-01-01T00:00:00.000Z',
                    },
                  ],
                },
                attachment: [{ id: 77, filename: 'trace.log', mimeType: 'text/plain', size: 12 }],
                customfield_10020: [
                  { id: 4, name: 'Sprint 3', state: 'closed' },
                  { id: 5, name: 'Sprint 4', state: 'active', goal: 'Ship login' },
                ],
              },
            },
            {
              id: '2',
              key: 'ACME-2',
              fields: { summary: 'Child', issuetype: { name: 'Sub-task', subtask: true } },
            },
          ],
        },
      },
      {
        match: /\/issue\/ACME-1\/comment\?startAt=1/,
        body: {
          comments: [{ author: { accountId: 'acc-1' }, body: adf('Second'), created: null }],
        },
      },
      {
        match: /\/user\/bulk/,
        body: { values: [{ accountId: 'acc-1', emailAddress: 'ada@example.com' }] },
      },
    ]);

    const [first, second] = await jiraImporter.parseSource({ connection });

    expect(calls(/search\/jql/)[0]?.[1].body).toContain('customfield_10020');
    expect(first).toMatchObject({
      issueType: 'Bug',
      assigneeAccountId: 'acc-1',
      assigneeName: 'Ada Lovelace',
      assigneeEmail: 'ada@example.com',
      sprint: { sourceId: '5', name: 'Sprint 4', state: 'active', goal: 'Ship login' },
      attachments: [{ sourceId: '77', filename: 'trace.log', mimeType: 'text/plain', size: 12 }],
    });
    expect(first?.comments.map((comment) => comment.body)).toEqual(['First', 'Second']);
    expect(first?.comments[0]).toMatchObject({ authorAccountId: 'acc-2', authorName: 'Grace' });
    expect(first?.comments[1]).toMatchObject({ authorEmail: 'ada@example.com' });

    expect(jiraImporter.mapRecord(first!, {}).type).toBe('bug');
    expect(jiraImporter.mapRecord(second!, {}).type).toBe('subtask');
  });

  it('skips sprints when the field list is unavailable', async () => {
    routeFetch([
      { match: /\/rest\/api\/3\/field$/, status: 403, body: {} },
      {
        match: /\/search\/jql$/,
        body: { isLast: true, issues: [{ id: '1', key: 'ACME-1', fields: { summary: 'x' } }] },
      },
    ]);

    const [record] = await jiraImporter.parseSource({ connection });
    expect(record?.sprint).toBeNull();
  });
});

describe('jiraImporter.downloadAttachment', () => {
  beforeEach(() => fetchWithBackoffMock.mockReset());

  it('downloads through the connection and enforces the size cap', async () => {
    routeFetch([
      {
        match: /\/attachment\/content\/77$/,
        body: 'hello',
        headers: { 'content-type': 'text/plain' },
      },
    ]);
    const attachment = {
      sourceId: '77',
      filename: 'a.txt',
      mimeType: 'text/plain',
      size: 5,
      createdAt: null,
    };

    const file = await jiraImporter.downloadAttachment!({ connection }, attachment, 1024);
    expect(file.body.toString()).toBe('hello');
    expect(file.contentType).toBe('text/plain');
    expect(String(calls(/attachment/)[0]?.[0])).toBe(
      'https://api.atlassian.com/ex/jira/cloud-1/rest/api/3/attachment/content/77'
    );

    await expect(
      jiraImporter.downloadAttachment!({ connection }, { ...attachment, size: 4096 }, 1024)
    ).rejects.toThrow(/size limit/);
  });
});

describe('adfToText', () => {
  it('keeps paragraph breaks and mention names', () => {
    expect(
      adfToText({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'Hi ' },
              { type: 'mention', attrs: { text: '@Ada' } },
            ],
          },
          { type: 'paragraph', content: [{ type: 'text', text: 'Second line' }] },
        ],
      })
    ).toBe('Hi @Ada\nSecond line');
  });
});
