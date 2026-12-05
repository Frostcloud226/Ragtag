import React from 'react';
import { Box, Text } from 'ink';
import { TextInput } from '@inkjs/ui';
import { colors } from '../theme.js';

const h = React.createElement;

export default function PromptInput({
  inputKey,
  placeholder,
  onSubmit,
  onChange,
  isDisabled = false,
}) {
  return h(
    Box,
    {
      marginTop: 1,
      borderStyle: 'round',
      borderColor: colors.border,
      paddingX: 1,
    },
    h(
      Box,
      { flexDirection: 'row', gap: 1 },
      h(Text, { color: colors.accent, bold: true }, '❯'),
      h(
        Box,
        { flexGrow: 1, minWidth: 0 },
        h(TextInput, {
          key: inputKey,
          placeholder,
          onSubmit,
          onChange,
          isDisabled,
        }),
      ),
    ),
  );
}
