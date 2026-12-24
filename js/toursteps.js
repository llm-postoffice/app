// The steps of the introduction tour, the one place for them (house HIG, GTO-2 and GTO-5): at most five, the most
// frequent task first, the last one names the way back to the tour. An ID is never reused; a step whose meaning
// changes gets a new ID. A new visible feature brings its step.
import { t } from './i18n.js';

const tab = (name) => `#leiste a[data-bereich="${name}"]`;

export const tourSteps = () => [
  { id: 'waiting', target: tab('wartet'), title: t('Waiting'), body: t('Lists what is waiting for you. Tap an entry to answer.') },
  { id: 'acceptances', target: tab('abnahmen'), title: t('Acceptances'), body: t('Check finished work one step at a time. Then give your verdict.') },
  { id: 'capture', target: tab('erfassen'), title: t('Capture'), body: t('Write down a task, bug or idea. This works without network too.') },
  { id: 'all', target: tab('alle'), title: t('All'), body: t('Every open entry, not only yours. You can filter and sort them.') },
  { id: 'more', target: tab('mehr'), title: t('More'), body: t('Sort your inbox here. You find this tour under More > Tour.') },
];
