// The base of every icon in this folder: the same <svg> lucide-react 0.555.0 drew (ISC; licence in
// vendor/lucide). One file per icon, as in that package, so the bundler puts each icon into the chunk
// that uses it: icons that share one file would all land in the first chunk that needs any of them.
import { createElement, forwardRef, type ForwardRefExoticComponent, type RefAttributes, type SVGProps } from 'react';

export type IconProps = Omit<SVGProps<SVGSVGElement>, 'ref'> & { size?: number | string };
export type LucideIcon = ForwardRefExoticComponent<IconProps & RefAttributes<SVGSVGElement>>;
/** The shapes inside the 24 x 24 box: tag and attributes. */
export type IconNode = [string, Record<string, string>][];

/** An icon with an accessible name or role of its own is read out; every other one is decoration. */
function isLabelled(props: object): boolean {
  for (const prop in props) if (prop.startsWith('aria-') || prop === 'role' || prop === 'title') return true;
  return false;
}

/** `classes`: the icon's own class names (`lucide-x`), which styles and checks may look for. */
export function createIcon(classes: string, node: IconNode): LucideIcon {
  return forwardRef<SVGSVGElement, IconProps>(({ color = 'currentColor', size = 24, strokeWidth = 2, className = '', children, ...rest }, ref) =>
    createElement(
      'svg',
      {
        ref,
        xmlns: 'http://www.w3.org/2000/svg',
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: color,
        strokeWidth,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        className: ['lucide', classes, className].filter((c) => c.trim() !== '').join(' ').trim(),
        ...(!children && !isLabelled(rest) && { 'aria-hidden': 'true' }),
        ...rest,
      },
      node.map(([tag, attrs], key) => createElement(tag, { key, ...attrs })),
      children,
    ),
  );
}
