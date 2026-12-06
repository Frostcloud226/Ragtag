import React from 'react';
import { Box, Text, useInput } from 'ink';
import type { TranslateFn } from '../i18n/index.js';
import type { ApprovalDecision, ApprovalRequest } from '../ai/approval.js';
import { colors } from '../theme.js';

const h = React.createElement;
const LABEL_WIDTH = 12;

interface ApprovalPromptProps {
  request: ApprovalRequest;
  onDecision: (decision: ApprovalDecision) => void;
  t: TranslateFn;
}

/**
 * Blocking review dialog for a command the guard refused.
 *
 * It shows the exact command, the directory, the model's own reason and the
 * rule that was hit. Only `y` allows the single command; `n` or esc denies.
 * There is no "always allow" shortcut on purpose: every crossing is reviewed.
 */
export default function ApprovalPrompt({
  request,
  onDecision,
  t,
}: ApprovalPromptProps) {
  useInput(
    (input, key) => {
      // Ignore ctrl/meta combos: ctrl+c aborts the generation elsewhere and
      // must not be mistaken for "y".
      if (key.ctrl || key.meta) return;

      const value = input.toLowerCase();

      if (value === 'y') onDecision('allow');
      else if (value === 'n' || key.escape) onDecision('deny');
    },
    { isActive: true },
  );

  const row = (label: string, value: string, tone: string = colors.muted) =>
    h(
      Box,
      { key: label, flexDirection: 'row' },
      h(
        Box,
        { width: LABEL_WIDTH, flexShrink: 0 },
        h(Text, { color: colors.faint }, label),
      ),
      h(Box, { flexGrow: 1, minWidth: 0 }, h(Text, { color: tone, wrap: 'truncate' }, value)),
    );

  return h(
    Box,
    {
      flexDirection: 'column',
      marginTop: 1,
      borderStyle: 'round',
      borderColor: colors.danger,
      paddingX: 1,
    },
    h(
      Box,
      { justifyContent: 'space-between' },
      h(
        Box,
        { flexGrow: 1, minWidth: 0 },
        h(Text, { color: colors.danger, bold: true }, '⚠ '),
        h(Text, { bold: true }, t('approval.title')),
      ),
      h(Text, { color: colors.danger }, t(`approval.kind.${request.kind}`)),
    ),
    request.target
      ? row(
          t('approval.target'),
          request.outside
            ? `${request.target}  (${t('approval.outside')})`
            : request.target,
          colors.strong,
        )
      : null,
    row(t('approval.command'), request.command, colors.strong),
    row(t('approval.cwd'), request.cwd),
    row(t('approval.reason'), request.reason, colors.notice),
    row(t('approval.detail'), request.detail),
    h(
      Box,
      { marginTop: 1 },
      h(Text, { color: colors.faint }, t('approval.hints')),
    ),
  );
}
