import React from 'react';
import { Box, Text } from 'ink';
import { APP_NAME, VERSION } from '../config.js';
import type { TranslateFn } from '../i18n/index.js';
import { colors } from '../theme.js';

const h = React.createElement;

/** Six-row block wordmark, one `<Text>` per row so the gradient can run down it. */
const WORDMARK = [
  '██████╗   █████╗   ██████╗  ████████╗  █████╗   ██████╗',
  '██╔══██╗ ██╔══██╗ ██╔════╝  ╚══██╔══╝ ██╔══██╗ ██╔════╝',
  '██████╔╝ ███████║ ██║  ███╗    ██║    ███████║ ██║  ███╗',
  '██╔══██╗ ██╔══██║ ██║   ██║    ██║    ██╔══██║ ██║   ██║',
  '██║  ██║ ██║  ██║ ╚██████╔╝    ██║    ██║  ██║ ╚██████╔╝',
  '╚═╝  ╚═╝ ╚═╝  ╚═╝  ╚═════╝     ╚═╝    ╚═╝  ╚═╝  ╚═════╝',
];

const COMPACT_MIN_COLUMNS = 62;

function Wordmark() {
  return h(
    Box,
    { flexDirection: 'column' },
    WORDMARK.map((line, index) =>
      h(Text, { key: index, color: colors.logoGradient[index] }, line),
    ),
  );
}

function BrandLine() {
  return h(
    Text,
    null,
    h(Text, { color: colors.brand, bold: true }, APP_NAME),
    h(Text, { color: colors.faint }, `  v${VERSION}`),
  );
}

interface HeaderProps {
  columns: number;
  t: TranslateFn;
  compact?: boolean;
}

export default function Header({ columns, t, compact = false }: HeaderProps) {
  const hasRoomForWordmark = !compact && columns >= COMPACT_MIN_COLUMNS;

  return h(
    Box,
    { flexDirection: 'column' },
    hasRoomForWordmark
      ? h(Wordmark)
      : h(
          Text,
          null,
          h(Text, { color: colors.accent, bold: true }, '✻ '),
          h(Text, { color: colors.brand, bold: true }, APP_NAME),
          h(Text, { color: colors.faint }, `  v${VERSION}`),
        ),
    hasRoomForWordmark ? h(Box, { marginTop: 1 }, h(BrandLine)) : null,
    h(Text, { color: colors.muted, wrap: 'truncate' }, t('tagline')),
  );
}
