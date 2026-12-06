import React, { useEffect, useState } from 'react';
import { Box, Text, useInput } from 'ink';
import { TextInput } from '@inkjs/ui';
import type { TranslateFn } from '../i18n/index.js';
import { colors } from '../theme.js';
import type { ModelEntry } from '../types.js';
import { panelLines } from './content.js';
import type { PanelEntry, PanelRow, PanelSection } from './content.js';
import Panel, { panelMetrics } from './Panel.js';

const h = React.createElement;
const CUSTOM_ID = '__custom__';

export interface ModelPanelStatus {
  kind: 'saved' | 'error';
}

export interface ModelPanelProps {
  columns: number;
  rows: number;
  title: string;
  subtitle: string;
  models: ModelEntry[];
  currentModel: string;
  loading: boolean;
  error: string | null;
  savedText: string;
  status?: ModelPanelStatus | null;
  notice?: string | null;
  t: TranslateFn;
  onSelect: (modelId: string) => void;
  onRefresh: () => void;
  onClose: () => void;
}

/** Model picker: remote catalog + custom model id entry. */
export default function ModelPanel({
  columns,
  rows,
  title,
  subtitle,
  models,
  currentModel,
  loading,
  error,
  savedText,
  status,
  notice = null,
  t,
  onSelect,
  onRefresh,
  onClose,
}: ModelPanelProps) {
  const [selectedId, setSelectedId] = useState(
    models.some(model => model.id === currentModel)
      ? currentModel
      : (models[0]?.id ?? CUSTOM_ID),
  );
  const [userSelected, setUserSelected] = useState(false);
  const [editingCustom, setEditingCustom] = useState(false);
  const [draft, setDraft] = useState('');
  const [offset, setOffset] = useState(0);

  const selectable = [
    ...models.map(model => model.id),
    CUSTOM_ID,
  ];
  const selectedIndex = Math.max(0, selectable.indexOf(selectedId));
  const selectedIsCustom = selectedId === CUSTOM_ID;
  const selectableKey = selectable.join('\u0000');

  useEffect(() => {
    if (!selectable.includes(selectedId)) {
      setSelectedId(selectable[0] ?? CUSTOM_ID);
    }
  }, [selectableKey]);

  useEffect(() => {
    if (userSelected) return;

    const ids = models.map(model => model.id);
    const preferred =
      currentModel && ids.includes(currentModel)
        ? currentModel
        : (ids[0] ?? CUSTOM_ID);

    setSelectedId(preferred);
  }, [models, currentModel, userSelected]);

  const submitCustom = () => {
    const value = draft.trim();
    if (value) onSelect(value);
  };

  useInput(
    (input, key) => {
      if (key.escape || input === 'q') {
        onClose();
        return;
      }

      if (input === 'r') {
        onRefresh();
        return;
      }

      if (input === 'c') {
        setUserSelected(true);
        setDraft('');
        setEditingCustom(true);
        return;
      }

      if (key.upArrow || input === 'k') {
        setUserSelected(true);
        setSelectedId(selectable[(selectedIndex - 1 + selectable.length) % selectable.length]);
        return;
      }

      if (key.downArrow || input === 'j') {
        setUserSelected(true);
        setSelectedId(selectable[(selectedIndex + 1) % selectable.length]);
        return;
      }

      if (key.return) {
        if (selectedIsCustom) {
          setDraft('');
          setEditingCustom(true);
        } else {
          onSelect(selectedId);
        }
      }
    },
    { isActive: !editingCustom },
  );

  useInput(
    (input, key) => {
      if (key.escape) {
        setEditingCustom(false);
        setDraft('');
      }
    },
    { isActive: editingCustom },
  );

  const statusRow: (PanelRow & { tone?: string }) | null = error
    ? { label: t('panel.models.error', { message: error }), value: '', tone: 'danger' }
    : !loading && models.length === 0
      ? { label: t('panel.models.empty'), value: '' }
      : null;

  const modelRows: PanelRow[] = models.map(model => ({
    id: model.id,
    label: model.name || model.id,
    value: model.name && model.name !== model.id ? model.id : '',
    note: model.id === currentModel ? t('panel.models.current') : null,
  }));

  const displayRows: PanelEntry[] = [
    ...(statusRow ? [statusRow] : []),
    ...modelRows,
    {
      id: CUSTOM_ID,
      label: t('panel.models.custom'),
      value: '+',
      note: null,
    },
  ];

  if (editingCustom) {
    displayRows.push({
      kind: 'custom',
      key: 'custom-model-editor',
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
              onSubmit: submitCustom,
              placeholder: t('panel.models.customPlaceholder'),
            }),
          ),
        ),
    });
  }

  const sections: PanelSection[] = [
    {
      heading: loading
        ? t('panel.models.loading')
        : t('panel.models.count', { count: models.length }),
      rows: displayRows,
    },
  ];
  const lines = panelLines(sections);
  const { viewport, maxOffset } = panelMetrics(rows, lines.length);
  const selectedLine = lines.findIndex(
    line => line.kind === 'row' && line.id === (editingCustom ? CUSTOM_ID : selectedId),
  );
  const focusLine = selectedLine < 0 ? 0 : selectedLine + (editingCustom ? 1 : 0);
  const current = Math.min(offset, maxOffset);

  useEffect(() => {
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

  return h(Panel, {
    columns,
    rows,
    title,
    subtitle,
    lines,
    footer: editingCustom
      ? t('panel.models.customHint')
      : t('panel.models.hints'),
    labelWidth: 24,
    offset: current,
    selectedId: editingCustom ? null : selectedId,
    status: status
      ? {
          kind: status.kind,
          text: status.kind === 'error' ? t('panel.config.status.saveFailed') : savedText,
        }
      : null,
    notice,
  });
}
