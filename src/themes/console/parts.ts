// Console: its styles and its parts (Minimal's layout with its own hero and plain cards).
// Loaded only when the theme is picked on the web (theme.ts).
import './style';
import type { ThemeParts } from '@/themes/registry';
import MinimalHeader from '@/themes/minimal/MinimalHeader';
import { ConsoleCard } from '@/themes/minimal/MinimalCard';
import { ConsoleContinueCard } from '@/themes/minimal/MinimalContinueCard';
import MinimalSportsSchedule from '@/themes/minimal/MinimalSportsSchedule';
import MinimalSectionRow from '@/themes/minimal/MinimalSectionRow';
import ConsoleHero from './ConsoleHero';

const parts: ThemeParts = {
  Header: MinimalHeader,
  Hero: ConsoleHero,
  Card: ConsoleCard,
  ContinueCard: ConsoleContinueCard,
  SportsSchedule: MinimalSportsSchedule,
  SectionRow: MinimalSectionRow,
};
export default parts;
