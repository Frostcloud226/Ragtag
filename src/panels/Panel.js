import React from 'react';
import { Box, Text } from 'ink';
import { APP_NAME, VERSION } from '../config.js';
import { colors } from '../theme.js';

const h = React.createElement;

// Border (2) + title + subtitle + spacer + content + spacer + footer.
const CHROME_HEIGHT = 7;
const MAX_WIDTH = 92;

/** Shared viewport math so scrolling parents and the frame agree. */
export function panelMetrics(rows, lineCount) {
  const available = Math.max(1, rows - 2 - CHROME_HEIGHT);
  const viewport = Math.max(1, Math.min(lineCount, available));

  return {
    viewport,
    height: viewport + CHROME_HEIGHT,
    maxOffset: Math.max(0, lineCount - viewport),
  };
}

function Line({ line, labelWidth, selectedId }) {
  if (line.kind === 'spacer') {
    return h(Text, null, ' ');
  }

  if (line.kind === 'heading') {
    return h(Text, { color: colors.accentSoft, bold: true }, line.text);
  }

  if (line.kind === 'custom') {
    return h(Box, { height: 1 }, line.render());
  }

  const selectable = line.id !== undefined;
  const selected = selectable && line.id === selectedId;
  const label = selectable
    ? `${selected ? '❯' : ' '} ${line.label ?? ''}`
    : (line.label ?? '');

  return h(
    Box,
    { height: 1 },
    h(
      Box,
      { width: labelWidth, flexShrink: 0 },
      h(
        Text,
        {
          color: selected ? colors.accent : colors.accentSoft,
          bold: selected,
          wrap: 'truncate',
        },
        label,
      ),
    ),
    h(
      Box,
      { width: 0, flexGrow: 1, flexShrink: 1 },
      h(
        Text,
        {
          color: selected ? colors.accentSoft : colors.muted,
          bold: selected,
          wrap: 'truncate',
        },
        line.value ?? '',
      ),
      line.note ? h(Text, { color: colors.faint }, `  ·  ${line.note}`) : null,
    ),
  );
}

/**
 * Full-screen panel frame. Content is flattened into single-line rows so a
 * short terminal scrolls a stable viewport instead of clipping unpredictable
 * wrapped output. Input handling lives in the panel that owns the state.
 */
export default function Panel({
  columns,
  rows,
  title,
  subtitle,
  lines,
  footer,
  labelWidth = 16,
  offset = 0,
  selectedId = null,
  status = null,
  notice = null,
}) {
  const width = Math.min(columns, Math.max(20, Math.min(MAX_WIDTH, columns - 4)));
  const { viewport, height, maxOffset } = panelMetrics(rows, lines.length);
  const current = Math.min(offset, maxOffset);
  const visible = lines.slice(current, current + viewport);
  const effectiveLabelWidth = Math.min(
    labelWidth,
    Math.max(8, Math.floor((width - 6) * 0.3)),
  );
  const position = maxOffset > 0 ? `${current + 1}-${current + viewport} / ${lines.length}` : null;

  return h(
    Box,
    { width: columns, height: rows, justifyContent: 'center', alignItems: 'center' },
    h(
      Box,
      {
        width,
        height,
        borderStyle: 'round',
        borderColor: colors.border,
        paddingX: 2,
        flexDirection: 'column',
      },
      h(
        Box,
        { justifyContent: 'space-between' },
        h(Text, { color: colors.accentSoft, bold: true }, title),
        h(Text, { color: colors.faint }, `${APP_NAME} v${VERSION}`),
      ),
      h(Text, { color: colors.muted, wrap: 'truncate' }, subtitle),
      h(Text, null, ' '),
      h(
        Box,
        { flexDirection: 'column', height: viewport },
        visible.map((line, index) =>
          h(Line, {
            key: line.id ?? line.key ?? `${line.kind}-${line.label ?? line.text ?? 'spacer'}-${index}`,
            line,
            labelWidth: effectiveLabelWidth,
            selectedId,
          }),
        ),
      ),
      h(Text, null, ' '),
      h(
        Box,
        { justifyContent: 'space-between' },
        h(
          Box,
          { width: 0, flexGrow: 1, flexShrink: 1 },
          h(Text, { color: colors.faint, wrap: 'truncate' }, footer),
        ),
        status?.text || notice || position
          ? h(
              Box,
              { flexShrink: 0 },
              notice
                ? h(Text, { color: colors.notice }, notice)
                : status?.text
                  ? h(
                      Text,
                      {
                        color: status.kind === 'error' ? colors.danger : colors.success,
                      },
                      status.text,
                    )
                  : null,
              position
                ? h(
                    Text,
                    { color: colors.faint, marginLeft: status?.text || notice ? 1 : 0 },
                    position,
                  )
                : null,
            )
          : null,
      ),
    ),
  );
}
