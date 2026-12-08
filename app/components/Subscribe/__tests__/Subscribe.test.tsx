import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import Subscribe from '../Subscribe';

const mockAdd = jest.fn();
jest.mock('@/app/contexts/I18nContext', () => ({ useI18n: () => ({ language: 'ru' }) }));
jest.mock('@gravity-ui/uikit', () => ({
    Text: ({ children }: any) => <span>{children}</span>,
    TextInput: ({ placeholder, value, onChange, error, onKeyDown, endContent, disabled, autoComplete, controlProps }: any) =>
        <div data-testid="input-with-action">
            <input placeholder={placeholder} value={value} onChange={onChange} onKeyDown={onKeyDown}
                disabled={disabled} autoComplete={autoComplete} {...controlProps} />
            {endContent}{error}
        </div>,
    Button: ({ onClick, loading, children }: any) => <button onClick={onClick} disabled={loading}>{children}</button>,
    useToaster: () => ({ add: mockAdd }),
}));

const originalFetch = global.fetch;
afterEach(() => {
    global.fetch = originalFetch;
    mockAdd.mockClear();
});

test.each(['', 'not-an-email'])('keeps the original inline action and validation text for %j', (email) => {
    global.fetch = jest.fn();
    render(<Subscribe />);
    const input = screen.getByPlaceholderText('mail@gareev.de');
    expect(screen.getByRole('textbox', { name: 'Email' })).toBe(input);
    expect(input).toHaveAttribute('autocomplete', 'email');
    const button = screen.getByRole('button', { name: 'Subscribe' });
    expect(screen.getByTestId('input-with-action')).toContainElement(button);
    expect(screen.getByText('Exclusive, newsletter-only content once a month. No spam, no nonsense')).toBeVisible();
    fireEvent.change(input, { target: { value: email } });
    fireEvent.click(button);
    expect(screen.getByText('Bro, this is not an email address')).toBeVisible();
    expect(global.fetch).not.toHaveBeenCalled();
});

test('keeps the original success toast and submits to the consent endpoint only once', async () => {
    let complete!: (value: {status: number}) => void;
    global.fetch = jest.fn(() => new Promise(resolve => { complete = resolve; })) as unknown as typeof fetch;
    render(<Subscribe />);
    const input = screen.getByPlaceholderText('mail@gareev.de');
    fireEvent.change(input, { target: { value: ' reader@example.net ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(global.fetch).toHaveBeenCalledWith('/api/newsletter', expect.objectContaining({
        method: 'POST', body: JSON.stringify({email: 'reader@example.net', language: 'ru'}),
    }));
    complete({status: 202});
    await waitFor(() => expect(mockAdd).toHaveBeenCalledWith(expect.objectContaining({content: 'Check your inbox to confirm'})));
    expect(input).toHaveValue('');
});

test.each([[400, 'Bro, this is not an email address'], [503, 'Sorry bro, please try again.']])(
    'keeps the original error for server status %s',
    async (status, message) => {
        global.fetch = jest.fn().mockResolvedValue({ status });
        render(<Subscribe />);
        fireEvent.change(screen.getByPlaceholderText('mail@gareev.de'), { target: { value: 'reader@example.net' } });
        fireEvent.click(screen.getByRole('button', { name: 'Subscribe' }));
        expect(await screen.findByText(message)).toBeVisible();
        expect(mockAdd).not.toHaveBeenCalled();
        expect(screen.getByRole('textbox', { name: 'Email' })).toHaveValue('reader@example.net');
    },
);
