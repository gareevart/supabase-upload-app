import {ThemeProvider} from '@gravity-ui/uikit';
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import Login from '../page';
import SignUp from '../signup/page';
import {supabase} from '@/lib/supabase';

const mockPush = jest.fn();
const mockReplace = jest.fn();

jest.mock('next/navigation', () => ({useRouter: () => ({push: mockPush, replace: mockReplace})}));
jest.mock('@/shared/ui', () => ({BrandLockup: () => null}));
jest.mock('@/app/contexts/I18nContext', () => ({useI18n: () => ({language: 'en', t: (key: string) => key})}));
jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      signInWithOtp: jest.fn(),
      verifyOtp: jest.fn(),
      signInWithOAuth: jest.fn(),
      signInWithPassword: jest.fn(),
    },
  },
}));

const send = jest.mocked(supabase.auth.signInWithOtp);
const verify = jest.mocked(supabase.auth.verifyOtp);

function requestCode(Page = Login) {
  render(<ThemeProvider theme="light"><Page /></ThemeProvider>);
  fireEvent.change(screen.getByRole('textbox', {name: 'Email'}), {target: {value: 'designer@example.com'}});
  fireEvent.click(screen.getByRole('button', {name: 'Send code'}));
}

async function openCodeStep(Page = Login) {
  requestCode(Page);
  await screen.findByRole('heading', {name: 'Check your email'});
}

function pasteCode(value: string) {
  const fields = screen.getAllByRole('textbox');
  expect(fields).toHaveLength(6);
  expect(fields[0]).toHaveAttribute('autocomplete', 'one-time-code');
  // PinInput handles the native input event after the browser inserts pasted text.
  fireEvent.change(fields[0], {target: {value}});
}

beforeEach(() => {
  jest.resetAllMocks();
  sessionStorage.clear();
  verify.mockResolvedValue({data: {session: {access_token: 'mock-session'}}, error: null} as Awaited<ReturnType<typeof verify>>);
  send.mockResolvedValue({data: {user: null, session: null}, error: null});
});

it.each([Login, SignUp])('allows new accounts from %p without a password', async (Page) => {
  await openCodeStep(Page);
  expect(send).toHaveBeenCalledWith({
    email: 'designer@example.com',
    options: {shouldCreateUser: true, emailRedirectTo: window.location.origin + '/auth/callback'},
  });
  expect(screen.getByRole('button', {name: 'Resend code'})).toBeDisabled();
  expect(verify).not.toHaveBeenCalled();
});

it('signs up with email alone and verifies automatically after the last digit', async () => {
  render(<ThemeProvider theme="light"><SignUp /></ThemeProvider>);
  expect(screen.queryByLabelText(/password/i)).not.toBeInTheDocument();
  expect(screen.queryByRole('button', {name: /password/i})).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole('textbox', {name: 'Email'}), {target: {value: 'new@example.com'}});
  fireEvent.click(screen.getByRole('button', {name: 'Send code'}));
  const fields = await screen.findAllByRole('textbox', {name: /Six-digit code/});
  expect(fields).toHaveLength(6);
  for (let i = 0; i < 5; i++) {
    fireEvent.change(fields[i], {target: {value: String(i)}});
  }
  expect(verify).not.toHaveBeenCalled();
  fireEvent.change(fields[5], {target: {value: '5'}});
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/auth/profile'));
  expect(verify).toHaveBeenCalledTimes(1);
  expect(verify).toHaveBeenCalledWith({email: 'new@example.com', token: '012345', type: 'email'});
  expect(supabase.auth.signInWithPassword).not.toHaveBeenCalled();
});

it('accepts a pasted code with a leading zero and restores the original page', async () => {
  sessionStorage.setItem('returnUrl', '/projects/uploader');
  await openCodeStep();
  pasteCode('012345');
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/projects/uploader'));
  expect(verify).toHaveBeenCalledTimes(1);
  expect(verify).toHaveBeenCalledWith({email: 'designer@example.com', token: '012345', type: 'email'});
  expect(sessionStorage.getItem('returnUrl')).toBeNull();
});

it('clears the expired code and lets the user try again', async () => {
  verify.mockResolvedValueOnce({data: {user: null, session: null}, error: {code: 'otp_expired'}} as Awaited<ReturnType<typeof verify>>);
  await openCodeStep(SignUp);
  pasteCode('123456');
  expect(await screen.findByRole('alert')).toHaveTextContent(/invalid or has expired/);
  expect(mockReplace).not.toHaveBeenCalled();
  const fields = screen.getAllByRole('textbox');
  expect(fields[0]).toHaveFocus();
  fields.forEach((field) => expect(field).toHaveValue(''));
  pasteCode('654321');
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/auth/profile'));
  expect(verify).toHaveBeenCalledTimes(2);
});

it('stays on the code step when verification returns no session', async () => {
  verify.mockResolvedValueOnce({data: {user: null, session: null}, error: null});
  await openCodeStep(SignUp);
  pasteCode('123456');
  await screen.findByRole('alert');
  expect(mockReplace).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', {name: 'Change email'}));
  expect(screen.getByRole('textbox', {name: 'Email'})).toHaveValue('designer@example.com');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it.each(['otp_disabled', 'user_not_found', 'signup_disabled', 'over_email_send_rate_limit'])(
  'reports %s without exposing the account status or pretending to send email',
  async (code) => {
    send.mockResolvedValueOnce({data: {user: null, session: null}, error: {code}} as Awaited<ReturnType<typeof send>>);
    requestCode(SignUp);
    expect(await screen.findByRole('alert')).toHaveTextContent(/Could not send a code/);
    expect(screen.queryByRole('heading', {name: 'Check your email'})).not.toBeInTheDocument();
    expect(screen.getByRole('button', {name: 'Send code'})).toBeEnabled();
  },
);

it('resends after the cooldown and resets the partially filled code', async () => {
  jest.useFakeTimers();
  try {
    await openCodeStep(SignUp);
    pasteCode('123');
    act(() => jest.advanceTimersByTime(60_000));
    fireEvent.click(screen.getByRole('button', {name: 'Resend code'}));
    expect(await screen.findByRole('status')).toHaveTextContent('We sent a new code.');
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
    expect(screen.getAllByRole('textbox')[0]).toHaveValue('');
    expect(screen.getByRole('button', {name: 'Resend code'})).toBeDisabled();
  } finally {
    jest.useRealTimers();
  }
});

it('still offers Google and password sign-in', () => {
  render(<ThemeProvider theme="light"><Login /></ThemeProvider>);
  expect(screen.getByRole('button', {name: 'Login with Google'})).toBeEnabled();
  fireEvent.click(screen.getByRole('button', {name: 'Sign in with a password'}));
  expect(screen.getByLabelText('Password')).toBeInTheDocument();
  expect(screen.getByRole('link', {name: 'Forgot your password?'})).toBeInTheDocument();
});
