// The parts a theme draws its own way, by name. A theme lists only what it replaces; every
// other part, and every part on the TV apps, is Classic's. See src/themes/README.md.
import type React from 'react';
import type { HeaderProps } from '@/components/organisms/layout/Header';
import type { ContinueHeroProps } from '@/components/organisms/browse/ContinueHero';
import type { MediaCardProps } from '@/components/molecules/MediaCard';
import type { ContinueCardProps } from '@/components/organisms/browse/continueCard';
import type { SportsScheduleProps } from '@/components/organisms/sports/SportsView';
import type { SectionRowProps } from '@/components/molecules/SectionChips';
import { isTvApp } from '@/utils/helpers';
import { themeParts, useTheme } from './theme';

export interface ThemeParts {
  Header?: React.FC<HeaderProps>;
  Hero?: React.FC<ContinueHeroProps>;
  Card?: React.FC<MediaCardProps>;
  ContinueCard?: React.FC<ContinueCardProps>;
  SportsSchedule?: React.FC<SportsScheduleProps>;
  SectionRow?: React.FC<SectionRowProps>;
}

/** True on the TV apps, which always draw Classic's parts: callers can skip usePart there. */
export const PARTS_ARE_CLASSIC = isTvApp();

/**
 * The current theme's own version of a part, or `classic` when it has none. A theme's parts
 * are loaded with it (theme.ts), so this never pulls them into the main bundle.
 */
export function usePart<K extends keyof ThemeParts>(name: K, classic: NonNullable<ThemeParts[K]>): NonNullable<ThemeParts[K]> {
  const theme = useTheme();
  return (!PARTS_ARE_CLASSIC && themeParts(theme)?.[name]) || classic;
}
