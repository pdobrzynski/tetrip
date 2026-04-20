/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg:       '#0f172a',
        surface:  '#1e293b',
        surface2: '#243447',
        border:   '#334155',
        accent:   '#60a5fa',
        muted:    '#64748b',
        pass:     '#34d399',
        fail:     '#f87171',
        warn:     '#fbbf24',
      },
    },
  },
  plugins: [],
}
