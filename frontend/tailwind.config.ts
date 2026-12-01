import type { Config } from 'tailwindcss';

const config: Config = {
  darkMode: ['class'],
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        border: 'hsl(var(--border))',
        input: 'hsl(var(--input))',
        ring: 'hsl(var(--ring))',
        background: 'hsl(var(--background))',
        foreground: 'hsl(var(--foreground))',
        primary: {
          DEFAULT: 'hsl(var(--primary))',
          foreground: 'hsl(var(--primary-foreground))',
        },
        secondary: {
          DEFAULT: 'hsl(var(--secondary))',
          foreground: 'hsl(var(--secondary-foreground))',
        },
        muted: {
          DEFAULT: 'hsl(var(--muted))',
          foreground: 'hsl(var(--muted-foreground))',
        },
        card: {
          DEFAULT: 'hsl(var(--card))',
          foreground: 'hsl(var(--card-foreground))',
        },
        destructive: {
          DEFAULT: 'hsl(var(--destructive))',
          foreground: 'hsl(var(--destructive-foreground))',
        },
        ok: 'hsl(var(--ok))',
        warn: 'hsl(var(--warn))',
        info: 'hsl(var(--info))',
        // A triagem da Central (os 5 níveis — `globals.css`): `bg-n1-bg text-n1-ink border-n1-faixa`…
        n1: { bg: 'var(--n1-bg)', ink: 'var(--n1-ink)', faixa: 'var(--n1-faixa)' },
        n2: { bg: 'var(--n2-bg)', ink: 'var(--n2-ink)', faixa: 'var(--n2-faixa)' },
        n3: { bg: 'var(--n3-bg)', ink: 'var(--n3-ink)', faixa: 'var(--n3-faixa)' },
        n4: { bg: 'var(--n4-bg)', ink: 'var(--n4-ink)', faixa: 'var(--n4-faixa)' },
        n5: { bg: 'var(--n5-bg)', ink: 'var(--n5-ink)', faixa: 'var(--n5-faixa)' },
      },
      borderRadius: {
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 2px)',
        sm: 'calc(var(--radius) - 4px)',
      },
      fontFamily: {
        sans: ['var(--font-sans)', 'system-ui', 'sans-serif'],
        display: ['var(--font-display)', 'var(--font-sans)', 'sans-serif'],
        mono: ['var(--font-mono)', 'ui-monospace', 'monospace'],
      },
    },
  },
  plugins: [require('tailwindcss-animate')],
};

export default config;
