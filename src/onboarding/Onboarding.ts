import React, { useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { Box, Text, useInput } from 'ink';
import Header from '../components/Header.js';
import { PERMISSION_LEVELS, PERMISSIONS } from '../settings/globalConfig.js';
import type { TranslateFn } from '../i18n/index.js';
import { colors } from '../theme.js';
import type { Permission, ProjectMode } from '../types.js';

const h = React.createElement;

const AGENT_OPTION = 0;
const TRUST_YES = 0;
const DEFAULT_PERMISSION_INDEX = PERMISSION_LEVELS.indexOf(PERMISSIONS.WORKSPACE);

type OnboardingStep = 'mode' | 'trust' | 'permission';

interface OnboardingOption {
  label: string;
  description: string;
}

export interface OnboardingDecision {
  mode: ProjectMode;
  trusted: boolean;
  permission?: Permission;
}

export interface OnboardingProps {
  columns: number;
  rows: number;
  t: TranslateFn;
  directory: string;
  notice?: string | null;
  onComplete: (decision: OnboardingDecision) => void;
  onCancel: () => void;
}

interface OptionProps {
  label: string;
  description: string;
  selected: boolean;
}

function Option({ label, description, selected }: OptionProps) {
  return h(
    Box,
    { flexDirection: 'column', marginTop: 1 },
    h(
      Text,
      null,
      h(Text, { color: selected ? colors.accent : colors.faint }, selected ? '❯ ' : '  '),
      h(Text, { color: selected ? colors.accentSoft : colors.muted, bold: selected }, label),
    ),
    h(
      Box,
      { marginLeft: 2 },
      h(Text, { color: selected ? colors.muted : colors.faint, wrap: 'wrap' }, description),
    ),
  );
}

interface PathRowProps {
  label: string;
  value: string;
}

function PathRow({ label, value }: PathRowProps) {
  return h(
    Box,
    null,
    h(
      Box,
      { width: 10, flexShrink: 0 },
      h(Text, { color: colors.faint }, label),
    ),
    h(Text, { color: colors.muted, wrap: 'truncate' }, value),
  );
}

export default function Onboarding({ columns, rows, t, directory, notice = null, onComplete, onCancel }: OnboardingProps) {
  const [step, setStep] = useState<OnboardingStep>('mode');
  const [modeIndex, setModeIndex] = useState(AGENT_OPTION);
  const [trustIndex, setTrustIndex] = useState(TRUST_YES);
  const [permissionIndex, setPermissionIndex] = useState(DEFAULT_PERMISSION_INDEX);

  const options: OnboardingOption[] =
    step === 'mode'
      ? [
          {
            label: t('onboarding.mode.agent.label'),
            description: t('onboarding.mode.agent.description'),
          },
          {
            label: t('onboarding.mode.chat.label'),
            description: t('onboarding.mode.chat.description'),
          },
        ]
      : step === 'trust'
        ? [
            {
              label: t('onboarding.trust.yes.label'),
              description: t('onboarding.trust.yes.description'),
            },
            {
              label: t('onboarding.trust.no.label'),
              description: t('onboarding.trust.no.description'),
            },
          ]
        : PERMISSION_LEVELS.map(level => ({
            label: t(`permission.${level}`),
            description: t(`onboarding.permission.${level}.description`),
          }));

  const selectedIndex =
    step === 'mode' ? modeIndex : step === 'trust' ? trustIndex : permissionIndex;
  const setSelectedIndex: Dispatch<SetStateAction<number>> =
    step === 'mode'
      ? setModeIndex
      : step === 'trust'
        ? setTrustIndex
        : setPermissionIndex;

  const confirm = () => {
    if (step === 'mode') {
      if (modeIndex === AGENT_OPTION) {
        setTrustIndex(TRUST_YES);
        setStep('trust');
        return;
      }

      onComplete({ mode: 'chat', trusted: false });
      return;
    }

    if (step === 'trust') {
      if (trustIndex === TRUST_YES) {
        setPermissionIndex(DEFAULT_PERMISSION_INDEX);
        setStep('permission');
        return;
      }

      onComplete({ mode: 'chat', trusted: false });
      return;
    }

    onComplete({
      mode: 'agent',
      trusted: true,
      permission: PERMISSION_LEVELS[permissionIndex],
    });
  };

  useInput((input, key) => {
    if (key.upArrow || input === 'k') {
      setSelectedIndex(index => (index + options.length - 1) % options.length);
      return;
    }

    if (key.downArrow || input === 'j') {
      setSelectedIndex(index => (index + 1) % options.length);
      return;
    }

    if (key.return) {
      confirm();
      return;
    }

    if (key.escape) {
      if (step === 'permission') {
        setStep('trust');
      } else if (step === 'trust') {
        setStep('mode');
      } else {
        onCancel();
      }
    }
  });

  const isTrustStep = step === 'trust';
  const title =
    step === 'mode'
      ? t('onboarding.mode.title')
      : isTrustStep
        ? t('onboarding.trust.title')
        : t('onboarding.permission.title');
  const description =
    step === 'mode'
      ? t('onboarding.mode.subtitle')
      : isTrustStep
        ? t('onboarding.trust.description')
        : t('onboarding.permission.subtitle');

  return h(
    Box,
    { flexDirection: 'column', height: rows, paddingX: 2, paddingY: 1 },
    h(Header, { columns, t, compact: true }),
    h(
      Box,
      { flexDirection: 'column', marginTop: 2 },
      h(Text, { bold: true, wrap: 'wrap' }, title),
      step !== 'mode'
        ? h(
            Box,
            { marginTop: 1 },
            h(PathRow, { label: t('onboarding.trust.pathLabel'), value: directory }),
          )
        : null,
      h(
        Box,
        { marginTop: 1 },
        h(Text, { color: colors.muted, wrap: 'wrap' }, description),
      ),
    ),
    h(
      Box,
      { flexDirection: 'column' },
      options.map((option, index) =>
        h(Option, {
          key: option.label,
          label: option.label,
          description: option.description,
          selected: index === selectedIndex,
        }),
      ),
    ),
    h(Box, { flexGrow: 1 }),
    notice
      ? h(
          Box,
          { marginTop: 1 },
          h(Text, { color: colors.notice }, notice),
        )
      : null,
    h(
      Box,
      { marginTop: 2 },
      h(Text, { color: colors.faint }, t(`onboarding.hints.${step}`)),
    ),
  );
}
