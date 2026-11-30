import {ThemeProvider} from '@gravity-ui/uikit';
import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import Login from '../page';
import {supabase} from '@/lib/supabase';

const mockPush = jest.fn();

jest.mock('next/navigation', () => ({useRouter: () => ({push: mockPush})}));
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

async function openCodeStep() {
  render(<ThemeProvider theme="light"><Login /></ThemeProvider>);
  fireEvent.change(screen.getByRole('textbox', {name: 'Email'}), {target: {value: 'designer@example.com'}});
  fireEvent.click(screen.getByRole('button', {name: 'Send code'}));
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
  send.mockResolvedValue({data: {user: null, session: null}, error: null});
});

it('requests email sign-in without creating an account', async () => {
  await openCodeStep();
  expect(send).toHaveBeenCalledWith({
    email: 'designer@example.com',
    options: {shouldCreateUser: false, emailRedirectTo: window.location.origin + '/auth/callback'},
  });
  expect(screen.getByRole('button', {name: 'Confirm code'})).toBeDisabled();
  expect(screen.getByRole('button', {name: 'Resend code'})).toBeDisabled();
});

it('accepts a pasted six-digit code with a leading zero and restores the original page', async () => {
  verify.mockResolvedValue({data: {session: {access_token: 'mock-session'}}, error: null} as Awaited<ReturnType<typeof verify>>);
  sessionStorage.setItem('returnUrl', '/projects/uploader');
  await openCodeStep();
  pasteCode('012345');
  fireEvent.click(screen.getByRole('button', {name: 'Confirm code'}));
  await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/projects/uploader'));
  expect(verify).toHaveBeenCalledWith({email: 'designer@example.com', token: '012345', type: 'email'});
  expect(sessionStorage.getItem('returnUrl')).toBeNull();
});

it('shows a retryable error and does not navigate when the code has expired', async () => {
  verify.mockResolvedValue({data: {user: null, session: null}, error: {code: 'otp_expired'}} as Awaited<ReturnType<typeof verify>>);
  await openCodeStep();
  pasteCode('123456');
  fireEvent.click(screen.getByRole('button', {name: 'Confirm code'}));
  expect(await screen.findByRole('alert')).toHaveTextContent(/invalid or has expired/);
  expect(mockPush).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', {name: 'Change email'}));
  expect(screen.getByRole('textbox', {name: 'Email'})).toHaveValue('designer@example.com');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('does not reveal that the entered email is unregistered', async () => {
  send.mockResolvedValue({data: {user: null, session: null}, error: {code: 'otp_disabled'}} as Awaited<ReturnType<typeof send>>);
  await openCodeStep();
  expect(screen.getByText(/If an account exists/)).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('still offers Google and password sign-in', () => {
  render(<ThemeProvider theme="light"><Login /></ThemeProvider>);
  expect(screen.getByRole('button', {name: 'Login with Google'})).toBeEnabled();
  fireEvent.click(screen.getByRole('button', {name: 'Sign in with a password'}));
  expect(screen.getByLabelText('Password')).toBeInTheDocument();
  expect(screen.getByRole('link', {name: 'Forgot your password?'})).toBeInTheDocument();
});
