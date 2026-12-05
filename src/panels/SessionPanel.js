import React, { useEffect, useState } from 'react';
import { useInput } from 'ink';
import { panelLines } from './content.js';
import Panel, { panelMetrics } from './Panel.js';

const h = React.createElement;

function formatStamp(iso) {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '';

  const pad = value => String(value).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Session picker: resume, delete, or start a conversation in this directory. */
export default function SessionPanel({
  columns,
  rows,
  title,
  subtitle,
  sessions,
  currentId,
  t,
  notice = null,
  onOpen,
  onDelete,
  onCreate,
  onClose,
}) {
  const ids = sessions.map(session => session.id);
  const [selectedId, setSelectedId] = useState(
    ids.includes(currentId) ? currentId : (ids[0] ?? null),
  );
  const [pendingDelete, setPendingDelete] = useState(null);
  const [offset, setOffset] = useState(0);
  const idsKey = ids.join('\u0000');

  useEffect(() => {
    setSelectedId(previous => (ids.includes(previous) ? previous : (ids[0] ?? null)));
  }, [idsKey]);

  useEffect(() => {
    if (pendingDelete && !ids.includes(pendingDelete)) {
      setPendingDelete(null);
    }
  }, [idsKey, pendingDelete]);

  const selectedIndex = Math.max(0, ids.indexOf(selectedId));

  useInput((input, key) => {
    if (key.escape || input === 'q') {
      onClose();
      return;
    }

    if (input === 'n') {
      onCreate();
      return;
    }

    if (key.upArrow || input === 'k') {
      if (ids.length === 0) return;
      setPendingDelete(null);
      setSelectedId(ids[(selectedIndex - 1 + ids.length) % ids.length]);
      return;
    }

    if (key.downArrow || input === 'j') {
      if (ids.length === 0) return;
      setPendingDelete(null);
      setSelectedId(ids[(selectedIndex + 1) % ids.length]);
      return;
    }

    if (input === 'd' && selectedId) {
      if (pendingDelete === selectedId) {
        onDelete(selectedId);
        setPendingDelete(null);
      } else {
        setPendingDelete(selectedId);
      }
      return;
    }

    if (key.return) {
      if (selectedId) {
        onOpen(selectedId);
      } else {
        onCreate();
      }
    }
  });

  const rowsForSessions = sessions.map(session => {
    const stamp = formatStamp(session.updatedAt);
    const parts = [
      stamp,
      t('panel.sessions.turns', { count: session.turns }),
    ].filter(Boolean);

    return {
      id: session.id,
      label: session.title || t('panel.sessions.untitled'),
      value: parts.join('  ·  '),
      note:
        session.id === currentId
          ? t('panel.sessions.current')
          : session.id === pendingDelete
            ? t('panel.sessions.deleteConfirm')
            : null,
    };
  });

  const sections = [
    {
      heading:
        sessions.length === 0
          ? t('panel.sessions.empty')
          : t('panel.sessions.count', { count: sessions.length }),
      rows: rowsForSessions,
    },
  ];
  const lines = panelLines(sections);
  const { viewport, maxOffset } = panelMetrics(rows, lines.length);
  const selectedLine = lines.findIndex(line => line.id === selectedId);
  const focusLine = Math.max(0, selectedLine);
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
    footer: pendingDelete
      ? t('panel.sessions.deleteConfirm')
      : t('panel.sessions.hints'),
    labelWidth: 28,
    offset: current,
    selectedId,
    notice,
  });
}
