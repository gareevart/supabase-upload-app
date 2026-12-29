'use client';

import React, {useEffect, useRef, useState} from 'react';
import {Button, Card, Icon, PinInput, Text, TextInput} from '@gravity-ui/uikit';
import {Eye, EyeSlash, ArrowUpRightFromSquare} from '@gravity-ui/icons';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {supabase} from '@/lib/supabase';
import {BrandLockup} from '@/shared/ui';
import {useI18n} from '@/app/contexts/I18nContext';
import '../Auth.css';

const CODE_LENGTH = 6;
const RESEND_DELAY_MS = 60_000;
const VALID_CODE = /^\d{6}$/;
const DEFAULT_DESTINATION = '/auth/profile';

const copy = {
  en: {
    welcome: 'Sign in or sign up',
    signUp: 'Create an account',
    signUpHint: 'We’ll email you a six-digit code.',
    existing: 'Already have an account?',
    google: 'Login with Google',
    or: 'or continue with',
    email: 'Email',
    password: 'Password',
    forgot: 'Forgot your password?',
    showPassword: 'Show password',
    hidePassword: 'Hide password',
    signIn: 'Sign in',
    sendCode: 'Send code',
    usePassword: 'Sign in with a password',
    useCode: 'Sign in with an email code',
    checkEmail: 'Check your email',
    sentTo: 'Enter the six-digit code sent to',
    otp: 'Six-digit code',
    verifying: 'Checking the code…',
    resend: 'Resend code',
    resent: 'We sent a new code.',
    changeEmail: 'Change email',
    sendError: 'Could not send a code. Try again in a moment.',
    verifyError: 'The code is invalid or has expired. Try again or request a new one.',
    signInError: 'Could not sign in. Try again.',
  },
  ru: {
    welcome: 'Вход или регистрация',
    signUp: 'Регистрация',
    signUpHint: 'Отправим шестизначный код на почту.',
    existing: 'Уже есть аккаунт?',
    google: 'Войти через Google',
    or: 'или по почте',
    email: 'Электронная почта',
    password: 'Пароль',
    forgot: 'Забыли пароль?',
    showPassword: 'Показать пароль',
    hidePassword: 'Скрыть пароль',
    signIn: 'Войти',
    sendCode: 'Отправить код',
    usePassword: 'Войти с паролем',
    useCode: 'Войти по коду из письма',
    checkEmail: 'Проверь почту',
    sentTo: 'Введи шестизначный код из письма на',
    otp: 'Шестизначный код',
    verifying: 'Проверяем код…',
    resend: 'Отправить код ещё раз',
    resent: 'Отправили новый код.',
    changeEmail: 'Изменить почту',
    sendError: 'Не удалось отправить код. Попробуй чуть позже.',
    verifyError: 'Код неверный или просрочен. Попробуй ещё раз или запроси новый.',
    signInError: 'Не удалось войти. Попробуй ещё раз.',
  },
};

function takeReturnPath() {
  try {
    const stored = window.sessionStorage.getItem('returnUrl');
    window.sessionStorage.removeItem('returnUrl');
    if (stored?.startsWith('/')) {
      const {origin, pathname, search, hash} = new URL(stored, window.location.origin);
      if (origin === window.location.origin && !pathname.startsWith('//')) {
        return pathname + search + hash;
      }
    }
  } catch {
    // Storage may be unavailable. Sign-in can still open the profile.
  }
  return DEFAULT_DESTINATION;
}

export default function AuthForm({signup = false}: {signup?: boolean}) {
  const router = useRouter();
  const {language, t} = useI18n();
  const labels = copy[language] ?? copy.en;

  const [mode, setMode] = useState<'code' | 'password'>('code');
  const [email, setEmail] = useState('');
  const [requestedEmail, setRequestedEmail] = useState('');
  // Remount PinInput to clear all digits and focus the first field on retry.
  const [codeAttempt, setCodeAttempt] = useState(0);
  const [canResendAt, setCanResendAt] = useState(0);
  const [canResend, setCanResend] = useState(true);
  const [notice, setNotice] = useState(false);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState<'google' | 'password' | 'send' | 'verify' | null>(null);
  const [error, setError] = useState<'sendError' | 'verifyError' | 'signInError' | null>(null);
  const inFlight = useRef(false);
  const enteringCode = mode === 'code' && Boolean(requestedEmail);

  useEffect(() => {
    if (!canResendAt) return;
    const timer = window.setTimeout(() => setCanResend(true), Math.max(0, canResendAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [canResendAt]);

  function rememberMcpConsent() {
    // Only resume the fixed local consent route; never accept an arbitrary return URL.
    const request = new URLSearchParams(window.location.search).get('mcp_request');
    if (request && request.length <= 4096) {
      try {
        window.sessionStorage.setItem('returnUrl', '/mcp/oauth/authorize?' + new URLSearchParams(request).toString());
      } catch {
        // A browser that disables session storage can still use stand-alone sign-in.
      }
    }
  }

  function start(action: NonNullable<typeof pending>) {
    if (inFlight.current) return false;
    inFlight.current = true;
    rememberMcpConsent();
    setPending(action);
    setError(null);
    return true;
  }

  function finish() {
    inFlight.current = false;
    setPending(null);
  }

  async function handlePassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!start('password')) return;
    try {
      const {error: signInError} = await supabase.auth.signInWithPassword({email, password});
      if (signInError) throw signInError;
      router.push(takeReturnPath());
    } catch {
      setError('signInError');
    } finally {
      finish();
    }
  }

  async function handleGoogle() {
    if (!start('google')) return;
    try {
      const {error: signInError} = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: `${window.location.origin}/auth/callback`,
          queryParams: {prompt: 'select_account'},
        },
      });
      if (signInError) throw signInError;
    } catch {
      setError('signInError');
      finish();
    }
  }

  async function sendCode(address: string, resend = false) {
    if (!address || !start('send')) return;
    setNotice(false);
    try {
      const {error: otpError} = await supabase.auth.signInWithOtp({
        email: address,
        options: {
          shouldCreateUser: true,
          emailRedirectTo: `${window.location.origin}/auth/callback`,
        },
      });
      if (otpError) throw otpError;
      setRequestedEmail(address);
      setCodeAttempt((attempt) => attempt + 1);
      setCanResend(false);
      setCanResendAt(Date.now() + RESEND_DELAY_MS);
      if (resend) setNotice(true);
    } catch {
      setError('sendError');
    } finally {
      finish();
    }
  }

  async function verifyCode(digits: string[]) {
    const token = digits.join('');
    if (!requestedEmail || !start('verify')) return;
    setNotice(false);
    try {
      if (!VALID_CODE.test(token)) throw new Error('Invalid code');
      const {data, error: otpError} = await supabase.auth.verifyOtp({
        email: requestedEmail,
        token,
        type: 'email',
      });
      if (otpError || !data.session) throw otpError ?? new Error('No session');
      router.replace(takeReturnPath());
    } catch {
      setCodeAttempt((attempt) => attempt + 1);
      setError('verifyError');
      finish();
    }
  }

  function changeEmail() {
    setRequestedEmail('');
    setNotice(false);
    setError(null);
  }

  return (
    <div className="login-container">
      <div className="app-logo">
        <BrandLockup name={t('home.brand.name')} role={t('home.brand.role')} />
      </div>
      <Card className="login" maxWidth="360px" theme="normal" size="l">
        <div className="title">
          <Text as="h1" variant="header-1">
            {enteringCode ? labels.checkEmail : signup ? labels.signUp : mode === 'password' ? labels.signIn : labels.welcome}
          </Text>
          {enteringCode ? (
            <Text id="auth-code-instructions" variant="body-1" color="secondary" style={{overflowWrap: 'anywhere'}}>
              {labels.sentTo} <strong>{requestedEmail}</strong>.
            </Text>
          ) : signup && (
            <Text variant="body-1" color="secondary">{labels.signUpHint}</Text>
          )}
        </div>

        {enteringCode ? (
          <div className="flex-col">
            <PinInput
              key={codeAttempt}
              length={CODE_LENGTH}
              type="numeric"
              size="l"
              responsive
              otp
              autoFocus
              aria-label={labels.otp}
              aria-describedby="auth-code-instructions"
              onUpdate={() => setError(null)}
              onUpdateComplete={verifyCode}
              disabled={Boolean(pending)}
              validationState={error === 'verifyError' ? 'invalid' : undefined}
            />
            {pending === 'verify' && <Text role="status" variant="body-2">{labels.verifying}</Text>}
            <Button size="m" type="button" view="flat-secondary" loading={pending === 'send'}
              disabled={Boolean(pending) || !canResend} onClick={() => void sendCode(requestedEmail, true)}>
              {labels.resend}
            </Button>
            <Button size="m" type="button" view="flat-secondary" disabled={Boolean(pending)} onClick={changeEmail}>
              {labels.changeEmail}
            </Button>
            {notice && <Text as="p" role="status" variant="body-2" color="secondary">{labels.resent}</Text>}
          </div>
        ) : (
          <>
            {!signup && (
              <>
                <Button size="l" onClick={handleGoogle} loading={pending === 'google'} disabled={Boolean(pending)}>
                  {labels.google}
                  <Icon data={ArrowUpRightFromSquare} size={16} />
                </Button>
                <div className="continue">
                  <div className="divider" />
                  <p>{labels.or}</p>
                  <div className="divider" />
                </div>
              </>
            )}

            <form onSubmit={mode === 'password' ? handlePassword : (event) => {
              event.preventDefault();
              void sendCode(email.trim());
            }}>
              <Text as="label" htmlFor="auth-email" variant="subheader-1">{labels.email}</Text>
              <TextInput id="auth-email" size="l" type="email" autoComplete="email" controlProps={{required: true}}
                value={email} placeholder="your@mail.com" onUpdate={setEmail} disabled={Boolean(pending)} />

              {mode === 'password' && (
                <>
                  <div className="password">
                    <Text as="label" htmlFor="auth-password" variant="subheader-1">{labels.password}</Text>
                    <Text variant="body-1" color="secondary">
                      <Link className="link g-color-text_color_secondary" href="/auth/forgot-password">{labels.forgot}</Link>
                    </Text>
                  </div>
                  <TextInput id="auth-password" size="l" type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password" controlProps={{required: true}} value={password} onUpdate={setPassword}
                    disabled={Boolean(pending)} endContent={
                      <Button type="button" size="s" view="flat-secondary" disabled={Boolean(pending)}
                        aria-label={showPassword ? labels.hidePassword : labels.showPassword}
                        onClick={() => setShowPassword(!showPassword)}>
                        <Icon data={showPassword ? EyeSlash : Eye} />
                      </Button>
                    } hasClear />
                </>
              )}
              <Button size="l" type="submit" view="action"
                loading={pending === 'password' || pending === 'send'} disabled={Boolean(pending)}>
                {mode === 'password' ? labels.signIn : labels.sendCode}
              </Button>
            </form>

            {signup ? (
              <div className="signup">
                <Text variant="body-1">{labels.existing}</Text>
                <Link className="link g-color-text_color_secondary" href="/auth" onClick={rememberMcpConsent}>
                  {labels.signIn}
                </Link>
              </div>
            ) : (
              <Button type="button" size="m" view="flat-secondary" disabled={Boolean(pending)} onClick={() => {
                setError(null);
                setMode(mode === 'code' ? 'password' : 'code');
              }}>
                {mode === 'code' ? labels.usePassword : labels.useCode}
              </Button>
            )}
          </>
        )}

        {error && <Text as="p" role="alert" color="danger" variant="body-2" className="error-message">{labels[error]}</Text>}
      </Card>
    </div>
  );
}
