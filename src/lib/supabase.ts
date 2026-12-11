/**
 * The Supabase client for live mode. Uses only the public anon / publishable
 * key; row-level security and the security-definer functions decide what a
 * signed-in member may read or change.
 *
 * Sessions persist in expo-secure-store (Keychain / Keystore) on iOS and
 * Android. SecureStore may refuse values over ~2048 bytes, and a Supabase
 * session (access + refresh token + user) is usually bigger, so values are
 * split into chunks under that limit. On web SecureStore isn't available and
 * supabase-js falls back to localStorage.
 */
import { createClient, type Provider, type SupabaseClient } from '@supabase/supabase-js';
import * as Linking from 'expo-linking';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import { AppState, Platform } from 'react-native';

/** Bytes per SecureStore entry, comfortably under the ~2048-byte limit. */
export const SECURE_STORE_CHUNK_BYTES = 1800;
const CHUNK_HEADER = 'chunks:';

type KeyValueStore = {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
};

function utf8Length(codePoint: number): number {
  if (codePoint < 0x80) return 1;
  if (codePoint < 0x800) return 2;
  if (codePoint < 0x10000) return 3;
  return 4;
}

/** Splits a string into pieces of at most `maxBytes` UTF-8 bytes, never inside a character. */
export function splitUtf8(value: string, maxBytes: number): string[] {
  const chunks: string[] = [];
  let current = '';
  let bytes = 0;
  for (const char of value) {
    const size = utf8Length(char.codePointAt(0)!);
    if (bytes + size > maxBytes) {
      chunks.push(current);
      current = '';
      bytes = 0;
    }
    current += char;
    bytes += size;
  }
  if (current || chunks.length === 0) chunks.push(current);
  return chunks;
}

const chunkKey = (key: string, index: number) => `${key}.${index}`;

/**
 * A supabase-js storage adapter over SecureStore that stores large values in
 * chunks. The entry under `key` holds `chunks:<n>`; the pieces live under
 * `key.0` … `key.<n-1>`. Keys use only characters SecureStore allows.
 */
export function chunkedSecureStorage(store: KeyValueStore = SecureStore, chunkBytes = SECURE_STORE_CHUNK_BYTES) {
  const chunkCount = async (key: string): Promise<number> => {
    const header = await store.getItemAsync(key);
    if (typeof header !== 'string' || !header.startsWith(CHUNK_HEADER)) return 0;
    const n = Number(header.slice(CHUNK_HEADER.length));
    return Number.isInteger(n) && n > 0 ? n : 0;
  };

  return {
    async getItem(key: string): Promise<string | null> {
      const header = await store.getItemAsync(key);
      if (typeof header !== 'string') return null;
      if (!header.startsWith(CHUNK_HEADER)) return header;
      const n = await chunkCount(key);
      const pieces = await Promise.all(Array.from({ length: n }, (_, i) => store.getItemAsync(chunkKey(key, i))));
      // A missing piece means a half-written session: treat it as signed out.
      if (n === 0 || pieces.some((p) => typeof p !== 'string')) return null;
      return pieces.join('');
    },

    async setItem(key: string, value: string): Promise<void> {
      const previous = await chunkCount(key);
      const pieces = splitUtf8(value, chunkBytes);
      await Promise.all(pieces.map((piece, i) => store.setItemAsync(chunkKey(key, i), piece)));
      await store.setItemAsync(key, `${CHUNK_HEADER}${pieces.length}`);
      // Drop leftovers from a longer previous value.
      await Promise.all(
        Array.from({ length: Math.max(0, previous - pieces.length) }, (_, i) =>
          store.deleteItemAsync(chunkKey(key, pieces.length + i)),
        ),
      );
    },

    async removeItem(key: string): Promise<void> {
      const n = await chunkCount(key);
      await Promise.all(Array.from({ length: n }, (_, i) => store.deleteItemAsync(chunkKey(key, i))));
      await store.deleteItemAsync(key);
    },
  };
}

export type AppSupabaseClient = SupabaseClient;

export function createSupabaseClient(url: string, anonKey: string): AppSupabaseClient {
  const isWeb = Platform.OS === 'web';
  const client = createClient(url, anonKey, {
    auth: {
      // undefined on web → supabase-js uses localStorage.
      storage: isWeb ? undefined : chunkedSecureStorage(),
      autoRefreshToken: true,
      persistSession: true,
      // On web the OAuth redirect comes back to the page; native apps hand the URL over themselves.
      detectSessionInUrl: isWeb,
      flowType: 'pkce',
    },
  });

  if (!isWeb) {
    // Refresh tokens only while the app is in the foreground, as supabase-js recommends for React Native.
    AppState.addEventListener('change', (state) => {
      if (state === 'active') client.auth.startAutoRefresh();
      else client.auth.stopAutoRefresh();
    });
  }
  return client;
}

// ── OAuth (NCAT Microsoft / Entra ID via Supabase's `azure` provider) ────

/**
 * Where the provider sends the browser back: `aggiefit://sign-in` in a
 * build, `exp://…/--/sign-in` in Expo Go, `<origin>/sign-in` on web. Each
 * must be in Supabase → Authentication → URL Configuration → Redirect URLs.
 */
export function authRedirectUrl(): string {
  if (Platform.OS === 'web') return `${globalThis.location?.origin ?? ''}/sign-in`;
  return Linking.createURL('sign-in');
}

/** The PKCE `code` (or provider error) from a redirect URL, in its query or fragment. */
export function parseAuthRedirect(url: string): { code: string | null; error: string | null } {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { code: null, error: null };
  }
  const params = new URLSearchParams(parsed.search);
  new URLSearchParams(parsed.hash.replace(/^#/, '')).forEach((value, key) => {
    if (!params.has(key)) params.set(key, value);
  });
  return {
    code: params.get('code'),
    error: params.get('error_description') ?? params.get('error'),
  };
}

const exchangedCodes = new Set<string>();

/**
 * Exchanges a PKCE code for a session once. Android can deliver the redirect
 * both to openAuthSessionAsync and as a deep link into /sign-in.
 */
export async function exchangeAuthCode(client: AppSupabaseClient, code: string): Promise<void> {
  if (exchangedCodes.has(code)) return;
  exchangedCodes.add(code);
  const { error } = await client.auth.exchangeCodeForSession(code);
  if (error) throw error;
}

export type OAuthResult = 'signed_in' | 'cancelled' | 'redirecting';

/**
 * Supabase OAuth with PKCE. Native: opens the provider in an auth session
 * browser and exchanges the returned code. Web: navigates away; supabase-js
 * picks the code up from the URL when the page loads again.
 */
export async function signInWithOAuthProvider(client: AppSupabaseClient, provider: string): Promise<OAuthResult> {
  const redirectTo = authRedirectUrl();
  // Supabase needs the email scope from Azure (it requires a verified email address).
  const scopes = provider === 'azure' ? 'email' : undefined;

  if (Platform.OS === 'web') {
    const { error } = await client.auth.signInWithOAuth({ provider: provider as Provider, options: { redirectTo, scopes } });
    if (error) throw error;
    return 'redirecting';
  }

  const { data, error } = await client.auth.signInWithOAuth({
    provider: provider as Provider,
    options: { redirectTo, scopes, skipBrowserRedirect: true },
  });
  if (error) throw error;
  if (!data.url) throw new Error('No sign-in URL from Supabase.');

  const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
  if (result.type !== 'success') return 'cancelled';
  const { code, error: providerError } = parseAuthRedirect(result.url);
  if (providerError) throw new Error(providerError);
  if (!code) throw new Error('The sign-in page didn’t return a code.');
  await exchangeAuthCode(client, code);
  return 'signed_in';
}
