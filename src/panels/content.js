/** Help panel content: every command plus the keys that drive dialogs. */
export function buildHelpSections(t) {
  return [
    {
      heading: t('panel.help.sections.commands'),
      rows: [
        {
          label: t('panel.help.commands.help.usage'),
          value: t('panel.help.commands.help.description'),
        },
        {
          label: t('panel.help.commands.config.usage'),
          value: t('panel.help.commands.config.description'),
        },
        {
          label: t('panel.help.commands.mode.usage'),
          value: t('panel.help.commands.mode.description'),
        },
        {
          label: t('panel.help.commands.lang.usage'),
          value: t('panel.help.commands.lang.description'),
        },
        {
          label: t('panel.help.commands.model.usage'),
          value: t('panel.help.commands.model.description'),
        },
        {
          label: t('panel.help.commands.chat.usage'),
          value: t('panel.help.commands.chat.description'),
        },
        {
          label: t('panel.help.commands.new.usage'),
          value: t('panel.help.commands.new.description'),
        },
        {
          label: t('panel.help.commands.sessions.usage'),
          value: t('panel.help.commands.sessions.description'),
        },
        {
          label: t('panel.help.commands.clear.usage'),
          value: t('panel.help.commands.clear.description'),
        },
      ],
    },
    {
      heading: t('panel.help.sections.shortcuts'),
      rows: [
        {
          label: t('panel.help.shortcuts.escape.keys'),
          value: t('panel.help.shortcuts.escape.description'),
        },
        {
          label: t('panel.help.shortcuts.ctrlC.keys'),
          value: t('panel.help.shortcuts.ctrlC.description'),
        },
        {
          label: t('panel.help.shortcuts.arrows.keys'),
          value: t('panel.help.shortcuts.arrows.description'),
        },
        {
          label: t('panel.help.shortcuts.tab.keys'),
          value: t('panel.help.shortcuts.tab.description'),
        },
        {
          label: t('panel.help.shortcuts.enter.keys'),
          value: t('panel.help.shortcuts.enter.description'),
        },
      ],
    },
  ];
}

/**
 * Flatten sections into single-line descriptors so the panel can scroll by a
 * predictable number of rows even when the terminal is short. Rows that carry
 * an `id` are selectable; headings, spacers and info rows are not.
 */
export function panelLines(sections) {
  const lines = [];

  sections.forEach((section, index) => {
    if (index > 0) {
      lines.push({ kind: 'spacer' });
    }

    lines.push({ kind: 'heading', text: section.heading });

    for (const row of section.rows) {
      lines.push({ kind: 'row', ...row });
    }
  });

  return lines;
}
