import React from 'react';
import { Box, Text } from 'ink';
import type { TranscriptLine, Tone } from '../output/format.js';
import { colors } from '../theme.js';

const h = React.createElement;

const TONES: Partial<Record<Tone, string | null>> = {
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

interface ToneStyle {
  color?: string;
  backgroundColor?: string;
}

// Bold without its own colour still needs to look bold: many terminals do not
// fake a bold face for CJK characters, so fall back to a brighter foreground.
function foreground(tone: Tone | null | undefined, bold: boolean | undefined): string | undefined {
  const color = TONES[tone ?? 'default'] ?? undefined;
  if (color || !bold) return color;
  return colors.strong;
}

// Diff rows use solid backgrounds with white text, like `git diff`.
const DIFF_TONES: Partial<Record<Tone, ToneStyle>> = {
  diffAdd: { color: colors.diffText, backgroundColor: colors.diffAddBackground },
  diffRemove: { color: colors.diffText, backgroundColor: colors.diffRemoveBackground },
};

function toneStyle(tone: Tone | null | undefined, bold: boolean | undefined): ToneStyle {
  const diff = tone ? DIFF_TONES[tone] : undefined;
  if (diff) return diff;
  return { color: foreground(tone, bold) };
}

interface TranscriptProps {
  lines: TranscriptLine[];
  offset: number;
  height: number;
}

/** Fixed-height viewport over pre-wrapped transcript lines. */
export default function Transcript({ lines, offset, height }: TranscriptProps) {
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
                  bold: segment.bold,
                  italic: segment.italic,
                  ...toneStyle(segment.tone, segment.bold),
                },
                segment.text,
              ),
            )
          : line.text || ' ';

      return h(
        Text,
        {
          key: `${offset + index}`,
          bold: line.bold,
          italic: line.italic,
          wrap: 'truncate',
          ...toneStyle(line.tone, line.bold),
        },
        children,
      );
    }),
  );
}
