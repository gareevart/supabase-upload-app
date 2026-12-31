'use client';

import {useEffect, useRef, useState} from 'react';
import {Button, Select, Text, TextInput} from '@gravity-ui/uikit';
import {useI18n} from '@/app/contexts/I18nContext';
import {supabase} from '@/lib/supabase';
import './TagSelector.css';

type Props = {
  value: string[];
  onUpdate: (tags: string[]) => void;
  disabled: boolean;
  onEditing: (editing: boolean) => void;
};

export default function TagSelector({value, onUpdate, disabled, onEditing}: Props) {
  const {t} = useI18n();
  const [tags, setTags] = useState<{id: string; name: string}[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [name, setName] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const addTag = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    void supabase
      .from('tags')
      .select('id, name')
      .order('name')
      .then((result) => {
        if (!active) return;
        if (result.error) setError('gallery.tags.error.load');
        else setTags(result.data);
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [attempt]);

  function edit(next: string | null) {
    setName(next);
    if (next === null) requestAnimationFrame(() => addTag.current?.focus());
    onEditing(next !== null);
    setError('');
  }

  async function create() {
    const trimmed = name?.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    try {
      let tag = tags.find((item) => item.name.toLowerCase() === trimmed.toLowerCase());
      if (!tag) {
        const result = await supabase
          .from('tags')
          .insert([{name: trimmed}])
          .select('id, name')
          .single();
        if (result.error) throw result.error;
        tag = result.data;
        setTags([...tags, tag].sort((a, b) => a.name.localeCompare(b.name)));
      }
      onUpdate([...new Set([...value, tag.id])]);
      edit(null);
    } catch {
      setError('gallery.tags.error.create');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="gallery-tags">
      <Text variant="subheader-2">{t('gallery.tags.title')}</Text>
      <Select
        size="l"
        multiple
        filterable
        hasClear
        width="max"
        aria-label={t('gallery.tags.title')}
        placeholder={t('gallery.tags.choose')}
        value={value}
        onUpdate={onUpdate}
        loading={loading}
        disabled={disabled || saving || loading}
        options={tags.map((tag) => ({value: tag.id, content: tag.name}))}
      />
      {error && (
        <Text role="alert" color="danger">
          {t(error)}
        </Text>
      )}
      {error === 'gallery.tags.error.load' ? (
        <Button size="l" view="outlined" disabled={disabled} onClick={() => setAttempt(attempt + 1)}>
          {t('gallery.retry')}
        </Button>
      ) : name === null ? (
        <Button ref={addTag} view="flat" size="l" disabled={disabled || loading} onClick={() => edit('')}>
          {t('gallery.tags.createNew')}
        </Button>
      ) : (
        <>
          <Text color="secondary">{t('gallery.tags.visibility')}</Text>
          <TextInput
            size="l"
            autoFocus
            value={name}
            onUpdate={setName}
            disabled={saving}
            controlProps={{maxLength: 50, 'aria-label': t('gallery.tags.placeholder')}}
            placeholder={t('gallery.tags.placeholder')}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void create();
              }
            }}
          />
          <div className="gallery-tags__actions">
            <Button size="l" view="outlined" disabled={!name.trim()} loading={saving} onClick={create}>
              {t('gallery.tags.create')}
            </Button>
            <Button size="l" view="flat" disabled={saving} onClick={() => edit(null)}>
              {t('gallery.tags.cancel')}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
