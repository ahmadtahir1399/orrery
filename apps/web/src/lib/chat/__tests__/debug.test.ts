// `process.env.NODE_ENV` is typed read-only by Next; Node 24 also rejects
// `Object.defineProperty(process.env, ...)`, so tests assign through a
// writable view of the environment instead.
const env = process.env as Record<string, string | undefined>;

function setEnv(key: string, value: string | undefined): void {
  if (value === undefined) {
    delete env[key];
  } else {
    env[key] = value;
  }
}

describe('chat server debug logging', () => {
  const originalNodeEnv = env.NODE_ENV;
  const originalChatDebug = env.CHAT_DEBUG;
  const originalConsoleLog = console.log;

  afterEach(() => {
    setEnv('NODE_ENV', originalNodeEnv);
    setEnv('CHAT_DEBUG', originalChatDebug);
    console.log = originalConsoleLog;
    jest.resetModules();
  });

  it('stays silent unless server debugging is explicitly enabled', async () => {
    setEnv('NODE_ENV', 'production');
    setEnv('CHAT_DEBUG', undefined);
    console.log = jest.fn();

    const { chatServerDebug } = await import('../debug');
    chatServerDebug('call.summary.start', { roomId: 'room-1' });

    expect(console.log).not.toHaveBeenCalled();
  });

  it('logs when CHAT_DEBUG is explicitly set to 1', async () => {
    setEnv('NODE_ENV', 'production');
    setEnv('CHAT_DEBUG', '1');
    console.log = jest.fn();

    const { chatServerDebug } = await import('../debug');
    chatServerDebug('call.summary.start', { roomId: 'room-1' });

    expect(console.log).toHaveBeenCalledWith('[chat-debug][server] call.summary.start', {
      roomId: 'room-1',
    });
  });
});
