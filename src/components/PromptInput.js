import React, { useEffect, useMemo, useState } from 'react';
import { Box, Text, useInput } from 'ink';
import { TextInput } from '@inkjs/ui';
import { suggestCommands } from '../commands.js';
import { colors } from '../theme.js';

const h = React.createElement;

const MAX_VISIBLE = 6;
const LABEL_WIDTH = 20;

export default function PromptInput({
  inputKey,
  placeholder,
  onSubmit,
  onChange,
  isDisabled = false,
  t,
  onSuggestCountChange,
}) {
  // The value lives here as well as inside TextInput so completions can be
  // written back by remounting it with `defaultValue`.
  const [value, setValue] = useState('');
  const [selected, setSelected] = useState(0);
  const [completion, setCompletion] = useState({ key: 0, text: '' });

  useEffect(() => {
    setValue('');
    setSelected(0);
    setCompletion({ key: 0, text: '' });
  }, [inputKey]);

  const suggestions = useMemo(
    () => (isDisabled || !t ? [] : suggestCommands(value, t)),
    [value, t, isDisabled],
  );

  useEffect(() => {
    setSelected(0);
  }, [value]);

  const start =
    suggestions.length <= MAX_VISIBLE
      ? 0
      : Math.min(
          Math.max(0, selected - MAX_VISIBLE + 1),
          suggestions.length - MAX_VISIBLE,
        );
  const visible = suggestions.slice(start, start + MAX_VISIBLE);
  const suggestRows = suggestions.length > 0 ? visible.length + 1 : 0;

  // Let the chat view reclaim the rows the list occupies.
  useEffect(() => {
    onSuggestCountChange?.(suggestRows);
  }, [suggestRows, onSuggestCountChange]);

  const accept = item => {
    if (!item) return;
    setValue(item.completion);
    setSelected(0);
    setCompletion(previous => ({ key: previous.key + 1, text: item.completion }));
  };

  useInput(
    (input, key) => {
      if (suggestions.length === 0) return;

      if (key.upArrow) {
        setSelected(index => (index - 1 + suggestions.length) % suggestions.length);
        return;
      }

      if (key.downArrow) {
        setSelected(index => (index + 1) % suggestions.length);
        return;
      }

      if (key.tab) {
        accept(suggestions[Math.min(selected, suggestions.length - 1)]);
      }
    },
    { isActive: !isDisabled },
  );

  const inputBox = h(
    Box,
    {
      marginTop: 1,
      borderStyle: 'round',
      borderColor: suggestions.length > 0 ? colors.accent : colors.border,
      paddingX: 1,
    },
    h(
      Box,
      { flexDirection: 'row', gap: 1 },
      h(Text, { color: colors.accent, bold: true }, '❯'),
      h(
        Box,
        { flexGrow: 1, minWidth: 0 },
        h(TextInput, {
          key: `${inputKey}:${completion.key}`,
          defaultValue: completion.text,
          placeholder,
          onSubmit,
          onChange: next => {
            setValue(next);
            onChange?.(next);
          },
          isDisabled,
        }),
      ),
    ),
  );

  if (suggestions.length === 0) return inputBox;

  const hint =
    suggestions.length > visible.length
      ? t('input.completeHintMore', {
          hint: t('input.completeHint'),
          count: suggestions.length - visible.length,
        })
      : t('input.completeHint');

  return h(
    React.Fragment,
    null,
    inputBox,
    h(
      Box,
      { flexDirection: 'column', paddingX: 1, marginTop: 0 },
      ...visible.map((item, index) => {
        const active = start + index === selected;

        return h(
          Box,
          { key: item.id, flexDirection: 'row' },
          h(
            Box,
            { width: 2, flexShrink: 0 },
            h(Text, { color: colors.accent }, active ? '›' : ' '),
          ),
          h(
            Box,
            { width: LABEL_WIDTH, flexShrink: 0 },
            h(
              Text,
              {
                color: active ? colors.accentSoft : colors.muted,
                bold: active,
                wrap: 'truncate',
              },
              item.label,
            ),
          ),
          h(
            Box,
            { flexGrow: 1, minWidth: 0 },
            h(Text, { color: colors.faint, wrap: 'truncate' }, item.detail ?? ''),
          ),
        );
      }),
      h(
        Box,
        { paddingLeft: 2 },
        h(Text, { color: colors.faint, wrap: 'truncate' }, hint),
      ),
    ),
  );
}
