import type { Config } from 'tailwindcss';
import plugin from 'tailwindcss/plugin';

import { EASE_MOVE, EASE_OUT } from './src/infra/motion';
import { signedFonts } from './src/infra/signed-fonts';

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  future: {
    hoverOnlyWhenSupported: true
  },
  theme: {
    borderRadius: {
      none: '0px',
      panel: 'var(--r-panel)',
      control: 'var(--r-control)',
      bubble: 'var(--r-bubble)',
      'bubble-outer': 'var(--r-bubble-outer)',
      'bubble-join': 'var(--r-bubble-join)',
      avatar: 'var(--r-avatar)',
      card: 'var(--r-card)',
      emote: 'var(--r-emote)',
      cell: 'var(--r-cell)'
    },
    boxShadow: {},
    extend: {
      colors: {
        background: 'rgb(var(--background) / <alpha-value>)',
        backgroundSecondary: 'rgb(var(--background-secondary) / <alpha-value>)',
        backgroundTertiary: 'rgb(var(--background-tertiary) / <alpha-value>)',
        textPrimary: 'rgb(var(--text-primary) / <alpha-value>)',
        textSecondary: 'rgb(var(--text-secondary) / <alpha-value>)',
        textTertiary: 'rgb(var(--text-tertiary) / <alpha-value>)',
        primaryBlue: 'rgb(var(--primary-color) / <alpha-value>)',
        ownBubble: 'rgb(var(--own-bubble) / <alpha-value>)',
        primaryBlueHover: 'rgb(var(--primary-color-hover) / <alpha-value>)',
        primaryStroke: 'rgb(var(--primary-stroke) / <alpha-value>)',
        secondaryStroke: 'rgb(var(--secondary-stroke) / <alpha-value>)',
        increase: 'rgb(var(--increase) / <alpha-value>)',
        increaseInk: 'color-mix(in srgb, rgb(var(--increase)) var(--increase-ink), black)',
        increaseHover: 'color-mix(in srgb, rgb(var(--increase)) 85%, black)',
        decrease: 'rgb(var(--decrease) / <alpha-value>)',
        caution: 'rgb(var(--caution) / <alpha-value>)'
      },
      transitionTimingFunction: {
        DEFAULT: EASE_OUT,
        out: EASE_OUT,
        move: EASE_MOVE
      },
      transitionDuration: {
        DEFAULT: '150ms'
      },
      fontFamily: {
        sans: ['"Geist Variable"', 'system-ui', 'sans-serif'],
        code: ['"Geist Mono Variable"', 'ui-monospace', 'monospace']
      },
      keyframes: {
        shake: {
          '0%, 100%': { transform: 'translateX(0)' },
          '20%, 60%': { transform: 'translateX(-4px)' },
          '40%, 80%': { transform: 'translateX(4px)' }
        },
        'side-search': {
          from: { opacity: '0', transform: 'translateX(2rem)' }
        },
        'update-in': {
          from: { opacity: '0', transform: 'translateY(8px) scale(0.97)' }
        },
        'update-sweep': {
          from: { transform: 'translateX(-100%)' },
          to: { transform: 'translateX(300%)' }
        },
        'update-breathe': {
          '0%, 100%': { opacity: '1' },
          '50%': { opacity: '0.45' }
        },
        'update-sheen': {
          from: { transform: 'translateX(-100%)' },
          to: { transform: 'translateX(200%)' }
        },
        'update-status': {
          from: { opacity: '0', transform: 'translateY(6px)' }
        },
        'attach-in': {
          from: { opacity: '0', transform: 'translateY(4px)' }
        },
        'strip-in': {
          from: { opacity: '0', transform: 'translateX(var(--from))' }
        },
        'strip-wait': {
          from: { opacity: '0' }
        },
        drain: {
          to: { transform: 'scaleX(0)' }
        },
        'feed-in': {
          '0%': { opacity: '0', transform: 'translateY(-100%)', backgroundColor: 'rgb(var(--increase) / 0.14)' },
          '25%': { opacity: '1', transform: 'none', backgroundColor: 'rgb(var(--increase) / 0.14)' }
        }
      },
      animation: {
        shake: 'shake 0.4s ease-in-out',
        'side-search': `side-search 140ms ${EASE_OUT}`,
        'update-in': `update-in 240ms ${EASE_OUT}`,
        'update-sweep': `update-sweep 1.4s ${EASE_MOVE} infinite`,
        'update-breathe': 'update-breathe 1.6s ease-in-out infinite',
        'update-sheen': 'update-sheen 1.8s ease-in-out infinite',
        'update-status': `update-status 260ms ${EASE_OUT}`,
        'attach-in': `attach-in 120ms ${EASE_OUT}`,
        'strip-in': `strip-in 200ms ${EASE_OUT}`,
        'strip-wait': 'strip-wait 150ms ease-out 300ms backwards',
        drain: 'drain 1s linear both',
        'feed-in': `feed-in 900ms ${EASE_OUT}`
      }
    }
  },
  plugins: [
    signedFonts,
    plugin(({ addVariant }) => {
      addVariant('tight', '@container (max-width: min(calc(14px + 3.7rem), 76px))');
      addVariant('soft', ':root[data-shape="soft"] &');
      addVariant('bubble', ':root[data-shape="bubble"] &');
      addVariant('slim', '@media (max-width: 767.98px) { [data-slim] &:where(:not([data-slim] dialog *)) }');
      addVariant('beside', ['@media (min-width: 1024px) { &:where(:not([data-chat] *, [data-chat])) }', '&:where([data-chat="beside"], [data-chat="beside"] *)']);
    })
  ]
} satisfies Config;
