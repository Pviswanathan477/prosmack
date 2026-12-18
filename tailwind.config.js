/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        gallery: '#F5F5F7',
        obsidian: { DEFAULT: '#0D0E12', 800: '#1A1B21', 700: '#26272F', 600: '#3A3B45' },
        pine: { DEFAULT: '#14532D', 600: '#166534', 50: '#F0FDF4' },
        gold: '#F5B700',
        crimson: { DEFAULT: '#E10613', 600: '#C40511', 700: '#9E040E', 50: '#FEF2F2', 100: '#FDE3E4' },
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'Noto Sans Tamil', 'sans-serif'],
        serif: ['"Playfair Display"', 'Georgia', 'serif'],
      },
      boxShadow: { card: '0 1px 2px rgba(13,14,18,0.04), 0 4px 16px rgba(13,14,18,0.04)' },
    },
  },
  plugins: [],
};
