import React, { useEffect, useRef, useState } from 'react';
import { Box, Text, useInput } from 'ink';
import { TextInput } from '@inkjs/ui';
import { colors } from '../theme.js';
import { panelLines } from './content.js';
import Panel, { panelMetrics } from './Panel.js';

const h = React.createElement;

/**
 * Interactive settings panel. Enter edits the selected setting (or cycles a
 * choice), ←/→ cycles values, and text rows open an inline editor.
 */
export default function SettingsPanel({
  columns,
  rows,
  title,
  footer,
  initialSelectedId = null,
  labelWidth = 18,
  groups,
  infoSections,
  savedText,
  saveFailedText,
  notice = null,
  onChange,
  onClose,
}) {
  const items = groups.flatMap(group => group.items);

  const [selectedId, setSelectedId] = useState(
    initialSelectedId ?? items[0]?.id ?? null,
  );
  const [editingId, setEditingId] = useState(null);
  const [draft, setDraft] = useState('');
  const [status, setStatus] = useState(null);
  const [offset, setOffset] = useState(0);
  const statusTimer = useRef(null);

  useEffect(
    () => () => {
      clearTimeout(statusTimer.current);
    },
    [],
  );

  const selectedIndex = Math.max(
    0,
    items.findIndex(item => item.id === selectedId),
  );
  const selected = items[selectedIndex] ?? null;
  const itemIds = items.map(item => item.id).join('\u0000');

  useEffect(() => {
    if (!items.some(item => item.id === selectedId)) {
      setSelectedId(items[0]?.id ?? null);
    }
  }, [itemIds]);

  const flash = kind => {
    setStatus({ kind });
    clearTimeout(statusTimer.current);
    statusTimer.current = setTimeout(() => setStatus(null), 1800);
  };

  const apply = (id, value) => {
    const result = onChange(id, value);

    if (result?.deferred) {
      return false;
    }

    flash(result?.ok === false ? 'error' : 'saved');
    return result?.ok !== false;
  };

  const cycle = (item, direction) => {
    const options = item.options ?? [];
    if (options.length === 0) return;

    const index = Math.max(
      0,
      options.findIndex(option => option.value === item.rawValue),
    );
    const next = options[(index + direction + options.length) % options.length];

    if (next.value !== item.rawValue) {
      apply(item.id, next.value);
    }
  };

  const activate = item => {
    if (!item) return;

    if (item.type === 'cycle') {
      cycle(item, 1);
      return;
    }

    if (item.type === 'text') {
      setDraft(item.editValue ?? '');
      setEditingId(item.id);
      setStatus(null);
      return;
    }

    apply(item.id);
  };

  useInput(
    (input, key) => {
      if (key.escape || input === 'q') {
        onClose();
        return;
      }

      if (key.upArrow || input === 'k') {
        setSelectedId(items[(selectedIndex - 1 + items.length) % items.length].id);
        return;
      }

      if (key.downArrow || input === 'j') {
        setSelectedId(items[(selectedIndex + 1) % items.length].id);
        return;
      }

      if (key.leftArrow && selected?.type === 'cycle') {
        cycle(selected, -1);
        return;
      }

      if (key.rightArrow && selected?.type === 'cycle') {
        cycle(selected, 1);
        return;
      }

      if (key.return) {
        activate(selected);
      }
    },
    { isActive: editingId === null },
  );

  useInput(
    (input, key) => {
      if (key.escape) {
        setEditingId(null);
        setDraft('');
      }
    },
    { isActive: editingId !== null },
  );

  const submitText = () => {
    const value = draft.trim();
    if (apply(editingId, value)) {
      setEditingId(null);
      setDraft('');
    }
  };

  const displayGroups = groups.map(group => ({
    heading: group.heading,
    rows: group.items.flatMap(item => {
      if (editingId !== item.id) {
        return [item];
      }

      return [
        item,
        {
          kind: 'custom',
          key: `editor-${item.id}`,
          render: () =>
            h(
              Box,
              { height: 1 },
              h(Text, { color: colors.faint }, '  ↳ '),
              h(
                Box,
                { width: 0, flexGrow: 1, flexShrink: 1 },
                h(TextInput, {
                  defaultValue: draft,
                  onChange: setDraft,
                  onSubmit: submitText,
                  placeholder: selected?.placeholder ?? '',
                }),
              ),
            ),
        },
      ];
    }),
  }));

  const sections = [...displayGroups, ...infoSections];
  const lines = panelLines(sections);
  const { viewport, maxOffset } = panelMetrics(rows, lines.length);
  const selectedLine = lines.findIndex(line => line.id === selectedId);
  const focusLine = editingId === null ? selectedLine : selectedLine + 1;

  useEffect(() => {
    if (focusLine < 0) return;

    setOffset(previous => {
      let next = Math.min(previous, maxOffset);

      if (focusLine < next) {
        next = focusLine;
      } else if (focusLine >= next + viewport) {
        next = focusLine - viewport + 1;
      }

      return Math.max(0, Math.min(next, maxOffset));
    });
  }, [focusLine, viewport, maxOffset]);

  const subtitle =
    editingId === null
      ? (selected?.description ?? '')
      : (selected?.editHint ?? '');
  const panelFooter =
    editingId === null ? footer : (selected?.editFooter ?? footer);
  const panelStatus = status
    ? {
        kind: status.kind,
        text: status.kind === 'error' ? saveFailedText : savedText,
      }
    : null;

  return h(Panel, {
    columns,
    rows,
    title,
    subtitle,
    lines,
    footer: panelFooter,
    labelWidth,
    offset,
    selectedId,
    status: panelStatus,
    notice,
  });
}
