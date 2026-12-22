import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { networkInterfaces } from 'node:os'
import test from 'node:test'
import { startModelRelay } from '../server/agents/babysitter/placement/relay.ts'

test('the relay forwards the request path and query to an IPv6 provider', async (t) => {
  if (!Object.values(networkInterfaces()).flat().some(address => address?.address === '::1')) {
    return t.skip('IPv6 loopback unavailable')
  }
  const provider = createServer((request, response) => response.end(request.url)).listen(0, '::1')
  await once(provider, 'listening')
  t.after(() => { provider.close() })
  const relay = await startModelRelay({ upstream: `http://[::1]:${(provider.address() as AddressInfo).port}`, apiKey: 'fixture' })
  t.after(() => relay.close())
  const response = await fetch(`http://127.0.0.1:${relay.port}/v1/models?limit=1`, {
    headers: { authorization: `Bearer ${relay.issue().token}` },
  })
  assert.equal(response.status, 200)
  assert.equal(await response.text(), '/v1/models?limit=1')
})
