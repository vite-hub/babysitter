import assert from 'node:assert/strict'
import test from 'node:test'
import { repositoryAssignment } from '../scripts/add-repositories.ts'

const original = 'Environment="BABYSITTER_REPOS=org/First,org/second"'

test('keeps the existing order and spelling and prints only the repository setting', () => {
  const result = repositoryAssignment(`[Service]\n${original}\nEnvironment="OTHER=private"\n`, ['org/first', 'org/third'])
  assert.equal(result, 'Environment="BABYSITTER_REPOS=org/First,org/second,org/third"')
  assert.equal(repositoryAssignment(result, ['org/third']), result)
})

test('rejects missing, duplicate or unsafe assignments and empty additions', () => {
  for (const input of ['', original + '\n' + original, 'Environment=BAD', original.replace('org/First', 'x %n')]) {
    assert.throws(() => repositoryAssignment(input, ['org/new']))
  }
  assert.throws(() => repositoryAssignment(original, []))
  assert.throws(() => repositoryAssignment(original, ['org/repo" OTHER=value']))
})
