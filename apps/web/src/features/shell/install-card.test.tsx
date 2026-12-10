import { act, fireEvent, render, screen } from '@testing-library/react';
import axe from 'axe-core';
import { describe, expect, it } from 'vitest';
import { strings } from '../../platform/i18n/strings.ts';
import type { InstallKind } from '../../platform/pwa/install.ts';
import { fakeInstall } from '../../testing/install.ts';
import { InstallCard } from './install-card.tsx';

const copy = strings.install;
const card = () => screen.queryByRole('region', { name: copy.title });

describe('InstallCard (design §5.4, V7, V10)', () => {
  it.each(['none'] as const)('shows nothing for %s', (kind) => {
    render(<InstallCard install={fakeInstall(kind)} />);
    expect(card()).toBeNull();
  });

  it('shows nothing once dismissed on this device', () => {
    render(<InstallCard install={fakeInstall('ios', true)} />);
    expect(card()).toBeNull();
  });

  it('offers the browser’s prompt where there is one', () => {
    const install = fakeInstall('prompt');
    render(<InstallCard install={install} />);
    expect(card()).not.toBeNull();
    expect(screen.getByText(copy.lead)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: copy.install }));
    expect(install.install).toHaveBeenCalledOnce();
    expect(screen.queryByRole('list', { name: copy.steps })).toBeNull();
  });

  it('gives iOS the three steps and the sign-in warning', () => {
    render(<InstallCard install={fakeInstall('ios')} />);
    const steps = screen.getByRole('list', { name: copy.steps });
    expect([...steps.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      ...copy.iosSteps,
    ]);
    expect(screen.getByText(`${copy.iosRelogin} ${copy.iosCredentials}`)).toBeTruthy();
  });

  it('gives Android without a prompt the menu steps, and no iOS warning', () => {
    render(<InstallCard install={fakeInstall('manual')} />);
    const steps = screen.getByRole('list', { name: copy.steps });
    expect([...steps.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      ...copy.manualSteps,
    ]);
    expect(screen.queryByText(copy.iosRelogin, { exact: false })).toBeNull();
  });

  it('asks an in-app browser to open the link in Safari or Chrome', () => {
    render(<InstallCard install={fakeInstall('in-app')} />);
    expect(screen.getByText(copy.inApp)).toBeTruthy();
    expect(screen.queryByRole('list', { name: copy.steps })).toBeNull();
  });

  it('closes, and stays closed, with its named close button', () => {
    const install = fakeInstall('manual');
    render(<InstallCard install={install} />);
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: copy.close }));
    });
    expect(install.dismiss).toHaveBeenCalledOnce();
    expect(card()).toBeNull();
  });

  it('goes away when the app gets installed meanwhile', () => {
    const install = fakeInstall('prompt');
    render(<InstallCard install={install} />);
    act(() => install.set({ kind: 'none' }));
    expect(card()).toBeNull();
  });

  it.each(['prompt', 'ios', 'manual', 'in-app'] as const)(
    'has no accessibility violation (%s)',
    async (kind: InstallKind) => {
      const { container } = render(<InstallCard install={fakeInstall(kind)} />);
      const results = await axe.run(container, { rules: { region: { enabled: false } } });
      expect(results.violations.map((v) => v.id)).toEqual([]);
    },
  );
});

describe('the collapsed card on the login screen (V7)', () => {
  it.each(['ios', 'in-app'] as const)(
    'shows for %s, collapsed, with the guidance inside',
    (kind) => {
      const { container } = render(<InstallCard install={fakeInstall(kind)} collapsed />);
      const details = container.querySelector('details');
      expect(details?.open).toBe(false);
      expect(screen.getByText(copy.title).tagName).toBe('SUMMARY');
    },
  );

  it.each(['prompt', 'manual', 'none'] as const)('shows nothing for %s', (kind) => {
    render(<InstallCard install={fakeInstall(kind)} collapsed />);
    expect(card()).toBeNull();
  });
});
