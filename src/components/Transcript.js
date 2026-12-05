import React from 'react';
import { Box, Text } from 'ink';
import { colors } from '../theme.js';

const h = React.createElement;

const TONES = {
  default: null,
  user: colors.accentSoft,
  muted: colors.muted,
  faint: colors.faint,
  accent: colors.accent,
  success: colors.success,
  danger: colors.danger,
  reasoning: '#8A8F98',
  notice: colors.notice,
};

/** Fixed-height viewport over pre-wrapped transcript lines. */
export default function Transcript({ lines, offset, height }) {
  const visible = lines.slice(offset, offset + height);

  return h(
    Box,
    { flexDirection: 'column', height, overflow: 'hidden' },
    visible.map((line, index) =>
      h(
        Text,
        {
          key: `${offset + index}`,
          color: TONES[line.tone] ?? undefined,
          bold: line.bold,
          italic: line.italic,
          wrap: 'truncate',
        },
        line.text || ' ',
      ),
    ),
  );
}
