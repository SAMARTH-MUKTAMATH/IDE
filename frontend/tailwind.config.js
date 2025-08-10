/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/**/*.{html,js,svelte,ts}'],
  theme: {
    extend: {
      colors: {
        // IDE-specific colors for better theming
        'editor-bg': '#1e1e1e',
        'sidebar-bg': '#252526',
        'panel-bg': '#2d2d30',
        'border-color': '#3e3e42',
      }
    }
  },
  plugins: []
}
