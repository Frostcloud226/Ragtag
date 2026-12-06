import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Box, Text, useInput } from 'ink';
import { TextInput } from '@inkjs/ui';
import { suggestCommands } from '../commands.js';
import type { TranslateFn } from '../i18n/index.js';
import { colors } from '../theme.js';
import { asRecord } from '../types.js';

const h = React.createElement;

const MAX_VISIBLE = 6;
const LABEL_WIDTH = 20;

interface CommandSuggestion {
  id: string;
  label: string;
  detail: string;
  completion: string;
}

/** Read the suggestions the (still JavaScript) command module returns. */
function toSuggestions(items: unknown[]): CommandSuggestion[] {
  return items.flatMap(item => {
    const record = asRecord(item);
    if (!record) return [];
    if (typeof record.id !== 'string' || typeof record.completion !== 'string') return [];

    return [
      {
        id: record.id,
        label: typeof record.label === 'string' ? record.label : '',
        detail: typeof record.detail === 'string' ? record.detail : '',
        completion: record.completion,
      },
    ];
  });
}

// Rendered before the text input so its input listener is registered first.
// @inkjs/ui inserts ctrl+d as the letter "d"; flagging the press here lets the
// prompt drop that insertion and keep the text the user actually typed.
interface ExitKeyGuardProps {
  isActive: boolean;
  onCtrlD: () => void;
}

function ExitKeyGuard({ isActive, onCtrlD }: ExitKeyGuardProps) {
  useInput(
    (input, key) => {
      if (key.ctrl && input === 'd') onCtrlD();
    },
    { isActive },
  );

  return null;
}

interface PromptInputProps {
  inputKey: number;
  placeholder?: string;
  onSubmit: (value: string) => void;
  onChange?: (value: string) => void;
  isDisabled?: boolean;
  t: TranslateFn;
  onSuggestCountChange?: (count: number) => void;
}

export default function PromptInput({
  inputKey,
  placeholder,
  onSubmit,
  onChange,
  isDisabled = false,
  t,
  onSuggestCountChange,
}: PromptInputProps) {
  // The value lives here as well as inside TextInput so completions can be
  // written back by remounting it with `defaultValue`.
  const [value, setValue] = useState('');
  const [selected, setSelected] = useState(0);
  const [completion, setCompletion] = useState({ key: 0, text: '' });
  const ctrlDRef = useRef(false);

  useEffect(() => {
    setValue('');
    setSelected(0);
    setCompletion({ key: 0, text: '' });
  }, [inputKey]);

  const armCtrlD = () => {
    ctrlDRef.current = true;
    // Fallback in case the insertion never reaches onChange (for example when
    // the input is remounted in the same tick).
    setTimeout(() => {
      ctrlDRef.current = false;
    }, 0);
  };

  const suggestions = useMemo<CommandSuggestion[]>(
    () => (isDisabled || !t ? [] : toSuggestions(suggestCommands(value, t))),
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

  const accept = (item: CommandSuggestion | undefined) => {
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
            if (ctrlDRef.current) {
              ctrlDRef.current = false;
              // Undo the literal "d" @inkjs/ui inserted for ctrl+d.
              setCompletion(previous => ({ key: previous.key + 1, text: value }));
              return;
            }

            setValue(next);
            onChange?.(next);
          },
          isDisabled,
        }),
      ),
    ),
  );

  const keyGuard = h(ExitKeyGuard, { isActive: !isDisabled, onCtrlD: armCtrlD });

  if (suggestions.length === 0) {
    return h(React.Fragment, null, keyGuard, inputBox);
  }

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
    keyGuard,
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
