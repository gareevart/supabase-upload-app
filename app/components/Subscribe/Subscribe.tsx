'use client';

import { type FormEvent, useId, useRef, useState } from 'react';
import { Button, Text, TextInput } from '@gravity-ui/uikit';
import { useI18n } from '@/app/contexts/I18nContext';
import '../components.css';

const copy = {
    en: {
        title: 'Subscribe',
        description: 'Get newsletter-only content by email about once a month. Unsubscribe at any time.',
        email: 'Email',
        empty: 'Enter your email address.',
        invalid: 'Enter a valid email address.',
        unavailable: 'Could not submit your request. Try again later.',
        checkInbox: 'Check your inbox. If confirmation is needed, we’ll send you a link.',
    },
    ru: {
        title: 'Подписаться',
        description: 'Примерно раз в месяц присылаю материалы, которых нет в блоге. Отписаться можно в любой момент.',
        email: 'Email',
        empty: 'Введите email.',
        invalid: 'Проверьте формат email.',
        unavailable: 'Не удалось отправить запрос. Попробуйте позже.',
        checkInbox: 'Проверьте почту. Если нужно подтвердить подписку, мы пришлём ссылку.',
    },
};

export const Subscribe = () => {
    const { language } = useI18n();
    const labels = copy[language];
    const id = useId();
    const field = useRef<HTMLInputElement>(null);
    const pending = useRef(false);
    const [email, setEmail] = useState('');
    const [error, setError] = useState<'empty' | 'invalid' | 'unavailable' | null>(null);
    const [loading, setLoading] = useState(false);
    const [accepted, setAccepted] = useState(false);

    const submit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (pending.current) return;
        const address = email.trim();
        setAccepted(false);
        if (!address) {
            setError('empty');
            field.current?.focus();
            return;
        }

        pending.current = true;
        setLoading(true);
        setError(null);
        try {
            const response = await fetch('/api/newsletter', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({email: address, language}),
            });
            if (response.status === 400) {
                setError('invalid');
                return;
            }
            if (response.status !== 202) throw new Error('Newsletter unavailable');
            setEmail('');
            setAccepted(true);
        } catch {
            setError('unavailable');
        } finally {
            pending.current = false;
            setLoading(false);
        }
    };

    return (
        <section className="group-container" aria-labelledby={id + '-title'}>
            <div className="subscribe__header">
                <Text as="h2" id={id + '-title'} className="subscribe__title" variant="header-1">{labels.title}</Text>
                <Text variant="body-1">{labels.description}</Text>
            </div>
            <form className="subscribe-container" onSubmit={submit} noValidate>
                <label htmlFor={id}>{labels.email}</label>
                <div className="subscribe__controls">
                    <TextInput id={id} controlRef={field} size="l" type="email" autoComplete="email"
                        placeholder="you@example.com" value={email} disabled={loading}
                        controlProps={{name: 'email', inputMode: 'email', required: true}}
                        onUpdate={(value) => {setEmail(value); setError(null); setAccepted(false);}}
                        error={error === 'invalid' || error === 'empty' ? labels[error] : undefined} />
                    <Button size="l" view="action" type="submit" loading={loading}>{labels.title}</Button>
                </div>
                {error === 'unavailable' && <Text color="danger" role="alert">{labels.unavailable}</Text>}
                <div role="status">{accepted ? labels.checkInbox : null}</div>
            </form>
        </section>
    );
};

export default Subscribe;
