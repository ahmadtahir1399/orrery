import { getMetadataBaseUrl } from '../app-url';

describe('getMetadataBaseUrl', () => {
  const original = process.env;

  beforeEach(() => {
    process.env = { ...original };
    delete process.env.NEXT_PUBLIC_APP_URL;
    delete process.env.APP_URL;
    delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
  });

  afterAll(() => {
    process.env = original;
  });

  it('prefers the configured public app URL', () => {
    process.env.NEXT_PUBLIC_APP_URL = 'https://tracker.example.com/';
    process.env.VERCEL_PROJECT_PRODUCTION_URL = 'other.example.com';
    expect(getMetadataBaseUrl().origin).toBe('https://tracker.example.com');
  });

  it.each([undefined, 'http://localhost:3000', 'not a url'])(
    'uses the Vercel production domain when the app URL is %s',
    (value) => {
      if (value) process.env.NEXT_PUBLIC_APP_URL = value;
      process.env.VERCEL_PROJECT_PRODUCTION_URL = 'app.example.com';
      expect(getMetadataBaseUrl().origin).toBe('https://app.example.com');
    }
  );

  it('keeps the local address in local development', () => {
    process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3219';
    expect(getMetadataBaseUrl().origin).toBe('http://localhost:3219');
  });
});
