// Minimal: its styles and the parts it draws its own way. Loaded only when the theme is picked
// on the web (theme.ts), so Classic and the TV apps never download it.
import './style';
import type { ThemeParts } from '@/themes/registry';
import MinimalHeader from './MinimalHeader';
import MinimalHero from './MinimalHero';
import MinimalCard from './MinimalCard';
import MinimalContinueCard from './MinimalContinueCard';
import MinimalSportsSchedule from './MinimalSportsSchedule';
import MinimalSectionRow from './MinimalSectionRow';

const parts: ThemeParts = {
  Header: MinimalHeader,
  Hero: MinimalHero,
  Card: MinimalCard,
  ContinueCard: MinimalContinueCard,
  SportsSchedule: MinimalSportsSchedule,
  SectionRow: MinimalSectionRow,
};
export default parts;
