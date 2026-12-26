import plugin from 'tailwindcss/plugin.js';

export const signedFonts = plugin(({ addBase, matchUtilities, theme }) => {
  const listOf = (fonts: string | string[]) => [fonts].flat().join(', ');
  const sans = listOf(theme('fontFamily.sans'));
  const signed = (fonts: string | string[]) => {
    const own = listOf(fonts);
    const named = own.replace(/, (?=[^,]+$)/, ', Signs, ');
    return { '--signed': named, '--signed-sans': own === sans ? named : own };
  };
  addBase({ 'code, kbd, samp, pre': signed(theme('fontFamily.mono')) });
  matchUtilities({ font: signed }, { values: theme('fontFamily'), type: 'lookup' });
});
