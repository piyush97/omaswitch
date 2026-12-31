const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const source = name => readFileSync(require('node:path').join(__dirname, '..', name), 'utf8')
const qml = source('Switcher.qml')

test('close and move target a selected window without shell interpolation', () => {
  assert.match(qml, /Model\.closeTarget\(selectedWindow\)/)
  assert.match(qml, /\["hyprctl", "dispatch", "closewindow", "address:" \+ address\]/)
  assert.match(qml, /Model\.moveHereLua\(selectedWindow, workspace\.id\)/)
})

test('picker scopes snapshots and opens on the focused monitor', () => {
  assert.match(qml, /Model\.scopedWindows\(allWindows, pluginSettings\.values\.scope,/)
  assert.match(qml, /Quickshell\.screens\.find/)
  assert.match(qml, /screen: root\.targetScreen/)
  assert.match(qml, /enabled: root\.opened && pluginSettings\.values\.contentSearch/)
  assert.match(qml, /pluginSettings\.values\.livePreview && root\.previewTarget/)
})

test('picker groups rows while cycling stays flat and selection skips headers', () => {
  assert.match(qml, /Model\.displayRows\([^]*?group: !cycleMode && pluginSettings\.values\.groupByWorkspace/)
  assert.match(qml, /Model\.clampSelection\(rows,/)
  assert.match(qml, /Model\.stepWindowRow\(rows,/)
})

test('same-app cycling uses the current app and skips other apps', () => {
  assert.match(qml, /payload\.scope === "app"/)
  assert.match(qml, /Model\.appCycleIndex\(rows, selectedIndex, delta\)/)
  assert.match(qml, /Model\.appId\(window\) === cycleApp/)
})

test('digit shortcuts focus an on-screen window rather than indexing headers', () => {
  assert.match(qml, /Model\.windowRowIndex\(root\.rows,/)
  assert.match(qml, /Qt\.Key_1[^]*?Qt\.Key_9/)
})

test('omit patterns are watched and applied when refreshing', () => {
  assert.match(qml, /!Model\.excluded\(window, root\.omitPatterns\)/)
  assert.match(qml, /omaswitch-omit\.json/)
  assert.match(qml, /watchChanges: true[\s\S]*?onFileChanged: reload\(\)/)
})

test('an omitted focused window makes Alt+Tab start at the first row', () => {
  const vm = require('node:vm')
  const Model = require('../Model.js')
  const refresh = qml.match(/^  function refresh\(\) \{[\s\S]*?^  \}/m)
  assert.ok(refresh)
  const focusedTray = { address: '0xa', title: 'pCloud', activated: true, wayland: { appId: 'pcloud.bin' }, workspace: { id: 1 } }
  const previous = { address: '0xb', title: 'Editor', activated: false, wayland: { appId: 'code' }, workspace: { id: 1 }, lastIpcObject: { focusHistoryID: 1 } }
  const root = { mruAddresses: ['a', 'b'], omitPatterns: [/^pcloud/i] }
  const context = vm.createContext({ root, Model, Hyprland: { toplevels: { values: [focusedTray, previous] } }, rebuildRows() {} })
  vm.runInContext(refresh[0] + '\nrefresh()', context)
  assert.equal(root.focusedOmitted, true)
  assert.deepEqual(vm.runInContext('allWindows', context).map(w => w.title), ['Editor'])
  root.omitPatterns = []
  vm.runInContext('refresh()', context)
  assert.equal(root.focusedOmitted, false, 'nothing omitted keeps the old cycle start')
  assert.match(qml, /var firstTarget = root\.focusedOmitted \? 0 : 1/)
  assert.match(qml, /root\.selectedIndex = direction < 0 \? root\.rows\.length - 1 : firstTarget/)
})

test('Hyprland bursts defer list updates until after event delivery (#33)', () => {
  const vm = require('node:vm')
  const pending = new Set()
  const calls = []
  const root = { opened: true, mruAddresses: [], pendingMruPromotions: [] }
  const ocrIndexer = {
    reset() { calls.push('reset'); context.ocrChanged() },
    evict(window) { calls.push(['evict', window && window.address]) },
    beginOcrIndex() { calls.push('ocr') }
  }
  const context = vm.createContext({
    root, Model: require('../Model.js'),
    // Qt.callLater coalesces calls only when given the same function object.
    Qt: { callLater(callback) { pending.add(callback) } },
    mruSeedProcess: { running: true },
    originProcess: { running: false },
    previewPane: { release(source) { calls.push(['release', source]) } },
    ocrIndexer
  })
  for (const [fn] of qml.matchAll(/^  function \w+\([^)]*\) \{[\s\S]*?^  \}/gm)) {
    const name = fn.match(/function (\w+)/)[1]
    root[name] = vm.runInContext('(' + fn + ')', context)
  }
  root.refresh = () => { calls.push('refresh'); root.rebuildRows() }
  root.rebuildRows = () => calls.push('rows')
  root.applyPendingFocus = () => { calls.push('focus'); root.pendingFocus = null }
  for (const name of ['onRawEvent', 'onObjectInsertedPost', 'onObjectRemovedPre', 'onObjectRemovedPost']) {
    const fn = qml.match(new RegExp('^    function ' + name + '\\([^)]*\\) \\{[\\s\\S]*?^    \\}', 'm'))
    assert.ok(fn, name)
    vm.runInContext(fn[0], context)
  }
  const ocrChanged = qml.match(/^    onTextByAddressChanged: (.+)$/m)
  assert.ok(ocrChanged)
  context.ocrChanged = vm.runInContext('(function() { ' + ocrChanged[1] + ' })', context)
  const flush = () => {
    const callbacks = [...pending]
    pending.clear()
    callbacks.forEach(callback => callback())
  }
  const events = ['activewindow', 'closewindow', 'openwindow', 'workspace', 'movewindow', 'windowtitle', 'windowtitlev2']
  const triggers = events.map(name => () => context.onRawEvent({ name }))
  triggers.push(() => context.onObjectInsertedPost(), () => context.onObjectRemovedPost())
  for (const trigger of triggers) {
    calls.length = 0
    trigger()
    trigger()
    assert.equal(calls.includes('refresh'), false, 'no list refresh inside an event handler')
    assert.equal(calls.includes('rows'), false, 'events must not rebuild rows directly')
    assert.equal(pending.size, 1, 'repeat events must reuse one deferred callback')
    calls.length = 0
    flush()
    assert.deepEqual(calls, ['refresh', 'rows', 'ocr'])
  }

  // OCR completion only rebuilds rows (does not re-snapshot or restart OCR).
  calls.length = 0
  context.ocrChanged()
  context.ocrChanged()
  assert.equal(pending.size, 1, 'repeat OCR updates coalesce')
  flush()
  assert.deepEqual(calls, ['rows'], 'OCR updates must not call refresh() or beginOcrIndex()')

  calls.length = 0
  const surface = {}
  root.mruAddresses = ['abc', 'def']
  root.pendingMruPromotions = ['abc', 'def']
  context.onObjectRemovedPre({ address: '0xabc', wayland: surface })
  assert.deepEqual(calls, [['evict', '0xabc'], ['release', surface]], 'evict OCR and release captures before destroy')
  assert.deepEqual(root.mruAddresses, ['def'], 'remove closed address from MRU')
  assert.deepEqual(root.pendingMruPromotions, ['def'], 'remove closed address from pending MRU promotions')
  triggers.forEach(trigger => trigger())
  assert.equal(pending.size, 1, 'mixed event bursts coalesce too')
  calls.length = 0
  root.opened = false
  flush()
  assert.deepEqual(calls, [], 'closing before delivery must not repopulate rows or restart OCR')
  triggers.forEach(trigger => trigger())
  flush()
  assert.deepEqual(calls, [], 'closed overlays must not refresh')

  context.onRawEvent({ name: 'activewindowv2', data: '0xabc' })
  assert.deepEqual(root.mruAddresses, ['abc', 'def'], 'MRU tracking remains immediate while closed')
  assert.deepEqual(root.pendingMruPromotions, ['abc', 'def'])
  context.onRawEvent({ name: 'closewindow', data: '0xabc' })
  assert.deepEqual(root.mruAddresses, ['def'], 'closewindow prunes MRU while closed')
  assert.deepEqual(root.pendingMruPromotions, ['def'], 'closewindow prunes pending MRU promotions while closed')
  root.pendingFocus = { address: '0xabc' }
  context.onRawEvent({ name: 'activewindowv2', data: '0xabc' })
  assert.deepEqual(calls, ['focus'], 'post-unmap focus restoration must remain immediate')
})

test('a preview click focuses the window whose frame is on screen (#16)', () => {
  const vm = require('node:vm')
  const Model = require('../Model.js')
  const sourceA = { id: 'surface-a' }, sourceB = { id: 'surface-b' }
  const a = { address: '0xa', title: 'A', wayland: sourceA, workspace: { id: 1 }, lastIpcObject: {} }
  const b = { address: '0xb', title: 'B', wayland: sourceB, workspace: { id: 1 }, lastIpcObject: {} }
  assert.equal(Model.windowForSource([a, b], sourceB), b)
  assert.equal(Model.windowForSource([a], sourceB), null)
  assert.equal(Model.windowForSource([a], null), null, 'no displayed frame matches nothing')
  assert.equal(Model.windowForSource(null, sourceA), null)

  const handler = qml.match(/^  function focusPreviewSource\(source\) \{[\s\S]*?^  \}/m)
  assert.ok(handler)
  const committed = []
  const root = {
    pendingFocus: null,
    dismiss() {},
    focusSelected() { committed.push('selection') }
  }
  const context = vm.createContext({
    root, Model,
    Hyprland: { toplevels: { values: [a, b] } },
    pendingFocusBackstop: { restart() { committed.push(root.pendingFocus.title) } }
  })
  vm.runInContext(handler[0], context)
  for (const [source, expected] of [[sourceA, 'A'], [sourceB, 'B'], [null, 'selection']]) {
    committed.length = 0
    context.focusPreviewSource(source)
    assert.deepEqual(committed, [expected])
  }
  // The frame can belong to a window the filter removed from rows; it still wins.
  committed.length = 0
  context.focusPreviewSource(sourceA)
  assert.deepEqual(committed, ['A'])
  assert.equal(typeof root.pendingFocus.wayland, 'undefined', 'pendingFocus must be a scalar snapshot')

  const pane = source('components/PreviewPane.qml')
  assert.match(pane, /signal previewClicked\(var source\)/)
  assert.match(pane, /root\.previewClicked\(root\.activePreview === 1 \? root\.previewSourceB/)
  assert.match(qml, /onPreviewClicked: function\(source\) \{ root\.focusPreviewSource\(source\) \}/)
})

test('refresh guards onCandidatesChanged so rebuildRows runs once', () => {
  const vm = require('node:vm')
  const Model = require('../Model.js')
  let rebuilds = 0
  const root = { opened: true, refreshing: false, mruAddresses: ['a'], omitPatterns: [] }
  const context = vm.createContext({
    root, Model,
    Hyprland: { toplevels: { values: [{ address: '0xa', title: 'A', activated: true, wayland: { appId: 'code' }, workspace: { id: 1 } }] } },
    rebuildRows() { rebuilds++ }
  })
  const onCandidates = qml.match(/^  onCandidatesChanged: \{[\s\S]*?^  \}/m)
  const refresh = qml.match(/^  function refresh\(\) \{[\s\S]*?^  \}/m)
  assert.ok(onCandidates && refresh)
  const candidatesHandler = vm.runInContext('(function() ' + onCandidates[0].replace(/^  onCandidatesChanged:\s*/, '') + ')', context)
  Object.defineProperty(context, 'allWindows', {
    get() { return root._allWindows },
    set(v) { root._allWindows = v; candidatesHandler() }
  })
  vm.runInContext(refresh[0] + '\nrefresh()', context)
  assert.equal(rebuilds, 1, 'refresh() must rebuild rows exactly once')
  assert.equal(root.refreshing, false)
})

test('typing exits cycle mode and allows AltGr and emoji input', () => {
  const vm = require('node:vm')
  const root = { filterText: '', cycleMode: true, selectedIndex: 2 }
  const context = vm.createContext({ root, filterText: '', selectedIndex: 2, rebuildRows() {} })
  const setFilter = qml.match(/^  function setFilter\(value\) \{[\s\S]*?^  \}/m)
  assert.ok(setFilter)
  vm.runInContext(setFilter[0] + '\nsetFilter("err")', context)
  assert.equal(root.cycleMode, false, 'typing a filter exits cycle mode')
  assert.match(qml, /root\.cycleMode && !root\.filterText && event\.modifiers === Qt\.NoModifier/)
  assert.match(qml, /Model\.isPrintableInput\(event\.text\)/)
})

test('moveSelectedHere defers move into applyPendingFocus via Hyprland.dispatch', () => {
  const vm = require('node:vm')
  const Model = require('../Model.js')
  const dispatches = []
  const win = { address: '0xabc', title: 'Term', workspace: { id: 2 }, wayland: { appId: 'kitty' } }
  const root = {
    pendingFocus: null, pendingMoveWorkspace: null, selectedWindow: win, selectedToplevel: win,
    dismiss() { dispatches.push('dismiss') }
  }
  const context = vm.createContext({
    root, Model, selectedToplevel: win, selectedWindow: win,
    Hyprland: {
      focusedWorkspace: { id: 1 },
      toplevels: { values: [win] },
      dispatch(cmd) { dispatches.push(cmd) }
    },
    pendingFocusBackstop: { restart() {}, stop() {} }
  })
  const moveFn = qml.match(/^  function moveSelectedHere\(\) \{[\s\S]*?^  \}/m)
  const applyFn = qml.match(/^  function applyPendingFocus\(\) \{[\s\S]*?^  \}/m)
  assert.ok(moveFn && applyFn)
  vm.runInContext(moveFn[0] + '\n' + applyFn[0], context)
  context.moveSelectedHere()
  assert.deepEqual(dispatches, ['dismiss'], 'move must not dispatch before overlay unmaps')
  assert.equal(root.pendingMoveWorkspace, 1)
  context.applyPendingFocus()
  assert.equal(dispatches.length, 4)
  assert.match(dispatches[1], /hl\.dsp\.window\.move/)
  assert.equal(dispatches[2], "hl.dsp.focus({ window = 'address:0xabc' })")
  assert.equal(dispatches[3], "hl.dsp.window.alter_zorder({ mode = 'top', window = 'address:0xabc' })")
})

test('iconSource caches lookups by appId and invalidates on desktop entry changes', () => {
  const vm = require('node:vm')
  const Model = require('../Model.js')
  let scans = 0
  const root = { iconCache: {}, shell: null }
  const context = vm.createContext({
    root, Model: Object.assign({}, Model, {
      desktopEntryForWindow(w, entries) { scans++; return Model.desktopEntryForWindow(w, entries) }
    }),
    DesktopEntries: { applications: { values: [{ id: 'foot.desktop', name: 'Foot', icon: 'foot' }] } },
    Quickshell: { iconPath(name) { return 'image://icon/' + name } }
  })
  const fn = qml.match(/^  function iconSource\(window\) \{[\s\S]*?^  \}/m)
  assert.ok(fn)
  vm.runInContext(fn[0], context)
  const w = { wayland: { appId: 'foot' } }
  assert.equal(context.iconSource(w), 'image://icon/foot')
  assert.equal(context.iconSource(w), 'image://icon/foot')
  assert.equal(scans, 1, 'second lookup must hit iconCache')
  assert.match(qml, /target:\s*DesktopEntries\.applications[\s\S]*?function onValuesChanged\(\) \{ root\.iconCache = \(\{\}\) \}/)
})

test('OcrIndexer marks empty scans and evicts single windows without wiping cache', () => {
  const ocr = source('services/OcrIndexer.qml')
  assert.match(ocr, /property var scannedAddresses: \(\{\}\)/)
  assert.match(ocr, /root\.scannedAddresses\[address\] = true/)
  assert.match(ocr, /Model\.prioritizeOcrAddresses\(root\.windows, root\.query, root\.scannedAddresses, root\.ocrTextByAddress\)/)
  assert.match(ocr, /function evict\(address\)/)
})

test('PreviewPane streams only active or pending buffer and guards zero parent size', () => {
  const pane = source('components/PreviewPane.qml')
  assert.match(pane, /live: root\.opened && root\.previewSourceA !== null && \(root\.activePreview === 0 \|\| root\.pendingPreview === 0\)/)
  assert.match(pane, /live: root\.opened && root\.previewSourceB !== null && \(root\.activePreview === 1 \|\| root\.pendingPreview === 1\)/)
  assert.match(pane, /parent\.width > 0 \? Math\.min\(root\.previewConstraintWidth, parent\.width\) : root\.previewConstraintWidth/)
  assert.match(pane, /parent\.height > 0 \? Math\.min\(root\.previewConstraintHeight, parent\.height\) : root\.previewConstraintHeight/)
})
