/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        display: ['"Plus Jakarta Sans"', 'system-ui', 'sans-serif'],
        sans: ['Inter', 'system-ui', 'sans-serif'],
      },
      colors: {
        lavender: {
          50: '#F8F5FF',
          100: '#EDE7FF',
          200: '#ECE6FB',
          300: '#DDD2FA',
        },
        violetBrand: {
          500: '#8B5CF6',
          600: '#7C4DFF',
          700: '#6D4AE0',
        },
      },
      boxShadow: {
        card: '0 12px 32px -12px rgba(109, 74, 224, 0.14), 0 2px 8px -2px rgba(109, 74, 224, 0.06)',
        glow: '0 20px 50px -12px rgba(124, 77, 255, 0.28)',
      },
      borderRadius: {
        card: '24px',
        btn: '14px',
      },
    },
  },
  plugins: [],
};
