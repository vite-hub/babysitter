import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { startModelRelay } from './placement/relay.ts'

const exec = promisify(execFile)

export function reviewSandbox(cwd: string) {
  return [
    '--die-with-parent', '--new-session', '--unshare-pid', '--unshare-ipc', '--unshare-net',
    '--ro-bind', '/usr', '/usr', '--symlink', 'usr/bin', '/bin',
    '--symlink', 'usr/lib', '/lib', '--symlink', 'usr/lib64', '/lib64',
    '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp', '--tmpfs', '/home', '--dir', '/home/review',
    '--ro-bind', cwd, '/checkout', '--chdir', '/tmp',
  ]
}

// Codex speaks HTTP. Its private loopback connects only to the leased model socket.
// It also logs every diff it reads to stderr and panics when that pipe is full, so the log goes to a file.
export const launch = `
const { spawn } = require('node:child_process')
const { openSync, readFileSync } = require('node:fs')
const { connect, createServer } = require('node:net')
createServer(client => {
  const relay = connect('/model.sock')
  client.on('error', () => relay.destroy())
  relay.on('error', () => client.destroy())
  client.pipe(relay).pipe(client)
}).listen(8080, '127.0.0.1', () => {
  spawn('/codex', process.argv.slice(1), { stdio: ['inherit', 'inherit', openSync('/tmp/codex.log', 'w')] })
    .on('exit', (code) => {
      if (code !== 0) console.error(readFileSync('/tmp/codex.log', 'utf8').slice(-400))
      process.exit(code ?? 1)
    })
})
`

export function readOnlyReviewer(model: string) {
  return async ({ cwd, base, head, instructions, signal }: {
    cwd: string, base: string, head: string, instructions: string, signal: AbortSignal
  }) => {
    signal.throwIfAborted()
    const { OPENAI_BASE_URL, CLIPROXY_API_KEY } = process.env
    if (!OPENAI_BASE_URL || !CLIPROXY_API_KEY) throw new Error('Review requires the model gateway')
    const upstream = new URL(OPENAI_BASE_URL)
    const socketPath = join(tmpdir(), `review-${randomUUID()}.sock`)
    const relay = await startModelRelay({ socketPath, upstream: upstream.origin, apiKey: CLIPROXY_API_KEY })
    const lease = relay.issue()
    try {
      signal.throwIfAborted()
      // Start outside the checkout so the PR cannot supply Codex settings, hooks or MCP servers.
      const run = exec('bwrap', [
        ...reviewSandbox(cwd), '--ro-bind', '/usr/local/bin/codex', '/codex',
        '--ro-bind', process.execPath, '/node', '--ro-bind', socketPath, '/model.sock',
        '--', '/node', '-e', launch, '--', 'exec', '--ephemeral', '--ignore-user-config', '--skip-git-repo-check',
        // Bubblewrap enforces the read-only mount. A second user namespace is not available here.
        '--sandbox', 'danger-full-access', '--model', model, '-c', 'approval_policy="never"',
        '-c', 'features.multi_agent=false', '-c', 'shell_environment_policy.inherit="none"',
        '-c', 'shell_environment_policy.set={PATH="/usr/bin:/bin",HOME="/tmp"}',
        '-c', 'model_reasoning_effort="medium"',
        '-c', 'model_provider="review"',
        '-c', `model_providers.review={name="Review",wire_api="responses",base_url="http://127.0.0.1:8080${upstream.pathname}",env_key="REVIEW_TOKEN"}`,
        `${instructions}\nThe repository is /checkout. Use git -C /checkout. Review ${base}...${head}.
Trace the behavior promised by the commit and its tests through the whole operation, including unchanged paths that can undo the change. Verify the expected result against the implementation before returning a verdict.`,
      ], {
        env: { PATH: '/usr/bin:/bin', HOME: '/home/review', LANG: 'C.UTF-8', REVIEW_TOKEN: lease.token },
        signal, timeout: 600_000, maxBuffer: 8 * 1024 * 1024,
      })
      run.child.stdin?.end()
      const { stdout } = await run.catch((error) => {
        if (signal.aborted) throw error
        throw new Error(`The reviewer failed (${error.code ?? error.signal}): ${error.stderr.trim()}`)
      })
      return stdout.trim()
    }
    finally {
      lease.revoke()
      await relay.close()
    }
  }
}
