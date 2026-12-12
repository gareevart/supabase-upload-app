'use client';

import React, {useEffect, useRef, useState} from 'react';
import {Button, Card, Icon, PinInput, Text, TextInput} from '@gravity-ui/uikit';
import {Eye, EyeSlash, ArrowUpRightFromSquare} from '@gravity-ui/icons';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {supabase} from '@/lib/supabase';
import {BrandLockup} from '@/shared/ui';
import {useI18n} from '@/app/contexts/I18nContext';
import './Auth.css';

const CODE_LENGTH = 6;
const RESEND_DELAY_MS = 60_000;
const EMPTY_CODE = Array<string>(CODE_LENGTH).fill('');
const VALID_CODE = /^\d{6}$/;
const DEFAULT_DESTINATION = '/auth/profile';

const copy = {
  en: {
    welcome: 'Welcome back',
    signInHint: 'Sign in to your account',
    google: 'Login with Google',
    or: 'or continue with',
    email: 'Email',
    password: 'Password',
    forgot: 'Forgot your password?',
    showPassword: 'Show password',
    hidePassword: 'Hide password',
    signIn: 'Sign in',
    signUpHint: 'Don’t have an account?',
    signUp: 'Sign up',
    sendCode: 'Send code',
    usePassword: 'Sign in with a password',
    useCode: 'Sign in with an email code',
    checkEmail: 'Check your email',
    sentTo: 'If an account exists, we sent a six-digit code to',
    otp: 'Six-digit code',
    confirm: 'Confirm code',
    resend: 'Resend code',
    resent: 'If an account exists, we sent a new code.',
    changeEmail: 'Change email',
    sendError: 'Could not send a code. Try again in a moment.',
    verifyError: 'The code is invalid or has expired. Try again or request a new one.',
    signInError: 'Could not sign in. Try again.',
  },
  ru: {
    welcome: 'С возвращением',
    signInHint: 'Войди в свой аккаунт',
    google: 'Войти через Google',
    or: 'или войди по почте',
    email: 'Электронная почта',
    password: 'Пароль',
    forgot: 'Забыли пароль?',
    showPassword: 'Показать пароль',
    hidePassword: 'Скрыть пароль',
    signIn: 'Войти',
    signUpHint: 'Нет аккаунта?',
    signUp: 'Зарегистрироваться',
    sendCode: 'Отправить код',
    usePassword: 'Войти с паролем',
    useCode: 'Войти по коду из письма',
    checkEmail: 'Проверь почту',
    sentTo: 'Если аккаунт существует, мы отправили шестизначный код на',
    otp: 'Шестизначный код',
    confirm: 'Подтвердить код',
    resend: 'Отправить код ещё раз',
    resent: 'Если аккаунт существует, мы отправили новый код.',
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

export default function Login() {
  const router = useRouter();
  const {language, t} = useI18n();
  const labels = copy[language] ?? copy.en;

  const [mode, setMode] = useState<'code' | 'password'>('code');
  const [email, setEmail] = useState('');
  const [requestedEmail, setRequestedEmail] = useState('');
  const [code, setCode] = useState(EMPTY_CODE);
  const [canResendAt, setCanResendAt] = useState(0);
  const [canResend, setCanResend] = useState(true);
  const [notice, setNotice] = useState(false);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState<'google' | 'password' | 'send' | 'verify' | null>(null);
  const [error, setError] = useState<'sendError' | 'verifyError' | 'signInError' | null>(null);
  const inFlight = useRef(false);
  const token = code.join('');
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
    try {
      const {error: otpError} = await supabase.auth.signInWithOtp({
        email: address,
        options: {
          shouldCreateUser: false,
          emailRedirectTo: `${window.location.origin}/auth/callback`,
        },
      });
      // Supabase can return one of these codes for an unregistered address.
      // Keep the response screen identical rather than confirming whether it exists.
      if (otpError && !['otp_disabled', 'user_not_found', 'signup_disabled'].includes(otpError.code ?? '')) {
        throw otpError;
      }
      setRequestedEmail(address);
      setCode(EMPTY_CODE);
      setCanResend(false);
      setCanResendAt(Date.now() + RESEND_DELAY_MS);
      setNotice(resend);
    } catch {
      setError('sendError');
    } finally {
      finish();
    }
  }

  async function verifyCode(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!requestedEmail || !VALID_CODE.test(token) || !start('verify')) return;
    try {
      const {data, error: otpError} = await supabase.auth.verifyOtp({
        email: requestedEmail,
        token,
        type: 'email',
      });
      if (otpError || !data.session) throw otpError ?? new Error('No session');
      router.push(takeReturnPath());
    } catch {
      setError('verifyError');
    } finally {
      finish();
    }
  }

  function changeEmail() {
    setRequestedEmail('');
    setCode(EMPTY_CODE);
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
          <Text as="h1" variant="header-1">{enteringCode ? labels.checkEmail : labels.welcome}</Text>
          <Text id={enteringCode ? 'auth-code-instructions' : undefined} variant="body-1" color="secondary"
            style={enteringCode ? {overflowWrap: 'anywhere'} : undefined}>
            {enteringCode ? <>{labels.sentTo} <strong>{requestedEmail}</strong>.</> : labels.signInHint}
          </Text>
        </div>

        {enteringCode ? (
          <form onSubmit={verifyCode}>
            <PinInput
              length={CODE_LENGTH}
              type="numeric"
              size="l"
              responsive
              otp
              autoFocus
              aria-label={labels.otp}
              aria-describedby="auth-code-instructions"
              value={code}
              onUpdate={(value) => {
                setCode(value);
                if (error === 'verifyError') setError(null);
              }}
              disabled={Boolean(pending)}
              validationState={error === 'verifyError' ? 'invalid' : undefined}
            />
            <Button size="l" type="submit" view="action" loading={pending === 'verify'}
              disabled={Boolean(pending) || !VALID_CODE.test(token)}>
              {labels.confirm}
            </Button>
            <Button size="m" type="button" view="flat-secondary" loading={pending === 'send'}
              disabled={Boolean(pending) || !canResend} onClick={() => void sendCode(requestedEmail, true)}>
              {labels.resend}
            </Button>
            <Button size="m" type="button" view="flat-secondary" disabled={Boolean(pending)} onClick={changeEmail}>
              {labels.changeEmail}
            </Button>
            {notice && <Text as="p" role="status" variant="body-2" color="secondary">{labels.resent}</Text>}
          </form>
        ) : (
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

            <Button type="button" size="m" view="flat-secondary" disabled={Boolean(pending)} onClick={() => {
              setError(null);
              setMode(mode === 'code' ? 'password' : 'code');
            }}>
              {mode === 'code' ? labels.usePassword : labels.useCode}
            </Button>
            <div className="signup">
              <Text variant="subheader-1">{labels.signUpHint}</Text>
              <Link className="link g-color-text_color_secondary" href="/auth/signup" onClick={rememberMcpConsent}>{labels.signUp}</Link>
            </div>
          </>
        )}

        {error && <Text as="p" role="alert" color="danger" variant="body-2" className="error-message">{labels[error]}</Text>}
      </Card>
    </div>
  );
}
