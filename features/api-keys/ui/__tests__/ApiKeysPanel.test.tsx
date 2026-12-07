import {render, screen, fireEvent, waitFor} from '@testing-library/react';
import {ThemeProvider} from '@gravity-ui/uikit';
import {ApiKeysPanel} from '../ApiKeysPanel';
import english from '../ApiKeysPanel.i18n/en.json';

jest.mock('@/app/contexts/I18nContext', () => ({
  useI18n: () => ({t: (key: keyof typeof english) => english[key] ?? key}),
}));
jest.mock('@/hooks/use-mobile', () => ({useIsMobile: () => false}));
jest.mock('@/lib/auth-fetch', () => ({authFetch: jest.fn()}));
jest.mock('@/app/contexts/AuthContext', () => ({useAuth: () => ({user: {id: 'test-owner'}})}));
beforeAll(() => {
  window.matchMedia = jest.fn().mockReturnValue({matches: false, addEventListener: jest.fn(), removeEventListener: jest.fn()});
});

it('keeps creating a Gareev key separate from importing an OpenAI password', async () => {
  const close = jest.fn();
  const create = jest.fn();
  const importKey = jest.fn().mockResolvedValue('saved');
  render(<ThemeProvider theme="light"><ApiKeysPanel apiKeys={[]} showCreateModal onShowCreateModalChange={close}
    newKeyName="Example" onCreateKey={create} onImportOpenAiKey={importKey} /></ThemeProvider>);
  fireEvent.click(screen.getByRole('button', {name: 'Create key'}));
  expect(create).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByText('Import OpenAI key'));
  const input = screen.getByLabelText('OpenAI API key');
  expect(input).toHaveAttribute('type', 'password');
  fireEvent.change(input, {target: {value: 'sk-proj-not-a-real-test-key'}});
  fireEvent.click(screen.getByRole('button', {name: 'Import key'}));
  await waitFor(() => expect(close).toHaveBeenCalledWith(false));
  expect(importKey).toHaveBeenCalledWith('sk-proj-not-a-real-test-key');
  expect(create).toHaveBeenCalledTimes(1);
  expect(screen.queryByDisplayValue('sk-proj-not-a-real-test-key')).not.toBeInTheDocument();
});

it('distinguishes an unverified key and exposes only its last four characters', () => {
  render(<ApiKeysPanel apiKeys={[]} openAiCredential={{suffix:'1234', updatedAt:'2026-12-07T12:00:00Z', verified:false, model:"gpt-5-mini", contextTokens:400000}} />);
  expect(screen.getByText('•••• 1234')).toBeInTheDocument();
  expect(screen.getByText(/OpenAI access could not be verified/)).toBeInTheDocument();
});
