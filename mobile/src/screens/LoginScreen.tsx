import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { errorMessage } from '../api';
import { validateGitHubUrl, validateLinkedInUrl } from '../socialUrls';
import { useSession } from '../session';
import { useTheme } from '../theme';
import { Banner, Block, Body, Button, Field } from '../components/ui';

/** Native sign-in. The web layer never shows its own login inside the app. */
export function LoginScreen() {
  const { colors } = useTheme();
  const { signIn, register, biometrics } = useSession();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [githubUrl, setGithubUrl] = useState('');
  const [linkedinUrl, setLinkedinUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  const submit = () => {
    if (mode === 'login') {
      run(() => signIn(email.trim(), password));
      return;
    }
    const ghError = validateGitHubUrl(githubUrl);
    const liError = validateLinkedInUrl(linkedinUrl);
    if (ghError || liError) {
      setError(ghError || liError);
      return;
    }
    run(() => register(name.trim(), email.trim(), password, {
      githubUrl: githubUrl.trim() || undefined,
      linkedinUrl: linkedinUrl.trim() || undefined,
    }));
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.violet }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <ScrollView contentContainerStyle={{ padding: 20, gap: 18, flexGrow: 1, justifyContent: 'center' }} keyboardShouldPersistTaps="handled">
          <View style={{ gap: 6 }}>
            <Text style={{ fontSize: 40, fontWeight: '900', letterSpacing: -1.5, color: colors.ink }}>SQUADUP</Text>
            <View style={{ alignSelf: 'flex-start', backgroundColor: colors.yellow, borderWidth: 3, borderColor: colors.ink, paddingHorizontal: 8, transform: [{ rotate: '-1.5deg' }] }}>
              <Text style={{ fontSize: 20, fontWeight: '900', color: colors.ink }}>Find your hackathon team</Text>
            </View>
          </View>
          <Block offset={6}>
            <View style={{ gap: 14 }}>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <View style={{ flex: 1 }}><Button small label="Sign in" color={mode === 'login' ? colors.pink : undefined} onPress={() => { setMode('login'); setError(null); }} /></View>
                <View style={{ flex: 1 }}><Button small label="Create account" color={mode === 'register' ? colors.pink : undefined} onPress={() => { setMode('register'); setError(null); }} /></View>
              </View>
              {mode === 'register' && <Field label="Full name" value={name} onChangeText={setName} autoComplete="name" />}
              <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" />
              <Field
                label="Password"
                value={password}
                onChangeText={setPassword}
                secureTextEntry={!showPassword}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                rightElement={
                  <Text
                    style={{ padding: 10, fontWeight: '700', color: colors.text }}
                    onPress={() => setShowPassword(!showPassword)}
                  >
                    {showPassword ? 'Hide' : 'Show'}
                  </Text>
                }
              />
              {mode === 'register' && (
                <>
                  <Field label="GitHub Profile URL" value={githubUrl} onChangeText={setGithubUrl} autoCapitalize="none" keyboardType="url" placeholder="https://github.com/username" />
                  <Field label="LinkedIn Profile URL" value={linkedinUrl} onChangeText={setLinkedinUrl} autoCapitalize="none" keyboardType="url" placeholder="https://www.linkedin.com/in/username/" />
                </>
              )}
              {error && <Banner color={colors.red} text={error} />}
              <Button label={mode === 'login' ? 'Sign in' : 'Create account'} color={colors.yellow} busy={busy} onPress={submit} />
              <Body muted>
                {biometrics === 'ready'
                  ? 'Next time, unlock with your fingerprint or face.'
                  : 'Set up a fingerprint or face on this phone to unlock the app without a password.'}
              </Body>
            </View>
          </Block>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
