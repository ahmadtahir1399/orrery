jest.mock('next-intl/server', () => ({
  getLocale: jest.fn(),
  getMessages: jest.fn(),
}));

import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { pickNamespaces } from '@/lib/i18n/scoped-intl-provider';
import { SCOPED_CLIENT_NAMESPACES } from '@/lib/i18n/scoped-namespaces.generated';
import en from '../../../../messages/en.json';

describe('scoped i18n namespaces', () => {
  it('picks only the requested namespaces', () => {
    const messages = { auth: { a: 'A' }, admin: { b: 'B' }, common: { c: 'C' } };
    expect(pickNamespaces(messages, ['auth', 'common', 'missing'])).toEqual({
      auth: { a: 'A' },
      common: { c: 'C' },
    });
  });

  it('keeps dotted paths nested so scoped hooks still resolve', () => {
    const messages = {
      issuesViews: { status: { todo: 'To do' }, priority: { high: 'High' }, other: 'x' },
      nav: { home: 'Home' },
    };
    expect(pickNamespaces(messages, ['issuesViews.status', 'issuesViews.priority', 'nav'])).toEqual(
      {
        issuesViews: { status: { todo: 'To do' }, priority: { high: 'High' } },
        nav: { home: 'Home' },
      }
    );
  });

  it('only references namespaces that exist in the catalog', () => {
    const catalog = en as Record<string, unknown>;
    for (const namespaces of Object.values(SCOPED_CLIENT_NAMESPACES)) {
      for (const namespace of namespaces) {
        expect(catalog).toHaveProperty(namespace.split('.'));
      }
    }
  });

  it('keeps public pages far lighter than the full catalog', () => {
    const full = JSON.stringify(en).length;
    const auth = JSON.stringify(pickNamespaces(en, SCOPED_CLIENT_NAMESPACES.auth)).length;
    expect(auth).toBeLessThan(full * 0.25);
  });

  it('generated namespace lists match the current component graph', () => {
    const script = path.resolve(__dirname, '../../../../scripts/i18n-client-namespaces.mjs');
    expect(() =>
      execFileSync(process.execPath, [script, '--check'], { stdio: 'pipe' })
    ).not.toThrow();
  });
});
