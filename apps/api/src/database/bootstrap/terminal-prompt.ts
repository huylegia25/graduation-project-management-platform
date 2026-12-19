import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { BootstrapError, type PromptIo } from './bootstrap-platform-admin.js';

/**
 * Terminal prompts. Secrets are read through a muted output stream so they are
 * never echoed, and a non-interactive stdin is refused for them.
 */
export function createTerminalPrompt(
  input: NodeJS.ReadStream = process.stdin,
  output: NodeJS.WriteStream = process.stdout,
): PromptIo {
  let muted = false;
  const sink = new Writable({
    write(chunk, encoding, callback) {
      if (!muted) {
        output.write(chunk, encoding as BufferEncoding);
      }
      callback();
    },
  });
  const rl = createInterface({ input, output: sink, terminal: true });

  const read = (question: string, secret: boolean) =>
    new Promise<string>((resolve) => {
      if (secret && !input.isTTY) {
        throw new BootstrapError(
          'NON_INTERACTIVE',
          'A password can only be entered in an interactive terminal.',
        );
      }
      output.write(question);
      muted = secret;
      rl.question('', (answer) => {
        muted = false;
        if (secret) {
          output.write('\n');
        }
        resolve(answer);
      });
    });

  return {
    ask: (question) => read(question, false),
    askSecret: (question) => read(question, true),
    close: () => rl.close(),
  };
}
