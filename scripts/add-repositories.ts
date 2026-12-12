import { readFileSync } from 'node:fs'

/** Prepare a replacement for the one systemd assignment without copying other settings. */
export function repositoryAssignment(dropIn: string, additions: string[]): string {
  const lines = dropIn.split('\n').filter(line => line.includes('BABYSITTER_REPOS='))
  const current = lines[0]?.match(/^Environment="BABYSITTER_REPOS=([^"]+)"$/)?.[1]
  if (!current || lines.length !== 1) throw new Error('Expected one quoted BABYSITTER_REPOS assignment')
  const repositories = [...current.split(','), ...additions]
  if (!additions.length || repositories.some(name => !/^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9._-]{1,100}$/i.test(name))) {
    throw new Error('Supply repositories as owner/name')
  }
  const names = new Map<string, string>()
  for (const name of repositories) {
    const key = name.toLowerCase()
    if (!names.has(key)) names.set(key, name)
  }
  return `Environment="BABYSITTER_REPOS=${[...names.values()].join(',')}"`
}

if (import.meta.main) console.log(repositoryAssignment(readFileSync(0, 'utf8'), process.argv.slice(2)))
