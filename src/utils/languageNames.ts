/**
 * For browsers without Intl.DisplayNames (before Chrome 81, Safari 14.1), loaded only there: the
 * languages the server knows (its content/titleClean.ts), named as Intl.DisplayNames names them.
 */
const names: Record<string, string> = {
  en: 'English', hi: 'Hindi', ta: 'Tamil', te: 'Telugu', ml: 'Malayalam', kn: 'Kannada', bn: 'Bangla', mr: 'Marathi',
  gu: 'Gujarati', pa: 'Punjabi', ur: 'Urdu', or: 'Odia', as: 'Assamese', ne: 'Nepali', si: 'Sinhala', th: 'Thai',
  ko: 'Korean', ja: 'Japanese', zh: 'Chinese', es: 'Spanish', fr: 'French', de: 'German', it: 'Italian', pt: 'Portuguese',
  ru: 'Russian', ar: 'Arabic', tr: 'Turkish', vi: 'Vietnamese', id: 'Indonesian', ms: 'Malay', tl: 'Filipino', nl: 'Dutch',
  pl: 'Polish', sv: 'Swedish', fa: 'Persian', he: 'Hebrew', el: 'Greek', cs: 'Czech', ro: 'Romanian', hu: 'Hungarian',
  uk: 'Ukrainian', da: 'Danish', fi: 'Finnish', no: 'Norwegian',
};
export default names;
