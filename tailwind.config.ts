import type { Config } from 'tailwindcss';

const config: Config = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        bordeaux: {
          DEFAULT: '#671B35',
          primary: '#671B35',
          institutional: '#800020',
          secondary: '#8C3453',
          deep: '#4B1226',
          light: '#F3E5EA',
          tint: '#FDF8F9',
        },
        gold: {
          DEFAULT: '#D4AF37',
          dark: '#B8860B',
          soft: '#F7F1DD',
          muted: '#9A7418',
        },
        surface: {
          DEFAULT: '#FFFFFF',
          secondary: '#F7F1F3',
          subtle: '#FBF8F9',
          border: '#E7DCE0',
        },
        ink: {
          DEFAULT: '#241B1F',
          secondary: '#75666D',
          muted: '#8F8187',
        },
      },
      fontFamily: {
        serif: ['var(--font-editorial)', 'Georgia', '"Times New Roman"', 'serif'],
        sans: ['var(--font-sans)', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['var(--font-mono)', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      boxShadow: {
        subtle: '0 1px 2px rgba(36, 27, 31, 0.05), 0 4px 12px rgba(36, 27, 31, 0.04)',
        elevated: '0 2px 6px rgba(36, 27, 31, 0.06), 0 12px 28px rgba(36, 27, 31, 0.07)',
      },
      borderRadius: {
        control: '8px',
        card: '12px',
        panel: '16px',
      },
    },
  },
  plugins: [],
};

export default config;
