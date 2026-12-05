export default {
  content: ['./src/**/*.{astro,js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Manrope', 'ManropeFallback', 'Noto Sans TC Variable', 'sans-serif'],
      },
      colors: {
        villa: {
          lightest: '#406D61',
          midLight: '#224B40',
          mid: '#133129',
          midDark: '#081F1C',
          darkest: '#021010',
          cream: '#dfd8c8',
        },
      },
    },
  },
  plugins: [],
};
