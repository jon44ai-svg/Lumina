import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Jon's rule: no native/default UI components. Guard the classes that
// were swept 2026-12-24 (native <select> picker, unstyled range).
const srcDir = join(process.cwd(), 'src');
const sources = readdirSync(srcDir, { recursive: true })
  .filter((f): f is string => typeof f === 'string' && /\.tsx?$/.test(f))
  .map((f) => ({ file: f, text: readFileSync(join(srcDir, f), 'utf8') }));
const styles = readFileSync(join(srcDir, 'styles.css'), 'utf8');

describe('no native UI elements', () => {
  it('has no <select> anywhere (custom Picker instead)', () => {
    for (const { file, text } of sources) {
      expect(text, file).not.toMatch(/<select[\s>]/);
    }
  });

  it('has no window confirm/alert dialogs', () => {
    for (const { file, text } of sources) {
      expect(text, file).not.toMatch(/(^|[^.\w])(confirm|alert)\s*\(/);
    }
  });

  it('custom-styles range track and thumb (webkit + moz)', () => {
    expect(styles).toContain('input[type=range]{-webkit-appearance:none');
    expect(styles).toContain('::-webkit-slider-thumb');
    expect(styles).toContain('::-webkit-slider-runnable-track');
    expect(styles).toContain('::-moz-range-thumb');
    expect(styles).toContain('::-moz-range-track');
    expect(styles).not.toContain('accent-color');
  });
});
