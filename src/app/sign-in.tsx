import { Redirect, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, StyleSheet, TextInput, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Button, Icon, Screen, Section, SectionBody } from '@/components/ui';
import { Brand, Radius, Spacing } from '@/constants/theme';
import { homeFor, useSession, type AuthState } from '@/data/repo-context';
import { friendlyError } from '@/data/supabase-repo';
import { useTheme } from '@/hooks/use-theme';
import { exchangeAuthCode, signInWithOAuthProvider } from '@/lib/supabase';

const PROVIDER_LABELS: Record<string, string> = {
  azure: 'Sign in with NCAT Microsoft',
};

/** Live-mode sign-in: NCAT Microsoft (Supabase OAuth) and/or an emailed one-time code. */
export default function SignInScreen() {
  const { config, auth, live } = useSession();
  const params = useLocalSearchParams<{ code?: string; error_description?: string }>();
  const [busy, setBusy] = useState(false);
  // undefined = nothing set on this screen yet, so the redirect's error shows, and a
  // later redirect with a new error shows too. null = dismissed / cleared.
  const [ownError, setError] = useState<string | null | undefined>(undefined);
  const error = ownError === undefined ? (params.error_description ?? null) : ownError;

  // Android can hand the OAuth redirect to the router instead of the auth browser.
  useEffect(() => {
    if (!live || typeof params.code !== 'string') return;
    exchangeAuthCode(live.client, params.code).catch((e) => setError(friendlyError(e)));
  }, [live, params.code]);

  if (config.mode !== 'supabase' || !live) return <Redirect href="/" />;
  if (auth.status === 'signed_in') return <Redirect href={homeFor(auth.member)} />;
  if (auth.status === 'claim_error') return <ClaimProblem auth={auth} />;
  if (auth.status === 'loading') {
    return (
      <View style={styles.center}>
        <ActivityIndicator accessibilityLabel="Signing in" />
      </View>
    );
  }

  const provider = config.auth.oauthProvider;
  const oauth = async () => {
    if (!provider) return;
    setBusy(true);
    setError(null);
    try {
      await signInWithOAuthProvider(live.client, provider);
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    // Edge-to-edge on both platforms: shrink the scroll area so the code form and
    // its button can scroll above the keyboard.
    <KeyboardAvoidingView behavior="padding" style={styles.keyboard}>
      <Screen title="Aggie Fit" overline="N.C. A&T Campus Recreation">
        <View style={styles.hero}>
          <Icon name={{ ios: 'person.crop.circle.badge.checkmark', android: 'verified_user', web: 'verified_user' }} size={34} color={Brand.gold} />
          <ThemedText type="title2" style={{ color: Brand.white }}>
            Sign in with your NCAT account
          </ThemedText>
          <ThemedText type="subheadline" style={{ color: 'rgba(255,255,255,0.78)' }}>
            Your Campus Rec membership links to your NCAT email the first time you sign in.
          </ThemedText>
        </View>

        {error ? <ErrorNote message={error} /> : null}

        {provider ? (
          <Section footer="Uses your NCAT Microsoft login. Aggie Fit never sees your password.">
            <SectionBody>
              <Button label={PROVIDER_LABELS[provider] ?? `Sign in with ${provider}`} onPress={oauth} loading={busy} />
            </SectionBody>
          </Section>
        ) : null}

        {config.auth.emailOtp && <EmailCodeForm onError={setError} />}
      </Screen>
    </KeyboardAvoidingView>
  );
}

function EmailCodeForm({ onError }: { onError: (message: string | null) => void }) {
  const { live } = useSession();
  const theme = useTheme();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!live) return null;

  const inputStyle = [styles.input, { color: theme.text, backgroundColor: theme.fill }];

  const send = async () => {
    setBusy(true);
    onError(null);
    const result = await live.sendEmailCode(email);
    setBusy(false);
    if (result.ok) setSentTo(email.trim().toLowerCase());
    else onError(result.message);
  };

  const verify = async () => {
    if (!sentTo) return;
    setBusy(true);
    onError(null);
    const result = await live.verifyEmailCode(sentTo, code);
    setBusy(false);
    // On success the session listener takes over and loads the member.
    if (!result.ok) onError(result.message);
  };

  if (sentTo) {
    return (
      <Section header="Enter your code" footer={`We emailed a code to ${sentTo}. It expires in an hour.`}>
        <SectionBody style={{ gap: Spacing.three }}>
          <TextInput
            value={code}
            onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 10))}
            placeholder="123456"
            placeholderTextColor={theme.textTertiary}
            keyboardType="number-pad"
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            accessibilityLabel="One-time code"
            autoFocus
            style={inputStyle}
            onSubmitEditing={verify}
          />
          <Button label="Sign In" onPress={verify} loading={busy} disabled={code.length < 6} />
          <Button
            label="Use a different email"
            variant="plain"
            onPress={() => {
              setSentTo(null);
              setCode('');
              onError(null);
            }}
          />
        </SectionBody>
      </Section>
    );
  }

  return (
    <Section header="Or get a code by email" footer="Only @ncat.edu and @aggies.ncat.edu addresses.">
      <SectionBody style={{ gap: Spacing.three }}>
        <TextInput
          value={email}
          onChangeText={setEmail}
          placeholder="you@aggies.ncat.edu"
          placeholderTextColor={theme.textTertiary}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="email"
          textContentType="emailAddress"
          accessibilityLabel="NCAT email"
          style={inputStyle}
          onSubmitEditing={send}
        />
        <Button label="Email Me a Code" variant="tinted" onPress={send} loading={busy} disabled={!email.includes('@')} />
      </SectionBody>
    </Section>
  );
}

type ClaimError = Extract<AuthState, { status: 'claim_error' }>;

const CLAIM_TITLES: Record<ClaimError['reason'], string> = {
  no_member: 'No membership found',
  already_linked: 'Membership already linked',
  email_not_verified: 'Email not verified',
  unknown: 'Couldn’t finish signing in',
};

/** Signed in, but the account couldn't be matched to a member. */
function ClaimProblem({ auth }: { auth: ClaimError }) {
  const { signOut, retryClaim } = useSession();
  return (
    <Screen title="Aggie Fit" overline="N.C. A&T Campus Recreation">
      <Section footer="Questions? Ask at the Campus Rec front desk.">
        <SectionBody style={{ gap: Spacing.three }}>
          <View style={styles.row} accessibilityRole="alert">
            <Icon
              name={{ ios: 'person.crop.circle.badge.exclamationmark', android: 'person_off', web: 'person_off' }}
              size={30}
              color={Brand.warning}
            />
            <ThemedText type="title3" style={{ flex: 1 }}>
              {CLAIM_TITLES[auth.reason]}
            </ThemedText>
          </View>
          <ThemedText type="body">{auth.message}</ThemedText>
          {auth.reason === 'unknown' && <Button label="Try Again" onPress={retryClaim} />}
          <Button label="Sign Out" variant={auth.reason === 'unknown' ? 'plain' : 'filled'} onPress={() => void signOut()} />
        </SectionBody>
      </Section>
    </Screen>
  );
}

function ErrorNote({ message }: { message: string }) {
  return (
    <View style={styles.error} accessibilityRole="alert" accessibilityLiveRegion="polite">
      <Icon name={{ ios: 'exclamationmark.circle.fill', android: 'error', web: 'error' }} size={20} color={Brand.danger} />
      <ThemedText type="subheadline" style={{ flex: 1, color: Brand.danger }}>
        {message}
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  keyboard: { flex: 1 },
  hero: {
    backgroundColor: Brand.blue,
    borderRadius: Radius.card,
    padding: Spacing.four,
    gap: Spacing.two,
    borderBottomWidth: 5,
    borderBottomColor: Brand.gold,
    borderCurve: 'continuous',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three },
  input: { fontSize: 17, paddingHorizontal: Spacing.three, paddingVertical: 12, borderRadius: Radius.row, borderCurve: 'continuous' },
  error: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    padding: Spacing.three,
    borderRadius: Radius.row,
    borderCurve: 'continuous',
    backgroundColor: 'rgba(215,0,21,0.10)',
  },
});
