"use client";

import { ReactNode, useEffect, useMemo, useState } from 'react';
import { Provider, ToasterProvider, ToasterComponent, Toaster } from '@gravity-ui/uikit';
import { useI18n } from '../contexts/I18nContext';

interface ThemeWrapperProps {
  children: ReactNode;
  theme: "light" | "dark";
}

export default function ThemeWrapper({ children, theme }: ThemeWrapperProps) {
  const { language } = useI18n();
  const toaster = useMemo(() => new Toaster(), []);
  
  // Make toaster globally available
  useEffect(() => {
    (window as any).toaster = toaster;
    return () => {
      delete (window as any).toaster;
    };
  }, [toaster]);
  
  // Add state to track if component is mounted (client-side)
  const [mounted, setMounted] = useState(false);
  
  // Only show UI after first client-side render to avoid hydration mismatch
  useEffect(() => {
    setMounted(true);
  }, []);
  
  return (
    <Provider theme={theme} lang={language} rootClassName="app-canvas">
      <ToasterProvider toaster={toaster}>
        <ToasterComponent />
        {mounted ? children : null}
      </ToasterProvider>
    </Provider>
  );
}
