'use client';

import {useEffect, useState} from 'react';
import {Text} from '@gravity-ui/uikit';
import {useI18n} from '@/app/contexts/I18nContext';
import {remainingCents, type ServerBudgetInfo} from '@/lib/workspace-runtime/budget';
import {translatePlayground, type MessageKey} from './messages';

type Overview = {
  status: 'running' | 'stopped' | 'unknown';
  budget: ServerBudgetInfo | null;
};

const unknown: Overview = {status: 'unknown', budget: null};

function parseOverview(data: {status?: string; budget?: ServerBudgetInfo}): Overview {
  const {status, budget} = data;
  const valid = budget && Number.isSafeInteger(budget.limitCents) && budget.limitCents > 0 &&
    (budget.spentCents === null || (Number.isSafeInteger(budget.spentCents) && budget.spentCents >= 0)) &&
    typeof budget.reached === 'boolean';
  return {
    status: status === 'running' ? 'running' : status === 'stopped' || status === 'suspended' ? 'stopped' : 'unknown',
    budget: valid ? budget : null,
  };
}

// Reading the metadata does not wake the server. Don't poll a hidden tab,
// and never turn a missing or failed measurement into a full budget.
export function useServerOverview(active: boolean, refreshKey?: number | string) {
  const [overview, setOverview] = useState<Overview>();
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    let pending = false;
    async function update() {
      if (pending || document.hidden || controller.signal.aborted) return;
      pending = true;
      try {
        const response = await fetch('/api/workspace-linux/sprites', {
          credentials: 'same-origin', mode: 'same-origin', cache: 'no-store',
          signal: controller.signal, redirect: 'error',
        });
        const value = response.ok ? parseOverview(await response.json()) : unknown;
        if (!controller.signal.aborted) setOverview(value);
      } catch {
        if (!controller.signal.aborted) setOverview(unknown);
      } finally { pending = false; }
    }
    void update();
    const timer = window.setInterval(update, 120_000);
    document.addEventListener('visibilitychange', update);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, [active, refreshKey]);
  return overview;
}

type LabelProps = {
  budget?: ServerBudgetInfo | null;
  msg: (key: MessageKey, params?: Record<string, string | number>) => string;
  compact?: boolean;
};

export function BudgetLabel({budget, msg, compact}: LabelProps) {
  if (budget === undefined) return null;
  const left = budget && remainingCents(budget);
  const low = !!budget && left !== null && left <= budget.limitCents / 5;
  const params = {left: ((left ?? 0) / 100).toFixed(2), total: ((budget?.limitCents ?? 0) / 100).toFixed(2)};
  const key = left === null ? 'serverBudgetUnknown' : left === 0 ? 'serverBudgetEmpty'
    : low ? 'serverBudgetLow' : compact ? 'serverBudgetShort' : 'serverBudgetLeft';
  return <Text variant="caption-2" color={left === 0 ? 'danger' : low ? 'warning' : 'secondary'}
    role={low ? 'alert' : 'status'} title={msg('serverBudgetHint')}>
    {msg(key, params)}
  </Text>;
}

export function ServerBudget({active = true, compact, refreshKey}: {
  active?: boolean; compact?: boolean; refreshKey?: number | string;
}) {
  const {t} = useI18n();
  const overview = useServerOverview(active, refreshKey);
  if (!active) return null;
  return <BudgetLabel msg={(key, params) => translatePlayground(t, key, params)}
    budget={overview?.budget} compact={compact} />;
}
