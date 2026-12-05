import React from 'react';
import { Box, Text } from 'ink';
import { colors } from '../theme.js';

const h = React.createElement;

export default function Footer({ columns, t }) {
  const compact = columns < 92;

  return h(
    Box,
    { marginTop: 1, justifyContent: 'space-between' },
    h(
      Text,
      { color: colors.muted },
      h(Text, { color: colors.accentSoft }, '/help'),
      ` ${t('footer.help')}`,
      h(Text, { color: colors.faint }, '   ·   '),
      h(Text, { color: colors.accentSoft }, '/config'),
      ` ${t('footer.config')}`,
      h(Text, { color: colors.faint }, '   ·   '),
      h(Text, { color: colors.accentSoft }, '/model'),
      ` ${t('footer.model')}`,
      h(Text, { color: colors.faint }, '   ·   '),
      h(Text, { color: colors.accentSoft }, '/mode'),
      ` ${t('footer.mode')}`,
    ),
    compact ? null : h(Text, { color: colors.faint }, t('footer.exit')),
  );
}
