import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Link, RouterProvider, usePath } from './react.tsx';
import { createBrowserHistory } from './router.ts';

function Where() {
  return <p data-testid="path">{usePath()}</p>;
}

function setup() {
  window.history.replaceState(null, '', '/');
  const history = createBrowserHistory(window);
  render(
    <RouterProvider history={history}>
      <Where />
      <Link to="/results">results</Link>
    </RouterProvider>,
  );
  return history;
}

describe('router bindings', () => {
  it('navigates on a plain click and re-renders the path', () => {
    setup();
    fireEvent.click(screen.getByRole('link', { name: 'results' }));
    expect(screen.getByTestId('path').textContent).toBe('/results');
  });

  it('leaves modified clicks to the browser', () => {
    setup();
    const link = screen.getByRole('link', { name: 'results' });
    expect(link.getAttribute('href')).toBe('/results');
    fireEvent.click(link, { ctrlKey: true });
    expect(screen.getByTestId('path').textContent).toBe('/');
  });

  it('fails loudly outside a provider', () => {
    expect(() => render(<Where />)).toThrow('useRouter outside RouterProvider');
  });
});
