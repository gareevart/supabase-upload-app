import { useEffect, useRef, useState } from 'react';
import { useToaster } from '@gravity-ui/uikit';
import { useI18n } from '@/app/contexts/I18nContext';
import type { Subscription } from '../types';

export const useSubscription = (userId: string | undefined, userEmail: string | undefined, mounted: boolean) => {
    const [subscription, setSubscription] = useState<Subscription | null>(null);
    const [isSubscriptionLoading, setIsSubscriptionLoading] = useState(true);
    const { add } = useToaster();
    const { language } = useI18n();
    const account = userId && userEmail ? userId + ':' + userEmail : null;
    const current = useRef(account);
    current.current = account;
    const operation = useRef<string | null>(null);

    useEffect(() => {
        const controller = new AbortController();
        setSubscription(null);
        if (!mounted || !userId || !userEmail) {
            setIsSubscriptionLoading(false);
            return;
        }

        const load = async () => {
            setIsSubscriptionLoading(true);
            try {
                const response = await fetch('/api/newsletter/profile', { signal: controller.signal });
                if (!response.ok) throw new Error('Could not load newsletter status');
                const data = await response.json();
                if (!controller.signal.aborted && !operation.current) {
                    setSubscription({ mail: userEmail, subscribe_status: data.subscribed === true });
                }
            } catch {
                // Keep the control unavailable when the status could not be loaded.
            } finally {
                if (!controller.signal.aborted && !operation.current) setIsSubscriptionLoading(false);
            }
        };
        void load();
        const refresh = () => {
            if (document.visibilityState === 'visible' && !operation.current) void load();
        };
        document.addEventListener('visibilitychange', refresh);
        return () => {
            controller.abort();
            document.removeEventListener('visibilitychange', refresh);
            operation.current = null;
        };
    }, [mounted, userId, userEmail]);

    const setEmailNewsletterEnabled = async (enabled: boolean) => {
        if (!account || !userEmail || !subscription || operation.current || subscription.subscribe_status === enabled) return;
        operation.current = account;
        setIsSubscriptionLoading(true);
        const ru = language === 'ru';
        try {
            const response = await fetch('/api/newsletter/profile', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({enabled, language}),
            });
            if (!response.ok) throw new Error('Could not update newsletter status');
            if (current.current !== account) return;
            if (!enabled) setSubscription({mail: userEmail, subscribe_status: false});
            add({
                name: 'newsletter-updated',
                title: enabled ? (ru ? 'Проверьте почту' : 'Check your inbox') : (ru ? 'Вы отписались' : 'Unsubscribed'),
                content: enabled ? (ru ? 'Подтвердите подписку по ссылке в письме.' : 'Confirm your subscription using the link in the email.') : undefined,
                theme: 'success',
                autoHiding: 8000,
            });
        } catch {
            if (current.current === account) add({
                name: 'newsletter-error',
                title: ru ? 'Не удалось обновить подписку' : 'Could not update subscription',
                theme: 'danger',
                autoHiding: 5000,
            });
        } finally {
            if (operation.current === account) operation.current = null;
            if (current.current === account) setIsSubscriptionLoading(false);
        }
    };

    return { subscription, isSubscriptionLoading: isSubscriptionLoading || (Boolean(account) && !subscription), setEmailNewsletterEnabled };
};
