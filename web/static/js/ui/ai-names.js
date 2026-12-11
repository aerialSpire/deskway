export function aiNames(sessions, t) {
  const [first, second] = sessions;
  if (!first) return '';
  const name = first.name;
  if (!second) return name;
  if (sessions.length === 2) return t('ai.names.two', { name, other: second.name });
  return t('ai.names.more', { name, n: sessions.length - 1 });
}

export const allAiNames = (sessions) => sessions.map(({ name }) => name).join('\n');
