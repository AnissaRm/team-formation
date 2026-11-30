import { createTheme, type MantineColorsTuple } from '@mantine/core';
import '../components/tokens.css';
import '../components/components.css';

// D15: Mantine, themed with Lina's design tokens (src/components/tokens.css, Figma "01 · Tokens & Components").
// Shade 6 is the light-theme primary (#44598A), shade 2 the dark-theme primary (#AFC0E3).
const ekip: MantineColorsTuple = [
  '#EEF2F9',
  '#E3EAF5',
  '#AFC0E3',
  '#8FA4CF',
  '#6F86B6',
  '#566C9E',
  '#44598A',
  '#3A4D78',
  '#2F3F63',
  '#161D3A',
];

export const theme = createTheme({
  colors: { ekip },
  primaryColor: 'ekip',
  primaryShade: { light: 6, dark: 2 },
  fontFamily: 'Inter, system-ui, sans-serif',
  headings: {
    fontFamily: '"Source Serif 4 Variable", Georgia, serif',
    fontWeight: '600',
    sizes: {
      h1: { fontSize: '32px', lineHeight: '40px', fontWeight: '700' },
      h2: { fontSize: '24px', lineHeight: '32px' },
      h3: { fontSize: '20px', lineHeight: '28px' },
    },
  },
  radius: { xs: '4px', sm: '6px', md: '10px', lg: '10px', xl: '999px' },
  defaultRadius: 'sm',
  spacing: { xs: '4px', sm: '8px', md: '16px', lg: '24px', xl: '32px' },
  shadows: { md: 'var(--shadow-card)' },
  components: {
    Card: { defaultProps: { radius: 'md', shadow: 'md', withBorder: true } },
    Avatar: { defaultProps: { color: 'ekip' } },
  },
});
