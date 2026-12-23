const $ = id => document.getElementById(id)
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

const saved = load('saved')
const runs = load('runs')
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
    button.onclick = () => {
      buttons.forEach(other => other.classList.toggle('active', other === button))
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
      button.onclick = () => openRequest(item)
      library.append(button)
    }
  }
  if (historyMode) {
    group('Recent · origin only', runs)
  } else {
    group('Examples', examples)
    group('My requests', saved)
  }
  if (!library.children.length) {
    library.append(node('small', 'No matching requests'))
  }
}
$('filter').oninput = renderLibrary
$('clear').onclick = () => {
  runs.length = 0
  store('runs', runs)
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
  $('crumb').textContent = editable ? 'My requests' : item.id?.startsWith('demo') ? 'Examples' : 'Workspace'
  $('name').value = item.name || ''
  $('method').value = item.method || 'GET'
  $('method').onchange()
  $('url').value = item.url || ''
  $('url').oninput()
  table('headers', item.headers || [])
  $('token').value = ''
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
    name: $('name').value.trim() || url.hostname,
    method: $('method').value, url: url.href, headers: pairs('headers'),
    body: $('body').disabled ? '' : $('body').value, format: $('format').value
  }
}
function save(asNew) {
  if (pending) {
    return
  }
  try {
    const item = draft()
    if (item.headers.some(([key])=>/auth|cookie|token|key|secret|pass/i.test(key))) {
      throw Error('Remove sensitive headers before saving. Use Auth for temporary bearer tokens.')
    }
    if (!confirm('Save the URL, enabled headers and body as plain text in this browser? Remove any secrets first. The Auth token is excluded.')) {
      return
    }
    const i = asNew ? -1 : saved.findIndex(entry => entry.id === current)
    item.id = i < 0 ? crypto.randomUUID() : current
    if (i < 0) {
      saved.unshift(item)
    } else {
      saved[i] = item
    }
    store('saved',saved)
    $('filter').value = ''
    $('libraryTabs').firstElementChild.click()
    openRequest(item)
  } catch (error) {
    notify(error.message)
  }
}
$('save').onclick = () => save(false)
$('duplicate').onclick = () => save(true)
$('remove').onclick = () => {
  if (!pending && confirm('Delete this saved request?')) {
    saved.splice(saved.findIndex(item => item.id === current),1)
    store('saved',saved)
    openRequest({})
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
    const headers = new Headers(item.headers)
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
    const result = await fetch('/exchange',{
      method:'POST', signal:pending.signal,
      headers:{'Content-Type':'application/json','X-Exchange-Client':'local'},
      body:JSON.stringify({...item,headers:[...headers]})
    })
    response = await result.json()
    if (!example && result.ok) {
      const url = new URL(item.url).origin
      runs.unshift({id:crypto.randomUUID(),method:item.method,url,name:response.status+' · '+url})
      runs.splice(40)
      store('runs',runs)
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
  if (document.querySelector('dialog').open) {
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
openRequest(examples[0])
send(true)
