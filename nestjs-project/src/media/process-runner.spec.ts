import { ProcessError, runProcess } from './process-runner';

describe('runProcess', () => {
  it('should capture stdout on success', async () => {
    const result = await runProcess('node', ['-e', 'console.log("ola")']);

    expect(result.stdout.trim()).toBe('ola');
  });

  it('should reject with the exit code and stderr on failure', async () => {
    const run = runProcess('node', [
      '-e',
      'console.error("falhou"); process.exit(3)',
    ]);

    const error = (await run.catch((e: unknown) => e)) as ProcessError;
    expect(error).toBeInstanceOf(ProcessError);
    expect(error.exitCode).toBe(3);
    expect(error.stderr).toContain('falhou');
  });

  it('should kill the process and reject on timeout', async () => {
    const run = runProcess('node', ['-e', 'setTimeout(() => {}, 60000)'], {
      timeoutMs: 200,
    });

    await expect(run).rejects.toThrow('timed out');
  });

  it('should not interpret arguments as shell syntax', async () => {
    const result = await runProcess('node', [
      '-e',
      'console.log(process.argv[1])',
      '$(echo injected); echo hacked',
    ]);

    expect(result.stdout.trim()).toBe('$(echo injected); echo hacked');
  });

  it('should reject when the command does not exist', async () => {
    await expect(runProcess('no-such-binary-xyz', [])).rejects.toBeInstanceOf(
      ProcessError,
    );
  });
});
