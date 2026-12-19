import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { BootstrapError, type PromptIo } from './bootstrap-platform-admin.js';

/**
 * Terminal prompts. Secrets are read through a muted output stream so they are
 * never echoed, and a non-interactive stdin is refused for them. Closing the
 * input (Ctrl+C, Ctrl+D, end of input) rejects the pending question instead of
 * leaving it unresolved; readline restores the terminal mode on close.
 */
export function createTerminalPrompt(
  input: NodeJS.ReadStream = process.stdin,
  output: NodeJS.WriteStream = process.stdout,
): PromptIo {
  let muted = true;
  let enteredSecretPrompt = false;
  let abort: ((error: BootstrapError) => void) | null = null;
  const sink = new Writable({
    write(chunk, encoding, callback) {
      if (!muted) {
        output.write(chunk, encoding as BufferEncoding);
      }
      callback();
    },
  });
  const rl = createInterface({
    input,
    output: sink,
    terminal: Boolean(input.isTTY),
    historySize: 0,
  });
  let closed = false;
  rl.on('close', () => {
    closed = true;
    muted = true;
    abort?.(new BootstrapError('ABORTED', 'Input was cancelled.'));
  });

  const read = (question: string, secret: boolean) =>
    new Promise<string>((resolve, reject) => {
      if (secret && !input.isTTY) {
        reject(
          new BootstrapError(
            'NON_INTERACTIVE',
            'A password can only be entered in an interactive terminal.',
          ),
        );
        return;
      }
      if (closed) {
        reject(new BootstrapError('ABORTED', 'Input was cancelled.'));
        return;
      }
      // A terminal may buffer a paste across questions. Keep that text muted
      // and ask the operator to restart rather than reuse an ambiguous answer.
      if (rl.line.length || (enteredSecretPrompt && !secret)) {
        reject(
          new BootstrapError(
            'ABORTED',
            'Restart the command and enter each answer at its prompt.',
          ),
        );
        return;
      }
      abort = reject;
      enteredSecretPrompt ||= secret;
      muted = secret;
      if (secret) output.write(question);
      rl.question(question, (answer) => {
        muted = true;
        abort = null;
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
