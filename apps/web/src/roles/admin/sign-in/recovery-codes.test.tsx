import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatDate } from '../../../platform/i18n/format.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { RECOVERY_CODES } from '../../../testing/api.ts';
import { CODES_FILE_NAME, codesFile, RecoveryCodes } from './recovery-codes.tsx';

const NOW = new Date('2026-12-13T10:00:00Z');

function setup() {
  const onContinue = vi.fn();
  render(<RecoveryCodes codes={RECOVERY_CODES} onContinue={onContinue} now={() => NOW} />);
  return { onContinue };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the recovery codes (design 4.4)', () => {
  it('lists every code, spelled out for a screen reader', () => {
    setup();
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(RECOVERY_CODES.length);
    const first = RECOVERY_CODES[0] as string;
    expect(items[0]?.querySelector('[aria-hidden="true"][dir="ltr"]')?.textContent).toBe(first);
    expect(items[0]?.querySelector('.sr-only')?.textContent).toBe([...first].join(' '));
  });

  it('keeps «متابعة» inactive and guards leaving until the box is ticked', () => {
    const { onContinue } = setup();
    const next = screen.getByRole('button', { name: strings.mfa.continue });
    const leave = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(leave()).toBe(true);
    fireEvent.click(next);
    expect(onContinue).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText(strings.mfa.savedCodes));
    expect(leave()).toBe(false);
    fireEvent.click(next);
    expect(onContinue).toHaveBeenCalledOnce();
  });

  it('copies the codes, one per line, and says when the clipboard refuses', async () => {
    setup();
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: strings.mfa.copyCodes }));
    });
    expect(writeText).toHaveBeenCalledWith(RECOVERY_CODES.join('\n'));
    expect(screen.getByText(strings.mfa.codesCopied)).toBeTruthy();
    writeText.mockRejectedValueOnce(new Error('denied'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: strings.mfa.copyCodes }));
    });
    expect(screen.getByText(strings.mfa.copyCodesFailed)).toBeTruthy();
  });

  it('downloads a text file made in the page, then releases it', async () => {
    vi.useFakeTimers();
    setup();
    const create = vi.fn((_blob: Blob) => 'blob:local');
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    const clicked = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      expect(this.download).toBe(CODES_FILE_NAME);
      expect(this.href).toBe('blob:local');
    });
    fireEvent.click(screen.getByRole('button', { name: strings.mfa.downloadCodes }));
    expect(clicked).toHaveBeenCalledOnce();
    expect(await create.mock.calls[0]?.[0].text()).toBe(codesFile(RECOVERY_CODES, NOW));
    expect(revoke).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(revoke).toHaveBeenCalledWith('blob:local');
    vi.useRealTimers();
  });

  it('prints with the browser', () => {
    setup();
    const print = vi.fn();
    Object.defineProperty(window, 'print', { value: print, configurable: true });
    fireEvent.click(screen.getByRole('button', { name: strings.mfa.printCodes }));
    expect(print).toHaveBeenCalledOnce();
  });

  it('writes a title, the date and the numbered codes, and nothing that names the account', () => {
    const text = codesFile(['AAA', 'BBB'], NOW);
    expect(text).toBe(
      `${strings.mfa.codesFileTitle}\r\n${formatDate(NOW)}\r\n\r\n1. AAA\r\n2. BBB\r\n`,
    );
  });
});
