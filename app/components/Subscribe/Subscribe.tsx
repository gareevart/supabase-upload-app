'use client';

import { useRef, useState } from 'react';
import { Button, Text, TextInput, useToaster } from '@gravity-ui/uikit';
import { useI18n } from '@/app/contexts/I18nContext';
import '../components.css';

const validationError = 'Bro, this is not an email address';
const requestError = 'Sorry bro, please try again.';

export const Subscribe = () => {
    const { add } = useToaster();
    const { language } = useI18n();
    const pending = useRef(false);
    const [email, setEmail] = useState('');
    const [error, setError] = useState('');
    const [isLoading, setIsLoading] = useState(false);

    const handleSubscribe = async () => {
        if (pending.current) return;
        const address = email.trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
            setError(validationError);
            return;
        }

        pending.current = true;
        setIsLoading(true);
        setError('');
        try {
            const response = await fetch('/api/newsletter', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: address, language }),
            });
            if (response.status === 400) {
                setError(validationError);
                return;
            }
            if (response.status !== 202) {
                setError(requestError);
                return;
            }
            setEmail('');
            add({
                name: 'subscribe-success',
                title: 'Success',
                content: 'Check your inbox to confirm',
                theme: 'success',
                autoHiding: 5000,
            });
        } catch {
            setError(requestError);
        } finally {
            pending.current = false;
            setIsLoading(false);
        }
    };

    return (
        <div className="group-container">
            <div className="subscribe__header">
                <Text className="subscribe__title" variant="header-1">Subscribe</Text>
                <Text variant="body-1">Exclusive, newsletter-only content once a month. No spam, no nonsense</Text>
            </div>
            <div className="subscribe-container">
                <TextInput
                    size="xl"
                    view="clear"
                    placeholder="mail@gareev.de"
                    hasClear
                    value={email}
                    autoComplete="email"
                    controlProps={{ 'aria-label': 'Email', inputMode: 'email' }}
                    disabled={isLoading}
                    onChange={(event) => { setEmail(event.target.value); setError(''); }}
                    validationState={error ? 'invalid' : undefined}
                    errorMessage={error}
                    onKeyDown={(event) => {
                        if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                            event.preventDefault();
                            void handleSubscribe();
                        }
                    }}
                    endContent={<Button size="l" view="action" type="button" onClick={handleSubscribe} loading={isLoading}>Subscribe</Button>}
                />
            </div>
        </div>
    );
};

export default Subscribe;
