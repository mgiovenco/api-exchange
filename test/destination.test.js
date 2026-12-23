import test from 'node:test'
import assert from 'node:assert/strict'
import { destination } from '../destination.js'
import { sendRequest } from '../api.js'

const config = {
  origin: 'https://workspace.example.org',
  targets: new Map([
    ['https://qa.example.org', { environment: 'QA', ip: '10.1.2.3' }],
    ['https://prod.example.org', { environment: 'Production', ip: '8.8.8.8' }]
  ])
}

test('public HTTP and HTTPS use a checked address from one DNS lookup', async () => {
  for (const protocol of ['http:', 'https:']) {
    let calls = 0
    const url = new URL(protocol + '//www.cnn.com/')
    const pin = await destination(url, config, async (host, options) => {
      calls++
      assert.equal(host, 'www.cnn.com')
      assert.equal(options.all, true)
      return [{ address: '1.1.1.1' }, { address: '2606:4700:4700::1111' }]
    })
    assert.equal(pin.ip, '1.1.1.1')
    assert.equal(calls, 1)
  }
  const ipv6 = '2606:4700:4700::1111'
  assert.equal((await destination(new URL('https://[' + ipv6 + ']'), config)).ip, ipv6)
})

test('internal targets stay pinned and public routing excludes reserved hosts and addresses', async () => {
  const qa = new URL('https://qa.example.org/users')
  assert.equal((await destination(qa, config)).ip, '10.1.2.3')
  for (const host of ['localhost', '127.0.0.1', '10.1.2.3', '192.168.1.1', '172.16.0.1',
    '169.254.169.254', '100.64.0.1', '168.63.129.16', '0.0.0.0', '[::1]', '[fc00::1]',
    '[::ffff:127.0.0.1]', '[fe80::1]', '[2001:db8::1]', 'prod.example.org.', '8.8.8.8',
    'workspace.example.org', 'qa.example.org:8080']) {
    await assert.rejects(destination(new URL('http://' + host), config, async () => {
      assert.fail('Unexpected DNS lookup')
    }), { status: 403 })
  }
})

test('an empty or mixed DNS answer fails closed, including aliases for pinned addresses', async () => {
  for (const addresses of [[], ['1.1.1.1','::1'], ['8.8.8.8'], ['10.1.2.3']]) {
    await assert.rejects(destination(new URL('https://example.org'), config,
      async () => addresses.map(address => ({ address }))), { status: 403 })
  }
})

test('hosted transport applies the destination policy before connecting', async () => {
  await assert.rejects(sendRequest({ url: 'http://127.0.0.1/', method: 'GET', headers: [], body: '' },
    new AbortController().signal, config), { status: 403 })
})
