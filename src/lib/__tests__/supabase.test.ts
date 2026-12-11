import { chunkedSecureStorage, parseAuthRedirect, splitUtf8 } from '../supabase';

function memoryStore() {
  const map = new Map<string, string>();
  return {
    map,
    getItemAsync: jest.fn(async (key: string) => map.get(key) ?? null),
    setItemAsync: jest.fn(async (key: string, value: string) => {
      if (new TextEncoder().encode(value).length > 2048) throw new Error('value too large for SecureStore');
      map.set(key, value);
    }),
    deleteItemAsync: jest.fn(async (key: string) => {
      map.delete(key);
    }),
  };
}

describe('splitUtf8', () => {
  it('keeps every piece under the byte limit without splitting a character', () => {
    const value = 'é'.repeat(500) + '🏋️'.repeat(200) + 'a'.repeat(1000);
    const pieces = splitUtf8(value, 100);
    expect(pieces.join('')).toBe(value);
    for (const p of pieces) expect(new TextEncoder().encode(p).length).toBeLessThanOrEqual(100);
  });

  it('returns one empty piece for an empty string', () => {
    expect(splitUtf8('', 10)).toEqual(['']);
  });
});

describe('chunkedSecureStorage', () => {
  // A realistic session is bigger than SecureStore's ~2 KB limit.
  const session = JSON.stringify({ access_token: 'x'.repeat(2400), refresh_token: 'r'.repeat(40), user: { name: 'Zoë' } });

  it('round-trips a session larger than the SecureStore limit', async () => {
    const store = memoryStore();
    const storage = chunkedSecureStorage(store);
    await storage.setItem('sb-abc-auth-token', session);
    expect(store.map.get('sb-abc-auth-token')).toMatch(/^chunks:\d+$/);
    expect(await storage.getItem('sb-abc-auth-token')).toBe(session);
  });

  it('removes every chunk on sign-out', async () => {
    const store = memoryStore();
    const storage = chunkedSecureStorage(store);
    await storage.setItem('sb-abc-auth-token', session);
    await storage.removeItem('sb-abc-auth-token');
    expect(store.map.size).toBe(0);
    expect(await storage.getItem('sb-abc-auth-token')).toBeNull();
  });

  it('drops leftover chunks when a value shrinks', async () => {
    const store = memoryStore();
    const storage = chunkedSecureStorage(store);
    await storage.setItem('k', session);
    await storage.setItem('k', 'short');
    expect([...store.map.keys()].sort()).toEqual(['k', 'k.0']);
    expect(await storage.getItem('k')).toBe('short');
  });

  it('treats a missing chunk as no session', async () => {
    const store = memoryStore();
    const storage = chunkedSecureStorage(store);
    await storage.setItem('k', session);
    store.map.delete('k.1');
    expect(await storage.getItem('k')).toBeNull();
  });
});

describe('parseAuthRedirect', () => {
  it('reads the PKCE code from the query', () => {
    expect(parseAuthRedirect('aggiefit://sign-in?code=abc-123')).toEqual({ code: 'abc-123', error: null });
  });

  it('reads provider errors from the query or fragment', () => {
    expect(parseAuthRedirect('aggiefit://sign-in#error=access_denied&error_description=User+cancelled')).toEqual({
      code: null,
      error: 'User cancelled',
    });
  });

  it('ignores junk', () => {
    expect(parseAuthRedirect('not a url')).toEqual({ code: null, error: null });
  });
});
