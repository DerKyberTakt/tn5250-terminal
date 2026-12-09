import { afterEach, describe, expect, it } from 'vitest';
import { CopyMemory } from '../../src/webview/copyMemory';

const open: CopyMemory[] = [];
const memory = (name: string): CopyMemory => {
  const m = new CopyMemory(name);
  open.push(m);
  return m;
};
afterEach(() => {
  for (const m of open.splice(0)) m.close();
});

describe('copy on a double-byte screen, pasted back into a field', () => {
  it('the text this terminal copied is typed without the blanks that stand for shift characters', () => {
    const m = memory('t1');
    m.copied('A あ B い C', 'AあBいC');
    expect(m.forPaste('A あ B い C')).toBe('AあBいC');
  });

  it('line ends the clipboard changed do not matter; text from anywhere else is pasted as it is', () => {
    const m = memory('t2');
    m.copied('A あ\nB い', 'Aあ\nBい');
    expect(m.forPaste('A あ\r\nB い\r\n')).toBe('Aあ\nBい');
    expect(m.forPaste('A あ B')).toBe('A あ B');
  });

  it('a copy without shift characters is not remembered, and forgets the one before', () => {
    const m = memory('t3');
    m.copied('A あ', 'Aあ');
    m.copied('PLAIN', 'PLAIN');
    expect(m.forPaste('A あ')).toBe('A あ');
  });

  it('another terminal of the same program hears of the copy', async () => {
    const a = memory('t4');
    const b = memory('t4');
    a.copied('A あ B', 'AあB');
    await new Promise((r) => setTimeout(r, 20));
    expect(b.forPaste('A あ B')).toBe('AあB');
    a.copied('PLAIN', 'PLAIN');
    await new Promise((r) => setTimeout(r, 20));
    expect(b.forPaste('A あ B')).toBe('A あ B');
  });
});
