import plugin from 'tailwindcss/plugin.js';

export const signedFonts = plugin(({ addBase, matchUtilities, theme }) => {
  const listOf = (fonts: string | string[]) => [fonts].flat().join(', ');
  const sans = listOf(theme('fontFamily.sans'));
  const signed = (fonts: string | string[]) => {
    const own = listOf(fonts);
    const withFont = (font: string) => own.replace(/, (?=[^,]+$)/, `, ${font}, `);
    const [named, wide] = [withFont('Signs'), withFont('Wide Signs')];
    const inSans = own === sans;
    return { '--unsigned': own, '--signed': named, '--signed-sans': inSans ? named : own, '--wide': wide, '--wide-sans': inSans ? wide : own };
  };
  addBase({ 'code, kbd, samp, pre': signed(theme('fontFamily.mono')) });
  matchUtilities({ font: signed }, { values: theme('fontFamily'), type: 'lookup' });
});
