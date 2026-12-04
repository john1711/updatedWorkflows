// Brand scales are stored as finished hex values behind CSS variables (e.g. --gold-200: #efdd97).
// Tailwind v3 can't inject an alpha channel into a hex var, so `/opacity` modifiers (text-gold-200/90)
// would otherwise be dropped. This replicates Tailwind v4's behaviour by resolving the modifier
// through color-mix(), so `text-gold-200/90`, `bg-navy-800/40`, etc. work like in the prototype.
const withAlpha = (cssVar) => ({ opacityValue } = {}) =>
  opacityValue === undefined
    ? `var(${cssVar})`
    : `color-mix(in srgb, var(${cssVar}) calc(${opacityValue} * 100%), transparent)`;

// Builds { 50: fn, 100: fn, ... } for a brand scale so every shade supports opacity modifiers.
const brandScale = (name, shades) =>
  Object.fromEntries(shades.map((s) => [s, withAlpha(`--${name}-${s}`)]));

const BRAND_SHADES = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900];

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: ['class'],
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    container: {
      center: true,
      padding: '2rem',
      screens: { '2xl': '1400px' },
    },
    extend: {
      spacing: {
        '4.5': '1.125rem',
        '13': '3.25rem',
        '15': '3.75rem',
        '18': '4.5rem',
      },
      backdropBlur: { xs: '2px' },
      colors: {
        border: withAlpha('--border'),
        input: withAlpha('--input'),
        ring: withAlpha('--ring'),
        background: withAlpha('--background'),
        foreground: withAlpha('--foreground'),
        primary: {
          DEFAULT: withAlpha('--primary'),
          foreground: withAlpha('--primary-foreground'),
        },
        secondary: {
          DEFAULT: withAlpha('--secondary'),
          foreground: withAlpha('--secondary-foreground'),
        },
        destructive: {
          DEFAULT: withAlpha('--destructive'),
          foreground: withAlpha('--destructive-foreground'),
        },
        muted: {
          DEFAULT: withAlpha('--muted'),
          foreground: withAlpha('--muted-foreground'),
        },
        accent: {
          DEFAULT: withAlpha('--accent'),
          foreground: withAlpha('--accent-foreground'),
        },
        popover: {
          DEFAULT: withAlpha('--popover'),
          foreground: withAlpha('--popover-foreground'),
        },
        card: {
          DEFAULT: withAlpha('--card'),
          foreground: withAlpha('--card-foreground'),
        },
        sidebar: {
          DEFAULT: withAlpha('--sidebar'),
          foreground: withAlpha('--sidebar-foreground'),
          primary: withAlpha('--sidebar-primary'),
          'primary-foreground': withAlpha('--sidebar-primary-foreground'),
          accent: withAlpha('--sidebar-accent'),
          'accent-foreground': withAlpha('--sidebar-accent-foreground'),
          border: withAlpha('--sidebar-border'),
          ring: withAlpha('--sidebar-ring'),
        },
        'chart-1': withAlpha('--chart-1'),
        'chart-2': withAlpha('--chart-2'),
        'chart-3': withAlpha('--chart-3'),
        'chart-4': withAlpha('--chart-4'),
        'chart-5': withAlpha('--chart-5'),
        gold: {
          DEFAULT: withAlpha('--gold'),
          foreground: withAlpha('--gold-foreground'),
          ...brandScale('gold', BRAND_SHADES),
        },
        navy: brandScale('navy', BRAND_SHADES),
        success: {
          DEFAULT: withAlpha('--success'),
          foreground: withAlpha('--success-foreground'),
          ...brandScale('success', [50, 100, 500, 700]),
        },
        warning: {
          DEFAULT: withAlpha('--warning'),
          foreground: withAlpha('--warning-foreground'),
          ...brandScale('warning', [50, 100, 500, 700]),
        },
        error: brandScale('error', [50, 100, 500, 700]),
        info: {
          DEFAULT: withAlpha('--info'),
          foreground: withAlpha('--info-foreground'),
          ...brandScale('info', [50, 100, 500, 700]),
        },
      },
      fontFamily: {
        sans: ['var(--font-sans)'],
        serif: ['var(--font-serif)'],
        mono: ['var(--font-mono)'],
      },
      borderRadius: {
        xs: 'var(--radius-xs)',
        sm: 'var(--radius-sm)',
        md: 'var(--radius-md)',
        lg: 'var(--radius-lg)',
        xl: 'var(--radius-xl)',
        '2xl': 'var(--radius-2xl)',
      },
      boxShadow: {
        1: 'var(--shadow-1)',
        2: 'var(--shadow-2)',
        3: 'var(--shadow-3)',
        4: 'var(--shadow-4)',
        5: 'var(--shadow-5)',
        xs: 'var(--shadow-1)',
        sm: 'var(--shadow-2)',
        md: 'var(--shadow-3)',
        lg: 'var(--shadow-4)',
        xl: 'var(--shadow-5)',
        // Rules drawn as shadows, where a border would change the box size:
        // the drop indicator on a reorder target, and the bottom rule a sticky
        // table header loses when the table collapses its borders.
        'drop-above': 'inset 0 2px 0 0 var(--primary)',
        'drop-below': 'inset 0 -2px 0 0 var(--primary)',
        'head-rule': 'inset 0 -1px 0 0 var(--border)',
      },
      keyframes: {
        'accordion-down': {
          from: { height: '0' },
          to: { height: 'var(--radix-accordion-content-height)' },
        },
        'accordion-up': {
          from: { height: 'var(--radix-accordion-content-height)' },
          to: { height: '0' },
        },
      },
      animation: {
        'accordion-down': 'accordion-down 0.2s ease-out',
        'accordion-up': 'accordion-up 0.2s ease-out',
      },
    },
  },
  plugins: [require('tailwindcss-animate')],
};
