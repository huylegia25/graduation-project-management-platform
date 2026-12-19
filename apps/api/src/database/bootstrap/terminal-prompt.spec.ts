import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createTerminalPrompt } from './terminal-prompt.js';

// A PassThrough that claims to be a TTY exercises readline's real terminal
// code path (key handling, raw mode) with synthetic keystrokes only.
function fakeTerminal(isTTY: boolean) {
  const input = new PassThrough() as unknown as NodeJS.ReadStream & {
    rawModes: boolean[];
  };
  input.isTTY = isTTY;
  input.rawModes = [];
  input.setRawMode = (mode: boolean) => {
    input.rawModes.push(mode);
    return input;
  };
  const chunks: string[] = [];
  const output = new PassThrough() as unknown as NodeJS.WriteStream;
  output.on('data', (chunk: Buffer) => chunks.push(chunk.toString()));
  const typed = (text: string) =>
    new Promise<void>((resolve) => {
      setImmediate(() => {
        input.write(text);
        resolve();
      });
    });
  return { input, output, typed, text: () => chunks.join('') };
}

/**
 * Minimal terminal screen: cursor-to-column (CSI n G), clear-to-end (CSI 0 J),
 * CR/LF and printable characters. Enough to see what a user would see.
 */
function renderScreen(raw: string): string[] {
  const lines = [''];
  let col = 0;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === '\u001b' && raw[i + 1] === '[') {
      const match = /^.\[(\d*)([A-Za-z])/.exec(raw.slice(i));
      if (match) {
        const n = match[1] === '' ? undefined : Number(match[1]);
        const line = lines[lines.length - 1];
        if (match[2] === 'G') {
          col = Math.max(0, (n ?? 1) - 1);
        } else if (match[2] === 'J') {
          lines[lines.length - 1] = line.slice(0, col);
        }
        i += match[0].length - 1;
        continue;
      }
    }
    if (ch === '\r') {
      col = 0;
    } else if (ch === '\n') {
      lines.push('');
      col = 0;
    } else {
      const line = lines[lines.length - 1].padEnd(col, ' ');
      lines[lines.length - 1] = line.slice(0, col) + ch + line.slice(col + 1);
      col += 1;
    }
  }
  return lines;
}

describe('terminal prompt (synthetic keystrokes)', () => {
  it('keeps the prompt text visible while waiting for input', async () => {
    const t = fakeTerminal(true);
    const prompt = createTerminalPrompt(t.input, t.output);
    const email = prompt.ask('Platform Administrator email: ');
    await t.typed('');
    expect(renderScreen(t.text()).at(-1)?.trimEnd()).toBe(
      'Platform Administrator email:',
    );
    await t.typed('ab');
    expect(renderScreen(t.text()).at(-1)).toContain('email: ab');
    await t.typed('\r');
    await email;

    const secret = prompt.askSecret('Initial password: ');
    await t.typed('');
    expect(renderScreen(t.text()).at(-1)?.trimEnd()).toBe('Initial password:');
    await t.typed('hidden\r');
    await secret;
    expect(renderScreen(t.text()).join('\n')).not.toContain('hidden');
    prompt.close();
  });

  it('does not echo secrets, honours backspace, and ends on Enter', async () => {
    const t = fakeTerminal(true);
    const prompt = createTerminalPrompt(t.input, t.output);
    const pending = prompt.askSecret('Secret: ');
    await t.typed('xyz\u007f\u007fq\r');
    expect(await pending).toBe('xq');
    expect(t.text()).toContain('Secret: ');
    expect(t.text()).not.toMatch(/[xyzq]/);
    prompt.close();
  });

  it('echoes ordinary answers and confirms two secrets independently', async () => {
    const t = fakeTerminal(true);
    const prompt = createTerminalPrompt(t.input, t.output);
    const name = prompt.ask('Name: ');
    await t.typed('Ada\r');
    expect(await name).toBe('Ada');
    expect(t.text()).toContain('Ada');

    const first = prompt.askSecret('One: ');
    await t.typed('hunter\r');
    const second = prompt.askSecret('Two: ');
    await t.typed('hunter\r');
    expect([await first, await second]).toEqual(['hunter', 'hunter']);
    expect(t.text()).not.toContain('hunter');
    prompt.close();
  });

  it('keeps trailing secret input muted and rejects the next prompt', async () => {
    const t = fakeTerminal(true);
    const prompt = createTerminalPrompt(t.input, t.output);
    const secret = prompt.askSecret('Secret: ');
    await t.typed('hidden\rtrailing');
    expect(await secret).toBe('hidden');
    await expect(prompt.askSecret('Confirm: ')).rejects.toMatchObject({
      code: 'ABORTED',
    });
    await expect(prompt.ask('Name: ')).rejects.toMatchObject({
      code: 'ABORTED',
    });
    expect(t.text()).not.toMatch(/hidden|trailing/);
    prompt.close();
  });

  it('rejects on Ctrl+C and restores raw mode', async () => {
    const t = fakeTerminal(true);
    const prompt = createTerminalPrompt(t.input, t.output);
    const pending = prompt.askSecret('Secret: ');
    const rejected = expect(pending).rejects.toMatchObject({ code: 'ABORTED' });
    await t.typed('abc\u0003');
    await rejected;
    expect(t.input.rawModes.at(-1)).toBe(false);
    await expect(prompt.ask('Again: ')).rejects.toMatchObject({
      code: 'ABORTED',
    });
    expect(t.text()).not.toMatch(/abc/);
  });

  it('restores raw mode when closed normally', () => {
    const t = fakeTerminal(true);
    const prompt = createTerminalPrompt(t.input, t.output);
    prompt.close();
    expect(t.input.rawModes).toContain(true);
    expect(t.input.rawModes.at(-1)).toBe(false);
  });

  it('rejects secrets from a non-interactive input', async () => {
    const t = fakeTerminal(false);
    const prompt = createTerminalPrompt(t.input, t.output);
    await expect(prompt.askSecret('Secret: ')).rejects.toMatchObject({
      code: 'NON_INTERACTIVE',
    });
    prompt.close();
  });
});
