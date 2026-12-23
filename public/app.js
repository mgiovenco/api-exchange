const $ = id => document.getElementById(id)
const themeButtons = document.querySelectorAll('.theme button')

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme
  for (const button of themeButtons) {
    button.setAttribute('aria-pressed', button.dataset.theme === theme)
  }
}

applyTheme(load('theme') === 'light' ? 'light' : 'dark')
for (const button of themeButtons) {
  button.onclick = () => {
    applyTheme(button.dataset.theme)
    store('theme', button.dataset.theme)
  }
}

const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']
const examples = [
  ['GET', 'Service status', 'status?region=us-east&code=200'],
  ['GET', 'List users', 'users'],
  ['POST', 'Echo JSON', 'echo'],
  ['GET', 'Unavailable service', 'status?code=503']
].map(([method, name, path], i) => ({
  method, name, id: 'demo' + i, url: location.origin + '/demo/' + path,
  headers: [['Accept', 'application/json']], format: 'JSON',
  body: method === 'POST' ? '{\n  "message": "Hello from API Exchange"\n}' : ''
}))

// Public examples are sent only when the user clicks Send.
const live = [
  ['GitHub · Node.js', 'https://api.github.com/repos/nodejs/node'],
  ['NY Fed · Fed funds rate', 'https://markets.newyorkfed.org/api/rates/unsecured/effr/last/1.json']
].map(([name, url], i) => ({
  id: 'live' + i, method: 'GET', name, url,
  headers: [['Accept', 'application/json']], format: 'JSON', body: ''
}))

const saved = []
const runs = []
let current, historyMode = false, view = 0, response, pending, timer

function load(key) {
  try {
    return JSON.parse(localStorage.getItem(key) || '[]')
  } catch {
    return []
  }
}
function store(key, data) {
  try {
    localStorage.setItem(key, JSON.stringify(data))
  } catch {
    notify('Browser storage unavailable. Changes are in memory only.')
  }
}
function notify(message) {
  $('toast').textContent = message
  $('toast').hidden = false
  clearTimeout(timer)
  timer = setTimeout(() => $('toast').hidden = true, 3500)
}
function node(tag, text, className = '') {
  const item = document.createElement(tag)
  item.textContent = text
  item.className = className
  return item
}
function tabs(id, onChange) {
  const buttons = [...$(id).children]
  buttons.forEach((button, i) => {
    button.setAttribute('aria-pressed', i === 0)
    button.onclick = () => {
      buttons.forEach(other => {
        other.classList.toggle('active', other === button)
        other.setAttribute('aria-pressed', other === button)
      })
      onChange(i)
    }
  })
}
tabs('tabs', index => {
  Array.from($('panes').children).forEach((panel, i) => panel.hidden = index !== i)
})
tabs('views', index => {
  view = index
  display()
})
tabs('libraryTabs', index => {
  historyMode = index === 1
  renderLibrary()
})

function renderLibrary() {
  const library = $('library')
  library.replaceChildren()
  const query = $('filter').value.toLowerCase()
  $('clear').hidden = !historyMode || !runs.length
  function group(title, items) {
    const matches = items.filter(item => (item.name+' '+item.url+' '+item.method).toLowerCase().includes(query))
    if (!matches.length) {
      return
    }
    library.append(node('h3', title))
    for (const item of matches) {
      const button = node('button', '', 'entry')
      button.classList.toggle('chosen', item.id === current)
      button.title = item.url
      button.append(node('b', item.method, item.method), node('span', item.name))
      button.onclick = async () => {
        try {
          openRequest(items === saved ? await api('/open', { id: item.id }) : item)
        } catch (error) {
          notify(error.message)
        }
      }
      library.append(button)
    }
  }
  if (historyMode) {
    group('Recent · origin only', runs)
  } else {
    group('Live APIs', live)
    group('Local examples', examples)
    group('My requests', saved)
  }
  if (!library.children.length) {
    library.append(node('small', 'No matching requests'))
  }
}
$('filter').oninput = renderLibrary
$('clear').onclick = () => {
  runs.length = 0
  renderLibrary()
}

// Query parameters stay in sync with the URL. Keep duplicate keys in order.
function pairs(id) {
  const entries = []
  for (const row of $(id).querySelectorAll('.pair')) {
    const [enabled, key, value] = row.querySelectorAll('input')
    if (enabled.checked && key.value) {
      entries.push([key.value, value.value])
    }
  }
  return entries
}
function changed(id) {
  const entries = pairs(id)
  $(id === 'params' ? 'pc' : 'hc').textContent = entries.length || ''
  if (id === 'params') {
    const [path, fragment] = $('url').value.split(/#(.*)/s)
    const query = new URLSearchParams(entries).toString()
    $('url').value = path.split('?')[0] + (query ? '?' + query : '') + (fragment ? '#'+fragment : '')
  }
}
function table(id, entries) {
  const grid = node('div', '', 'table')
  const title = node('div', '', 'row')
  title.append(node('div',''), node('span','Key'), node('span','Value'))
  grid.append(title)
  function add(key = '', value = '') {
    const row = node('div', '', 'row pair')
    const toggle = document.createElement('input')
    toggle.type = 'checkbox'
    toggle.checked = true
    toggle.setAttribute('aria-label','Include row')
    row.append(toggle)
    for (const [text, label] of [[key,'Key'],[value,'Value']]) {
      const input = document.createElement('input')
      input.placeholder = label
      input.setAttribute('aria-label', label)
      input.autocomplete = 'off'
      if (label === 'Value') {
        const mask = () => {
          input.type = /auth|cookie|token|key|secret|pass|client.?id/i.test(row.children[1].value) ? 'password' : 'text'
        }
        row.children[1].addEventListener('input', mask)
        mask()
      }
      input.value = text
      row.append(input)
    }
    const remove = node('button','×')
    remove.setAttribute('aria-label','Remove row')
    remove.onclick = () => {
      row.remove()
      changed(id)
    }
    row.oninput = () => changed(id)
    row.append(remove)
    grid.append(row)
  }
  for (const [key, value] of entries) {
    add(key, value)
  }
  add()
  const plus = node('button', id === 'params' ? '+ Add parameter' : '+ Add header', 'add')
  plus.onclick = () => {
    add()
    grid.lastChild.children[1].focus()
  }
  $(id).replaceChildren(grid, plus)
  $(id === 'params' ? 'pc' : 'hc').textContent = entries.length || ''
}
let tokenOrigin
function destination() {
  try {
    return new URL($('url').value).origin
  } catch {
    return null
  }
}
$('token').oninput = () => {
  tokenOrigin = destination()
}
$('url').oninput = () => {
  if ($('token').value && tokenOrigin !== destination()) {
    $('token').value = ''
    notify('Destination changed. Bearer token cleared.')
  }
  const raw = $('url').value.split('#')[0]
  table('params', raw.includes('?') ? [...new URLSearchParams(raw.slice(raw.indexOf('?')+1))] : [])
}
for (const method of methods) {
  $('method').add(new Option(method,method))
}
$('method').onchange = () => {
  const method = $('method').value
  $('method').className = method
  $('body').disabled = ['GET','HEAD'].includes(method)
  $('bodyInfo').textContent = $('body').disabled ? method+' sends no body' : 'Content-Type is set automatically unless specified'
}
function openRequest(item) {
  if (pending) {
    notify('Cancel the active request first.')
    return
  }
  current = item.id
  const editable = saved.some(entry => entry.id === current)
  $('duplicate').hidden = $('remove').hidden = !editable
  $('crumb').textContent = editable ? 'My requests' : item.id?.startsWith('live') ? 'Live APIs' :
    item.id?.startsWith('demo') ? 'Local examples' : 'Workspace'
  $('name').value = item.name || ''
  $('method').value = item.method || 'GET'
  $('method').onchange()
  $('token').value = ''
  $('url').value = item.url || ''
  requestOrigin = destination()
  $('url').oninput()
  table('headers', item.headers || [])
  $('token').value = item.token || ''
  tokenOrigin = destination()
  $('keepToken').checked = Boolean(item.token)
  $('clientId').value = item.clientId || ''
  $('body').value = item.body || ''
  $('format').value = item.format || 'JSON'
  $('tabs').children[item.body ? 2 : 0].click()
  response = null
  $('views').firstElementChild.click()
  renderLibrary()
}
$('new').onclick = () => {
  openRequest({})
  $('url').focus()
}
function draft() {
  const url = new URL($('url').value)
  if (!['http:','https:'].includes(url.protocol) || url.username || url.password) {
    throw Error('Enter an HTTP(S) address without embedded credentials.')
  }
  return {
    clientId: $('clientId').value.trim(), token: $('token').value,
    name: $('name').value.trim() || url.hostname,
    method: $('method').value, url: url.href, headers: pairs('headers'),
    body: $('body').disabled ? '' : $('body').value, format: $('format').value
  }
}
async function save(asNew) {
  if (pending) {
    return
  }
  try {
    const item = draft()
    if (item.token && !$('keepToken').checked) {
      delete item.token
    }
    if (!asNew && saved.some(entry => entry.id === current)) {
      item.id = current
    }
    const { id } = await api('/save', item)
    await refreshLibrary()
    $('filter').value = ''
    $('libraryTabs').firstElementChild.click()
    openRequest({ ...item, id })
    notify('Saved to your encrypted library')
  } catch (error) {
    notify(error.message)
  }
}
$('save').onclick = () => save(false)
$('duplicate').onclick = () => save(true)
$('remove').onclick = async () => {
  if (!pending && confirm('Delete this saved request?')) {
    try {
      await api('/delete', { id: current })
      await refreshLibrary()
      openRequest({})
    } catch (error) {
      notify(error.message)
    }
  }
}

// Render untrusted response data as text. Never insert response HTML.
function display() {
  const output = $('output')
  output.replaceChildren()
  $('metrics').replaceChildren()
  $('copy').disabled = !response || !!response.error
  $('rc').textContent = response?.headers?.length || ''
  if (!response || response.error) {
    output.textContent = response?.error || (pending ? 'Sending request…' : 'Send a request to inspect its response.')
    return
  }
  const {status,reason,headers,body,size,ms,truncated} = response
  $('metrics').append(node('strong',status+' '+reason,status>=400?'bad':''),
    node('span',ms+' ms'),node('span',size+' B'+(truncated?' (truncated)':'')))
  let text = view === 2 ? headers.map(pair=>pair.join(': ')).join('\n') : body
  let highlight = false
  if (view === 0 && text && !truncated) {
    try {
      text = JSON.stringify(JSON.parse(text),null,2)
      highlight = text.length < 80000
    } catch {
      // Non-JSON and oversized output remain readable as plain text.
    }
  }
  if (!highlight) {
    output.textContent = text || '(empty)'
    return
  }
  for (const line of text.split('\n')) {
    const row = node('div','')
    let end = 0
    for (const match of line.matchAll(/"(?:\\.|[^"\\])*":?|true|false|null|-?[\d.eE+]+/g)) {
      const token = match[0]
      const type = token.endsWith(':') ? 'key' : token.startsWith('"') ? 'string' : 'literal'
      row.append(line.slice(end,match.index),node('span',token,type))
      end = match.index+token.length
    }
    row.append(line.slice(end))
    output.append(row)
  }
}
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(view===1 ? response.body : $('output').innerText)
    notify('Copied')
  } catch {
    notify('Clipboard unavailable. Select the text to copy it.')
  }
}

async function send(example = false) {
  if (pending) {
    pending.abort()
    return
  }
  try {
    const item = draft()
    if (item.body && item.format === 'JSON') {
      JSON.parse(item.body)
    }
    if (requestOrigin && requestOrigin !== destination() &&
        !confirm('The destination changed. Send this request and its headers to ' + destination() + '?')) {
      return
    }
    const headers = new Headers(item.headers)
    if (item.clientId) {
      headers.set('X-Client-ID', item.clientId)
    }
    if (item.body && !headers.has('content-type')) {
      headers.set('Content-Type',item.format==='JSON'?'application/json':'text/plain')
    }
    if ($('token').value) {
      if (tokenOrigin !== destination()) {
        throw Error('Re-enter your bearer token for this destination.')
      }
      headers.set('Authorization','Bearer '+$('token').value)
    }
    pending = new AbortController()
    $('send').textContent = 'Cancel'
    $('send').formNoValidate = true
    response = null
    display()
    response = await api('/exchange', {
      method:item.method, url:item.url, body:item.body, headers:[...headers]
    }, pending.signal)
    if (!example) {
      const url = new URL(item.url).origin
      runs.unshift({id:crypto.randomUUID(),method:item.method,url,name:response.status+' · '+url})
      runs.splice(40)
      renderLibrary()
    }
  } catch (error) {
    response = {error: error.name === 'AbortError' ? 'Request canceled.' : error.message}
  } finally {
    pending = null
    $('send').formNoValidate = false
    $('send').textContent = 'Send ↗'
    display()
  }
}
$('request').onsubmit = event => {
  event.preventDefault()
  send()
}
$('shortcuts').onclick = () => document.querySelector('dialog').showModal()
document.onkeydown = event => {
  if ($('workspace').hidden || document.querySelector('dialog').open) {
    return
  }
  if (event.key === 'Escape' && pending) {
    pending.abort()
  }
  if (event.ctrlKey || event.metaKey) {
    const action = {Enter:'send',s:'save',k:'filter'}[event.key]
    if (action) {
      event.preventDefault()
      if (action === 'filter') {
        $('filter').focus()
      } else {
        $(action).click()
      }
    }
  }
}
let session = sessionStorage.getItem('exchangeSession')
let firstLogin = false
let lockTimer
let requestOrigin

function lock() {
  sessionStorage.removeItem('exchangeSession')
  document.body.hidden = true
  location.reload()
}

function resetLock() {
  clearTimeout(lockTimer)
  lockTimer = setTimeout(lock, 30 * 60 * 1000)
}

async function api(path, data = {}, signal) {
  const result = await fetch(path, {
    method: 'POST', signal,
    headers: {
      'Content-Type': 'application/json',
      'X-Exchange-Client': 'local',
      'X-Session': session || ''
    },
    body: JSON.stringify(data)
  })
  const payload = await result.json()
  if (result.status === 401 && session) {
    lock()
  }
  if (!result.ok) {
    throw Error(payload.error)
  }
  resetLock()
  return payload
}

async function refreshLibrary() {
  const items = await api('/library')
  saved.splice(0, saved.length, ...items)
  renderLibrary()
}

async function enterWorkspace() {
  await refreshLibrary()
  $('loginPanel').hidden = true
  $('workspace').hidden = $('shortcuts').hidden = $('logout').hidden = false
  $('import').hidden = !load('saved').length
  openRequest(examples[0])
  await send(true)
}

$('login').onsubmit = async event => {
  event.preventDefault()
  $('enter').disabled = true
  $('loginError').textContent = ''
  try {
    const password = $('password').value
    if (firstLogin && password !== $('repeat').value) {
      throw Error('The two passwords do not match.')
    }
    const result = await api(firstLogin ? '/setup' : '/login', {
      username: $('username').value.trim(), password
    })
    session = result.token
    sessionStorage.setItem('exchangeSession', session)
    $('login').reset()
    await enterWorkspace()
  } catch (error) {
    $('loginError').textContent = error.message
  } finally {
    $('enter').disabled = false
  }
}

$('logout').onclick = async () => {
  pending?.abort()
  try {
    await api('/logout')
  } finally {
    lock()
  }
}

$('import').onclick = async () => {
  if (!confirm('Move your old browser requests into this encrypted library? The browser copies will be removed after the import succeeds.')) {
    return
  }
  $('import').disabled = true
  try {
    await api('/import', load('saved'))
    await refreshLibrary()
    localStorage.removeItem('saved')
    $('import').hidden = true
    notify('Requests imported')
  } catch (error) {
    notify(error.message)
  } finally {
    $('import').disabled = false
  }
}

async function initialize() {
  if (session) {
    await enterWorkspace()
    return
  }
  const result = await fetch('/account')
  firstLogin = !(await result.json()).initialized
  $('loginPanel').hidden = false
  $('instructions').textContent = 'Unlock your encrypted request library on this computer.'
  if (firstLogin) {
    $('welcome').textContent = 'Create your account'
    $('instructions').textContent = 'Choose a unique password of at least 12 characters. It protects your saved requests. Forgotten passwords cannot be recovered.'
    $('confirmGroup').hidden = false
    $('repeat').required = true
    $('password').autocomplete = 'new-password'
    $('enter').textContent = 'Create account'
  }
}
initialize().catch(error => {
  $('loginPanel').hidden = false
  $('loginError').textContent = error.message
})
