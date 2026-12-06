import React, { useState } from 'react';
import { useInput } from 'ink';
import { panelLines } from './content.js';
import type { PanelSection } from './content.js';
import Panel, { panelMetrics } from './Panel.js';

const h = React.createElement;

export interface StaticPanelProps {
  columns: number;
  rows: number;
  title: string;
  subtitle: string;
  sections: PanelSection[];
  footer: string;
  labelWidth?: number;
  notice?: string | null;
  onClose: () => void;
}

/** Read-only panel (e.g. /help) with line-based scrolling. */
export default function StaticPanel({
  columns,
  rows,
  title,
  subtitle,
  sections,
  footer,
  labelWidth = 16,
  notice = null,
  onClose,
}: StaticPanelProps) {
  const lines = panelLines(sections);
  const { viewport, maxOffset } = panelMetrics(rows, lines.length);
  const [offset, setOffset] = useState(0);
  const current = Math.min(offset, maxOffset);

  useInput((input, key) => {
    if (key.escape || input === 'q') {
      onClose();
      return;
    }

    if (key.upArrow || input === 'k') {
      setOffset(value => Math.max(0, value - 1));
      return;
    }

    if (key.downArrow || input === 'j') {
      setOffset(value => Math.min(maxOffset, value + 1));
      return;
    }

    if (key.pageUp) {
      setOffset(value => Math.max(0, value - viewport));
      return;
    }

    if (key.pageDown) {
      setOffset(value => Math.min(maxOffset, value + viewport));
      return;
    }

    if (input === 'g') {
      setOffset(0);
      return;
    }

    if (input === 'G') {
      setOffset(maxOffset);
    }
  });

  return h(Panel, {
    columns,
    rows,
    title,
    subtitle,
    lines,
    footer,
    labelWidth,
    offset: current,
    selectedId: null,
    notice,
  });
}
