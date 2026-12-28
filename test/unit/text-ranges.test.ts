import { describe, it, expect } from 'vitest';
import vm from 'node:vm';
import { TEXT_CONTENTS_JSX, TEXT_RANGES_JSX, textRangesSchema } from '../../src/tools/modify/shared.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
const RED = { type: 'rgb' as const, r: 255, g: 0, b: 0 };

function setup(contents: string, ignoreWrites = false) {
  const chars = [...Array(contents.length)].map(() => ({ size: 10, textFont: { name: 'Regular' }, fillColor: null as any }));
  const range = (start: number) => ({
    length: 1,
    get contents() { return contents.slice(start, start + this.length); },
    get characterAttributes() {
      const slice = chars.slice(start, start + this.length);
      return new Proxy({}, {
        get: (_t, k) => (slice[0] as any)[k],
        set: (_t, k, v) => { if (!ignoreWrites) slice.forEach((c) => { (c as any)[k] = v; }); return true; },
      });
    },
  });
  const tf = { contents, textRange: { characters: new Proxy({}, { get: (_t, k) => range(Number(k)) }) } };
  const ctx: any = {
    app: { textFonts: { getByName: (n: string) => { if (n === 'Missing') throw new Error('x'); return { name: n }; } } },
    fontNotFoundResult: (n: string) => ({ error: true, message: `Font '${n}' not found` }),
    createColor: (c: any) => c, colorToObject: (c: any) => c,
    paintMatches: (a: any, b: any) => JSON.stringify(a) === JSON.stringify(b),
    readTextWhole: (t: any, f: any) => f(t.textRange), describeTextReadError: (e: Error) => e.message,
  };
  vm.runInNewContext(TEXT_CONTENTS_JSX + TEXT_RANGES_JSX, ctx);
  const go = (specs: any[]) => {
    const { plan, error } = ctx.planTextRanges(contents, specs);
    if (error) return { error };
    const failed: any[] = []; const warnings: string[] = [];
    return { report: ctx.applyTextRanges(tf, contents, plan, failed, warnings), failed, warnings };
  };
  return { ctx, chars, go };
}
const sized = (chars: any[], size: number) => chars.flatMap((c, i) => (c.size === size ? [i] : []));

describe('toTextContents', () => {
  it.each([
    ['a\nb', 'a\rb'], ['a\\nb', 'a\rb'], ['a\r\nb', 'a\rb'], ['a\rb', 'a\rb'], ['a\\n\nb', 'a\r\rb'], ['plain', 'plain'],
  ])('%j → %j', (input, out) => {
    expect(setup('x').ctx.toTextContents(input)).toBe(out);
  });
});

describe('text_ranges', () => {
  it('省略時は一致するすべて、occurrence 指定時はその 1 つだけ', () => {
    const all = setup('ab x ab');
    expect(all.go([{ match: 'ab', font_size: 20 }]).report).toEqual([{ match: 'ab', styled: 2 }]);
    expect(sized(all.chars, 20)).toEqual([0, 1, 5, 6]);
    const one = setup('ab x ab');
    one.go([{ match: 'ab', occurrence: 2, font_size: 20 }]);
    expect(sized(one.chars, 20)).toEqual([5, 6]);
  });

  it('色・フォントを適用し、改行をまたぐ match も使える', () => {
    const t = setup('one\rtwo');
    expect(t.go([{ match: 'e\\nt', fill: RED, font_name: 'Bold' }])).toMatchObject({ failed: [], warnings: [] });
    expect(t.chars.map((c) => c.textFont.name)).toEqual(['Regular', 'Regular', 'Bold', 'Bold', 'Bold', 'Regular', 'Regular']);
  });

  it('見つからない文字・回数・フォントは適用前にエラー', () => {
    const t = setup('one two');
    expect(t.go([{ match: 'one', font_size: 20 }, { match: 'three', font_size: 5 }]).error.message).toContain('not found');
    expect(t.go([{ match: 'one', occurrence: 2, font_size: 5 }]).error.message).toContain('only 1 time');
    expect(t.go([{ match: 'one', font_name: 'Missing' }]).error.message).toContain('Missing');
    expect(sized(t.chars, 20)).toEqual([]);
  });

  it('反映されなければ failed に入る', () => {
    expect(setup('one', true).go([{ match: 'one', font_size: 20 }]).failed[0]).toMatchObject({ property: 'text_ranges[0]' });
  });

  it('つながった文字の途中で切れるときだけ警告する', () => {
    const text = 'બાળ મેળો વિદ્યાર્થી';
    expect(setup(text).go([{ match: 'મેળો', fill: RED }]).warnings).toEqual([]);
    expect(setup(text).go([{ match: 'મ', fill: RED }]).warnings).toHaveLength(1);
    expect(setup(text).go([{ match: 'દ્', fill: RED }]).warnings).toHaveLength(1);
    expect(setup('café one').go([{ match: 'caf', fill: RED }]).warnings).toEqual([]);
  });

  it('スタイル指定のない範囲は schema で断る', () => {
    expect(textRangesSchema.safeParse([{ match: 'a', occurrence: 1 }]).success).toBe(false);
    expect(textRangesSchema.safeParse([{ match: 'a', underline: false }]).success).toBe(true);
  });
});
