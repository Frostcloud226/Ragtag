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
  strong: colors.strong,
  heading: colors.heading,
  code: colors.code,
  link: colors.link,
  quote: colors.quote,
  hr: colors.hr,
  notice: colors.notice,
};

// Bold without its own colour still needs to look bold: many terminals do not
// fake a bold face for CJK characters, so fall back to a brighter foreground.
function foreground(tone, bold) {
  const color = TONES[tone ?? 'default'] ?? undefined;
  if (color || !bold) return color;
  return colors.strong;
}

/** Fixed-height viewport over pre-wrapped transcript lines. */
export default function Transcript({ lines, offset, height }) {
  const visible = lines.slice(offset, offset + height);

  return h(
    Box,
    { flexDirection: 'column', height, overflow: 'hidden' },
    visible.map((line, index) => {
      const children =
        line.segments && line.segments.length > 0
          ? line.segments.map((segment, segmentIndex) =>
              h(
                Text,
                {
                  key: `${offset + index}:${segmentIndex}`,
                  color: foreground(segment.tone, segment.bold),
                  bold: segment.bold,
                  italic: segment.italic,
                },
                segment.text,
              ),
            )
          : line.text || ' ';

      return h(
        Text,
        {
          key: `${offset + index}`,
          color: foreground(line.tone, line.bold),
          bold: line.bold,
          italic: line.italic,
          wrap: 'truncate',
        },
        children,
      );
    }),
  );
}
