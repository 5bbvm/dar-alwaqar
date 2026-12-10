import { describe, expect, it } from 'vitest';
import { createServices } from './bootstrap.ts';

describe('createServices', () => {
  it('wires the services to the page, with the session not yet known', () => {
    const services = createServices(window);
    expect(services.session.get()).toEqual({ status: 'loading' });
    expect(services.history.path()).toBe(window.location.pathname);
    expect(Object.keys(services.layouts).sort()).toEqual(['admin', 'parent', 'student', 'teacher']);
  });
});
