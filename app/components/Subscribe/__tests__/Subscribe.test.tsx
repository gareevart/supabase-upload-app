import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import Subscribe from '../Subscribe';

jest.mock('@/app/contexts/I18nContext', () => ({useI18n: () => ({language: 'ru'})}));
jest.mock('@gravity-ui/uikit', () => ({
    Text: ({as: Tag = 'span', children, ...rest}: any) => {
        const {variant, color, ...props} = rest;
        return <Tag {...props}>{children}</Tag>;
    },
    TextInput: ({id, controlRef, type, value, autoComplete, disabled, onUpdate, controlProps, error}: any) =>
        <><input id={id} ref={controlRef} type={type} value={value} autoComplete={autoComplete}
            disabled={disabled} onChange={event => onUpdate(event.target.value)} {...controlProps} />{error}</>,
    Button: ({type, loading, children}: any) => <button type={type} disabled={loading}>{children}</button>,
}));

const originalFetch = global.fetch;
afterEach(() => { global.fetch = originalFetch; });

test('labels the email field, focuses an empty field and exposes the error', () => {
    global.fetch = jest.fn();
    render(<Subscribe />);
    const input = screen.getByLabelText('Email');
    expect(input).toHaveAttribute('type', 'email');
    expect(input).toHaveAttribute('autocomplete', 'email');
    fireEvent.click(screen.getByRole('button', {name: 'Подписаться'}));
    expect(screen.getByText('Введите email.')).toBeInTheDocument();
    expect(input).toHaveFocus();
    expect(global.fetch).not.toHaveBeenCalled();
});

test('keeps the pending confirmation message visible and suppresses duplicate requests', async () => {
    let complete!: (value: {status: number}) => void;
    global.fetch = jest.fn(() => new Promise(resolve => { complete = resolve; })) as unknown as typeof fetch;
    render(<Subscribe />);
    const input = screen.getByLabelText('Email');
    fireEvent.change(input, {target: {value: 'reader@example.net'}});
    const form = input.closest('form')!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    complete({status: 202});
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Проверьте почту.'));
    expect(input).toHaveValue('');
});
