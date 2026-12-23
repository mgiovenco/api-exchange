import test from 'node:test'
import assert from 'node:assert/strict'
import { loginPage, prepare, workspaceView, present } from '../workspace.js'

const origin = 'https://example.com'
const draft = {
  url: origin + '/users', method: 'POST', name: 'Example', headers: [],
  format: 'JSON', body: '{}', token: 'fixture', tokenOrigin: origin, clientId: 'demo'
}

test('login and setup pages omit workspace controls', () => {
  assert.match(loginPage(false), /action="\/setup"/)
  assert.match(loginPage(true), /action="\/login"/)
  assert.doesNotMatch(loginPage(true), /id="workspace"/)
})

test('prepare adds auth and media type and checks the destination', () => {
  const request = prepare(draft)
  const headers = new Headers(request.headers)
  assert.equal(headers.get('authorization'), 'Bearer fixture')
  assert.equal(headers.get('x-client-id'), 'demo')
  assert.equal(headers.get('content-type'), 'application/json')
  assert.throws(() => prepare({ ...draft, tokenOrigin: null }))
  assert.throws(() => prepare({ ...draft, body: '{' }))
  assert.equal(prepare({ ...draft, method: 'GET' }).body, '')
})

test('saved token is opt-in and library labels are escaped', () => {
  let saved
  const library = {
    list: () => [saved],
    save(key, item) {
      saved = { ...item, id: 'one' }
      return saved.id
    },
    read: () => saved
  }
  const result = workspaceView(library, {}, origin, '/store', { ...draft, name: '<sample>' })
  assert.equal(result.item.token, undefined)
  assert.match(result.entries, /&lt;sample&gt;/)
  assert.equal(workspaceView(library, {}, origin, '/store', { ...draft, keepToken: true }).item.token, 'fixture')
})

test('pretty view preserves the original response', () => {
  const result = present({}, draft, { body: '{"value":1}' }, true)
  assert.equal(result.body, '{"value":1}')
  assert.equal(result.lines.length, 3)
})
