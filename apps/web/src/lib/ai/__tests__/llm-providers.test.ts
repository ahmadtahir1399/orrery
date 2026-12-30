import {
  callChatCompletion,
  fetchChatCompletion,
  chatCompletionsUrl,
  isOpenAiCompatibleProvider,
  resolveChatModel,
  stripJsonFences,
} from '@/lib/ai/llm-providers';

describe('llm-providers', () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('routes Gemini to its OpenAI-compatible endpoint', () => {
    expect(chatCompletionsUrl('gemini')).toBe(
      'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions'
    );
    expect(chatCompletionsUrl('openai')).toBe('https://api.openai.com/v1/chat/completions');
  });

  it('recognises only chat-completions providers', () => {
    expect(isOpenAiCompatibleProvider('gemini')).toBe(true);
    expect(isOpenAiCompatibleProvider('openai')).toBe(true);
    expect(isOpenAiCompatibleProvider('anthropic')).toBe(false);
    expect(isOpenAiCompatibleProvider('native')).toBe(false);
  });

  it('never sends another vendor model id to Gemini', () => {
    expect(resolveChatModel('gemini', null)).toBe('gemini-flash-lite-latest');
    expect(resolveChatModel('gemini', 'gpt-4o-mini')).toBe('gemini-flash-lite-latest');
    expect(resolveChatModel('gemini', 'claude-haiku-4-5')).toBe('gemini-flash-lite-latest');
    expect(resolveChatModel('gemini', 'gemini-flash-latest')).toBe('gemini-flash-latest');
    expect(resolveChatModel('openai', 'gemini-flash-lite-latest')).toBe('gpt-4o-mini');
  });

  it('strips markdown fences around JSON replies', () => {
    expect(stripJsonFences('```json\n{"a":1}\n```')).toBe('{"a":1}');
    expect(stripJsonFences('{"a":1}')).toBe('{"a":1}');
  });

  it('sends one system and user turn and reports usage', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: 'hello' } }],
        usage: { prompt_tokens: 12, completion_tokens: 3 },
      }),
    }) as typeof fetch;

    const result = await callChatCompletion({
      provider: 'gemini',
      apiKey: 'key-123',
      system: 'sys',
      user: 'hi',
      json: true,
      temperature: 0.2,
    });

    expect(result).toEqual({ text: 'hello', inputTokens: 12, outputTokens: 3 });
    const [, init] = (global.fetch as jest.Mock).mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({
      model: 'gemini-flash-lite-latest',
      response_format: { type: 'json_object' },
      temperature: 0.2,
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'hi' },
      ],
    });
  });

  it('maps retired Gemini 2.x ids to the current default', () => {
    expect(resolveChatModel('gemini', 'gemini-2.5-flash')).toBe('gemini-flash-lite-latest');
  });

  it('retries Gemini "high demand" responses, then falls back to the lite model', async () => {
    jest.useFakeTimers();
    const busy = { ok: false, status: 503 } as Response;
    const fine = { ok: true, status: 200 } as Response;
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(busy)
      .mockResolvedValueOnce(busy)
      .mockResolvedValueOnce(busy)
      .mockResolvedValueOnce(busy)
      .mockResolvedValueOnce(fine);

    const pending = fetchChatCompletion(
      'gemini',
      { method: 'POST', body: JSON.stringify({ model: 'gemini-flash-latest', messages: [] }) },
      fetchImpl as unknown as typeof fetch
    );
    await jest.runAllTimersAsync();
    const response = await pending;
    jest.useRealTimers();

    expect(response.status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(5);
    const lastBody = JSON.parse(String(fetchImpl.mock.calls[4][1].body));
    expect(lastBody.model).toBe('gemini-flash-lite-latest');
  });

  it('falls back from the lite model to the standard model', async () => {
    jest.useFakeTimers();
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 503 } as Response)
      .mockResolvedValueOnce({ ok: false, status: 503 } as Response)
      .mockResolvedValueOnce({ ok: false, status: 503 } as Response)
      .mockResolvedValueOnce({ ok: false, status: 503 } as Response)
      .mockResolvedValueOnce({ ok: true, status: 200 } as Response);
    const pending = fetchChatCompletion(
      'gemini',
      { method: 'POST', body: JSON.stringify({ model: 'gemini-flash-lite-latest' }) },
      fetchImpl as unknown as typeof fetch
    );
    await jest.runAllTimersAsync();
    await pending;
    jest.useRealTimers();
    expect(JSON.parse(String(fetchImpl.mock.calls[4][1].body)).model).toBe('gemini-flash-latest');
  });

  it('does not retry quota errors', async () => {
    const fetchImpl = jest.fn().mockResolvedValue({ ok: false, status: 429 } as Response);
    const response = await fetchChatCompletion(
      'gemini',
      { method: 'POST', body: '{}' },
      fetchImpl as unknown as typeof fetch
    );
    expect(response.status).toBe(429);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('surfaces provider errors with the HTTP status', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 429,
      text: async () => 'quota exceeded',
    }) as typeof fetch;

    await expect(
      callChatCompletion({ provider: 'gemini', apiKey: 'k', system: 's', user: 'u' })
    ).rejects.toThrow('Gemini returned 429: quota exceeded');
  });
});
