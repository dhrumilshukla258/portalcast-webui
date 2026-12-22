// Fallbacks for older browsers (see vite.config.ts SUPPORTED: Chrome 69, Safari 12...), for CSS
// that Tailwind 4 writes and Lightning CSS cannot lower. Each fallback is a copy of the original
// rule behind a class that only browsers missing the feature get (index.html sets them), so
// modern browsers see exactly the CSS they saw before:
//   .no-where      no :where() / :is() (Chrome < 88, Safari < 14): the rule again with
//                  :where(x) -> x and :is(x) -> :-webkit-any(x). Old browsers drop a whole rule
//                  whose selector they cannot parse (Tailwind's space-y-*, preflight resets).
//   .no-translate  no `translate` / `scale` / `rotate` properties (Chrome < 104): a transform
//                  built from Tailwind's --tw-* values (-translate-x-1/2 centring, hover:scale-*).
//   .no-flexgap    no gap in flexbox (Chrome < 84, Safari < 14.1): margins between children,
//                  left in a row and top in a column, following responsive flex-row / flex-col.
// (aspect-ratio is done by a script in index.html: a CSS box cannot work in a flex container.)
//   .no-atprop     no @property (Chrome < 85): Tailwind's starting values for its --tw-*
//                  variables (gradient stops, shadows, borders...). Tailwind's own fallback block
//                  only targets old Safari and Firefox; without it gradients and shadows vanish.
//   @supports not  no min() / max() / clamp() (Chrome < 79): the declaration again with one of
//                  the values (min: the last, the fixed one; max and clamp: the first).
// Also, for everyone: logical properties (padding-inline, margin-block-start, inset...) get their
// physical twins first, identical in a left-to-right page; Lightning CSS does not lower them when
// the value has a var(), which Tailwind's spacing always does. And 100dvh/svh get 100vh first.

const unwrapWhere = (sel) => {
  // :where(x) -> x, keeping nested parentheses intact.
  let out = '', i = 0;
  while (i < sel.length) {
    const j = sel.indexOf(':where(', i);
    if (j < 0) { out += sel.slice(i); break; }
    out += sel.slice(i, j);
    let depth = 1, k = j + 7;
    while (k < sel.length && depth) { if (sel[k] === '(') depth++; else if (sel[k] === ')') depth--; k++; }
    out += sel.slice(j + 7, k - 1);
    i = k;
  }
  return out.replace(/:is\(/g, ':-webkit-any(');
};

// ---- Selectors for Chrome 68 (the 2019-20 TVs) ------------------------------------------------
// Chrome 68 drops a whole rule over one selector it cannot parse. :-webkit-any() alone is not
// enough: it takes no combinators (Tailwind's group-[.focused]: is `x:is(.group.focused *)`) and
// no :focus-visible. So :where()/:is() are expanded into plain selectors, one per alternative:
//   x:is(.a *)          -> .a x
//   p :is(.a b, .c)     -> p .a b,  p .c
//   x:is(:focus-visible, .focused) -> x.focused   (:focus-visible never matches there: dropped)
//   x:not(:is(:active, .focused))  -> x:not(:active):not(.focused)
// A selector that cannot be written so (:has(), a combinator inside :not()) is left out.

const PSEUDO_LIST = /:(?:where|is|-webkit-any|matches)\(/g;
const COMB = /[\s>+~]/;

/** Index of the parenthesis closing the one at `open`. */
function closing(s, open) {
  let d = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === '(') d++;
    else if (s[i] === ')' && --d === 0) return i;
    else if (s[i] === '\\') i++;
  }
  return -1;
}
/** Splits on `ch` outside parentheses, brackets and escapes. */
function splitTop(s, test) {
  const out = []; let d = 0, cur = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') { cur += c + (s[i + 1] ?? ''); i++; continue; }
    if (c === '(' || c === '[') d++; else if (c === ')' || c === ']') d--;
    if (d === 0 && test(c, i)) { out.push(cur); cur = ''; continue; }
    cur += c;
  }
  out.push(cur);
  return out;
}
const splitList = (s) => splitTop(s, (c) => c === ',').map((x) => x.trim()).filter(Boolean);
/** The argument's ancestors (with their combinator) and its own last compound. */
function lastCompound(arg) {
  const t = arg.trim();
  let d = 0, cut = -1;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === '\\') { i++; continue; }
    if (c === '(' || c === '[') d++; else if (c === ')' || c === ']') d--;
    else if (d === 0 && COMB.test(c)) cut = i;
  }
  return cut < 0 ? ['', t] : [t.slice(0, cut + 1).replace(/\s*([>+~])\s*$/, ' $1 ').replace(/\s+$/, ' '), t.slice(cut + 1)];
}
/** Start of the compound selector that holds index `at` (after the previous top-level combinator). */
function compoundStart(s, at) {
  let d = 0, start = 0;
  for (let i = 0; i < at; i++) {
    const c = s[i];
    if (c === '\\') { i++; continue; }
    if (c === '(' || c === '[') d++; else if (c === ')' || c === ']') d--;
    else if (d === 0 && COMB.test(c)) start = i + 1;
  }
  return start;
}
/** `head` + `own` as one compound: a type selector (button, *) must come first. */
function joinCompound(head, own) {
  const m = /^([a-zA-Z][\w-]*|\*)?([\s\S]*)$/.exec(own);
  const type = m[1] && m[1] !== '*' ? m[1] : '';
  if (type && /^[a-zA-Z*]/.test(head)) return null; // two element names: leave it out
  const out = type + head + m[2];
  return out || '*';
}

/** Expands the first :is()/:where() of `sel`; null if there is none. */
function expandOne(sel) {
  PSEUDO_LIST.lastIndex = 0;
  let m;
  while ((m = PSEUDO_LIST.exec(sel))) {
    // Only one at the top level here: those inside :not() are done with the :not().
    const before = sel.slice(0, m.index);
    if ((before.match(/\(/g) || []).length !== (before.match(/\)/g) || []).length) continue;
    const open = m.index + m[0].length - 1, close = closing(sel, open);
    if (close < 0) return [];
    const cs = compoundStart(sel, m.index);
    const head = sel.slice(cs, m.index), tail = sel.slice(close + 1), pre = sel.slice(0, cs);
    const out = [];
    for (const arg of splitList(sel.slice(open + 1, close))) {
      const [anc, own] = lastCompound(arg);
      const compound = joinCompound(head, own === '*' ? '' : own);
      if (compound === null) continue;
      out.push(pre + anc + compound + tail);
    }
    return out;
  }
  return null;
}

/** `sel` with every :not(...) taken out. */
function withoutNots(sel) {
  let out = '', i = 0;
  for (;;) {
    const j = sel.indexOf(':not(', i);
    if (j < 0) return out + sel.slice(i);
    const close = closing(sel, j + 4);
    if (close < 0) return out + sel.slice(i);
    out += sel.slice(i, j);
    i = close + 1;
  }
}

/** :not(a, b) -> :not(a):not(b), each without :is() and without :focus-visible; false if it cannot be done. */
function lowerNots(sel) {
  let out = '', i = 0;
  for (;;) {
    const j = sel.indexOf(':not(', i);
    if (j < 0) return out + sel.slice(i);
    const close = closing(sel, j + 4);
    if (close < 0) return false;
    out += sel.slice(i, j);
    const args = [];
    for (const a of splitList(sel.slice(j + 5, close))) {
      const alts = lowerSelector(a);
      if (alts === false) return false;
      for (const x of alts) {
        if (COMB.test(x.trim()) || x.includes(':not(')) return false;
        args.push(x);
      }
    }
    out += args.map((a) => `:not(${a})`).join('');
    i = close + 1;
  }
}

/**
 * `sel` as plain selectors Chrome 68 parses and that match there what `sel` matches; [] if it
 * can never match there (:focus-visible), false if it cannot be written so.
 */
export function lowerSelector(sel) {
  let work = [sel.trim()];
  for (let round = 0; round < 8; round++) {
    const next = [];
    let changed = false;
    for (const s of work) {
      const e = expandOne(s);
      if (e) { changed = true; next.push(...e); } else next.push(s);
    }
    work = next;
    if (work.length > 64) return false;
    if (!changed) break;
  }
  const out = [];
  for (const s of work) {
    if (/:has\(/.test(s)) return false;
    // :focus-visible outside a :not(): never matches in Chrome 68, so this alternative goes (in
    // a :not() argument too, where it would always be true).
    if (/:focus-visible/.test(withoutNots(s))) continue;
    const n = s.includes(':not(') ? lowerNots(s) : s;
    if (n === false) return false;
    if (PSEUDO_LIST.test(n)) { PSEUDO_LIST.lastIndex = 0; return false; }
    out.push(n);
  }
  return out;
}

/** `sel` under the html class: `html` / `:root` selectors take the class themselves. */
const gate = (cls, sel) => {
  const s = sel.trim();
  if (/^(html|:root)\b/.test(s)) return s.replace(/^(html|:root)/, `html.${cls}`);
  return `.${cls} ${s}`;
};

/** Space-separated parts of a value, ignoring spaces inside parentheses (calc(a * b)). */
const parts = (v) => {
  const out = []; let depth = 0, cur = '';
  for (const ch of String(v).trim()) {
    if (ch === '(') depth++; else if (ch === ')') depth--;
    if (/\s/.test(ch) && depth === 0) { if (cur) out.push(cur); cur = ''; } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
};

// Logical -> physical (left-to-right). Shorthands take one value or start/end.
const LOGICAL = {
  'padding-inline': ['padding-left', 'padding-right'], 'padding-block': ['padding-top', 'padding-bottom'],
  'margin-inline': ['margin-left', 'margin-right'], 'margin-block': ['margin-top', 'margin-bottom'],
  'inset-inline': ['left', 'right'], 'inset-block': ['top', 'bottom'],
  'scroll-padding-inline': ['scroll-padding-left', 'scroll-padding-right'], 'scroll-padding-block': ['scroll-padding-top', 'scroll-padding-bottom'],
  'scroll-margin-inline': ['scroll-margin-left', 'scroll-margin-right'], 'scroll-margin-block': ['scroll-margin-top', 'scroll-margin-bottom'],
  'border-inline': ['border-left', 'border-right'], 'border-block': ['border-top', 'border-bottom'],
  'border-inline-width': ['border-left-width', 'border-right-width'], 'border-block-width': ['border-top-width', 'border-bottom-width'],
  'border-inline-style': ['border-left-style', 'border-right-style'], 'border-block-style': ['border-top-style', 'border-bottom-style'],
  'border-inline-color': ['border-left-color', 'border-right-color'], 'border-block-color': ['border-top-color', 'border-bottom-color'],
};
const LOGICAL_SIDE = {
  'padding-inline-start': 'padding-left', 'padding-inline-end': 'padding-right', 'padding-block-start': 'padding-top', 'padding-block-end': 'padding-bottom',
  'margin-inline-start': 'margin-left', 'margin-inline-end': 'margin-right', 'margin-block-start': 'margin-top', 'margin-block-end': 'margin-bottom',
  'inset-inline-start': 'left', 'inset-inline-end': 'right', 'inset-block-start': 'top', 'inset-block-end': 'bottom',
  'border-inline-start-width': 'border-left-width', 'border-inline-end-width': 'border-right-width',
  'border-inline-start-color': 'border-left-color', 'border-inline-end-color': 'border-right-color',
  'border-inline-start-style': 'border-left-style', 'border-inline-end-style': 'border-right-style',
  'border-inline-start': 'border-left', 'border-inline-end': 'border-right', 'border-block-start': 'border-top', 'border-block-end': 'border-bottom',
  'border-start-start-radius': 'border-top-left-radius', 'border-start-end-radius': 'border-top-right-radius',
  'border-end-start-radius': 'border-bottom-left-radius', 'border-end-end-radius': 'border-bottom-right-radius',
};
function physical(decl) {
  const imp = decl.important;
  if (LOGICAL_SIDE[decl.prop]) return [[LOGICAL_SIDE[decl.prop], decl.value, imp]];
  if (LOGICAL[decl.prop]) {
    const v = /^border-(inline|block)$/.test(decl.prop) ? [decl.value] : parts(decl.value);
    const [a, b] = LOGICAL[decl.prop];
    return [[a, v[0], imp], [b, v[1] ?? v[0], imp]];
  }
  if (decl.prop === 'inset') {
    const v = parts(decl.value);
    const [t, r = t, bo = t, l = r] = v;
    return [['top', t, imp], ['right', r, imp], ['bottom', bo, imp], ['left', l, imp]];
  }
  return null;
}

const MATH = /\b(min|max|clamp)\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)/;
/** `value` without min() / max() / clamp(). */
export function withoutMath(value) {
  let v = value;
  for (let i = 0; i < 20 && MATH.test(v); i++) {
    v = v.replace(MATH, (_, fn, args) => {
      const a = splitTop(args, (c) => c === ',').map((x) => x.trim());
      const one = fn === 'min' ? a[a.length - 1] : a[0];
      return /\s[-+*/]\s/.test(one) ? `calc(${one})` : one;
    });
  }
  return v;
}

/** A CSS escape backslash (`.sm\:flex-row`), kept out of template literals. */
const BS = String.fromCharCode(92);

export default function legacyFallbacks() {
  return {
    postcssPlugin: 'portalcast-legacy-fallbacks',
    OnceExit(root, { AtRule, Rule, Declaration, parse: postcssParse }) {
      const added = [];
      let hasGap = false;
      const finishLogical = () => {
      // Logical properties: physical twins first (old browsers drop the logical ones).
        root.walkDecls((d) => {
          if (d.parent && d.parent.type === 'atrule') return;
          const phys = physical(d);
          if (!phys) return;
          for (const [prop, value, important] of phys) d.cloneBefore({ prop, value, important });
        });
      };
      root.walkRules((rule) => {
        if (rule.parent && rule.parent.type === 'atrule' && /keyframes/i.test(rule.parent.name)) return;
        if (rule.selector.includes('.no-where') || rule.selector.includes('.no-translate') || rule.selector.includes('.no-aspect') || rule.selector.includes('.no-flexgap')) return;
        const sels = rule.selectors;

        // :where() / :is()
        if (/:where\(|:is\(/.test(rule.selector)) {
          // Plain selectors where they can be written (lowerSelector), else the old :-webkit-any().
          const lowered = sels.map((s) => lowerSelector(s));
          const flat = lowered.some((l) => l === false) ? sels.map(unwrapWhere) : lowered.flat();
          if (flat.length) {
            const clone = rule.clone({ selectors: flat.map((s) => gate('no-where', s)) });
            added.push([rule, clone]);
          }
        }

        const decls = {};
        rule.each((n) => { if (n.type === 'decl') decls[n.prop] = n; });

        // min() / max() / clamp()
        const math = [];
        rule.each((n) => { if (n.type === 'decl' && MATH.test(n.value)) math.push(n); });
        if (math.length) {
          const plain = sels.flatMap((s) => {
            if (!/:where\(|:is\(/.test(s)) return [s];
            const l = lowerSelector(s);
            return l === false ? [] : l.map((x) => gate('no-where', x));
          });
          if (plain.length) {
            const at = new AtRule({ name: 'supports', params: 'not (width: min(1px, 2px))' });
            const clone = new Rule({ selectors: plain });
            for (const n of math) clone.append(n.clone({ value: withoutMath(n.value) }));
            at.append(clone);
            added.push([rule, at]);
          }
        }

        // translate / scale / rotate -> transform
        if (decls.translate || decls.scale || decls.rotate) {
          const fns = [];
          if (decls.translate) fns.push('translate(var(--tw-translate-x, 0), var(--tw-translate-y, 0))');
          if (decls.rotate) fns.push(`rotate(${decls.rotate.value})`);
          if (decls.scale) fns.push('scale(var(--tw-scale-x, 1), var(--tw-scale-y, 1))');
          const clone = new Rule({ selectors: sels.map((s) => gate('no-translate', s)) });
          clone.append(new Declaration({ prop: 'transform', value: fns.join(' ') }));
          added.push([rule, clone]);
        }

        // gap -> --pc-gx / --pc-gy on the container's children, which the direction rules below
        // turn into margins. Set on the children themselves: a child that is a flex container too
        // keeps the value its container gives it.
        if ((decls.gap || decls['column-gap'] || decls['row-gap']) && !rule.selector.includes('grid')) {
          const gapParts = decls.gap ? parts(decls.gap.value) : [];
          const clone = new Rule({ selectors: sels.map((s) => gate('no-flexgap', s) + ' > *') });
          const gx = decls['column-gap']?.value ?? gapParts[gapParts.length - 1];
          const gy = decls['row-gap']?.value ?? gapParts[0];
          if (gx && (decls.gap || decls['column-gap'])) clone.append(new Declaration({ prop: '--pc-gx', value: gx }));
          if (gy && (decls.gap || decls['row-gap'])) clone.append(new Declaration({ prop: '--pc-gy', value: gy }));
          added.push([rule, clone]);
          hasGap = true;
        }

        // 100dvh / 100svh: 100vh first
        rule.each((n) => {
          if (n.type === 'decl' && /\b\d+(?:\.\d+)?[ds]vh\b/.test(n.value) && !/^var\(/.test(n.value)) {
            n.cloneBefore({ value: n.value.replace(/(\d+(?:\.\d+)?)[ds]vh\b/g, '$1vh') });
          }
        });
      });
      // Each fallback right after its rule, inside the same @media / @supports.
      for (let i = added.length - 1; i >= 0; i--) added[i][0].after(added[i][1]);

      // Tailwind's starting values for its variables, for browsers without @property.
      root.walkAtRules('supports', (at) => {
        if (!/-webkit-hyphens/.test(at.params)) return;
        at.walkRules((r) => {
          if (!r.selector.includes('*')) return;
          const clone = r.clone({ selectors: ['html.no-atprop', '.no-atprop *', '.no-atprop :before', '.no-atprop :after'] });
          at.after(clone);
        });
      });

      // Gap as margins: each flex child after the first, left in a row, top in a column; the
      // direction follows the element's flex-row / flex-col classes at each breakpoint. Unbumped
      // (unlayered) rules, so a child's own margin utility (ml-auto...) still wins.
      // Their weight: the layer flattening (postcss.config.mjs) gives layered rules ID-level
      // weight (:not(#\#)), base 2 and utilities 4. Three: above the base reset (margin: 0), under
      // utilities (a child's ml-auto wins). Added once, to the CSS that has the gap utilities.
      const W = `:not(#${BS}#)`.repeat(3);
      const gapRules = [
        // Children of a flex container without a gap class get 0 (the bumped gap rules win).
        [`.no-flexgap .flex${W} > *, .no-flexgap .inline-flex${W} > *`, '--pc-gx: 0; --pc-gy: 0'],
        [`.no-flexgap .flex${W} > * + *, .no-flexgap .inline-flex${W} > * + *`, 'margin-left: var(--pc-gx, 0)'],
        [`.no-flexgap .flex.flex-col${W} > * + *, .no-flexgap .inline-flex.flex-col${W} > * + *`, 'margin-left: 0; margin-top: var(--pc-gy, 0)'],
      ];
      if (!hasGap) return finishLogical();
      root.append(...gapRules.map(([sel, body]) => postcssParse(`${sel}{${body}}`)));
      for (const [bp, min] of [['sm', '40rem'], ['md', '48rem'], ['lg', '64rem'], ['xl', '80rem'], ['2xl', '96rem']]) {
        // A class may not start with a digit unescaped: 2xl is written  xl, as Tailwind does.
        const cls = /^\d/.test(bp) ? `${BS}3${bp[0]} ${bp.slice(1)}` : bp;
        root.append(postcssParse(`@media (min-width: ${min}) {
          .no-flexgap .flex.${cls}${BS}:flex-row${W} > * + * { margin-top: 0; margin-left: var(--pc-gx, 0) }
          .no-flexgap .flex.${cls}${BS}:flex-col${W} > * + * { margin-left: 0; margin-top: var(--pc-gy, 0) }
        }`));
      }

      finishLogical();
    },
  };
}
legacyFallbacks.postcss = true;
