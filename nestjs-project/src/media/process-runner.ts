import { spawn } from 'node:child_process';

export interface ProcessResult {
  stdout: string;
  stderr: string;
}

export class ProcessError extends Error {
  constructor(
    message: string,
    readonly exitCode: number | null,
    readonly stderr: string,
  ) {
    super(message);
    this.name = 'ProcessError';
  }
}

const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * Runs a command without a shell (arguments are passed as an array, never
 * interpreted), capturing stdout and stderr. Rejects with `ProcessError` on a
 * non-zero exit code, a spawn failure or a timeout.
 */
export function runProcess(
  command: string,
  args: string[],
  options: { timeoutMs?: number } = {},
): Promise<ProcessResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let settled = false;

    const finish = (action: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      action();
    };

    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(() =>
        reject(
          new ProcessError(
            `${command} timed out after ${timeoutMs} ms`,
            null,
            stderr,
          ),
        ),
      );
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    child.on('error', (error) =>
      finish(() => reject(new ProcessError(error.message, null, stderr))),
    );
    child.on('close', (code) =>
      finish(() => {
        if (code === 0) {
          resolve({ stdout, stderr });
        } else {
          reject(
            new ProcessError(
              `${command} exited with code ${code}`,
              code,
              stderr,
            ),
          );
        }
      }),
    );
  });
}

/** stderr of a failed process, or the error text for anything else. */
export function describeProcessError(error: unknown): string {
  return error instanceof ProcessError ? error.stderr.trim() : String(error);
}
