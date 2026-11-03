/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg:       '#202124',
        surface:  '#292a2d',
        surface2: '#35363a',
        border:   '#3c4043',
        accent:   '#4fb8e0',
        muted:    '#9aa0a6',
        pass:     '#81c995',
        fail:     '#f28b82',
        warn:     '#e0c04f',
      },
    },
  },
  plugins: [],
}
