// The Web Vitals library's only way in (D-109): imported lazily, after the page has loaded, so it is
// its own chunk, which `pnpm budgets` names and keeps out of every first load.
export { onCLS, onINP, onLCP } from 'web-vitals';
