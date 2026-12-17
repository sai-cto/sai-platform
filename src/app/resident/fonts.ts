/**
 * The portal's type, served from here (no request to a font service). SIL Open Font License 1.1.
 * Beside its colours (resident-theme.css), not in the module: the server's start-up code loads the
 * module registry, and cannot load fonts.
 */
import localFont from 'next/font/local';

const montserrat = localFont({ src: './fonts/montserrat-latin-wght-normal.woff2', variable: '--font-montserrat', weight: '100 900', display: 'swap' });
const figtree = localFont({ src: './fonts/figtree-latin-wght-normal.woff2', variable: '--font-figtree', weight: '300 900', display: 'swap' });

export const fontClass = `${montserrat.variable} ${figtree.variable}`;
