const assert = require("node:assert/strict")
const Model = require("../Model.js")

const active = { title: "Browser", activated: true, wayland: { appId: "chromium" }, workspace: { id: 1 }, lastIpcObject: { focusHistoryID: 0 } }
const previous = { title: "Terminal", activated: false, wayland: { appId: "foot" }, workspace: { id: 2 }, lastIpcObject: { focusHistoryID: 1 } }
const old = { title: "Notes", activated: false, lastIpcObject: { class: "obsidian", focusHistoryID: 8 }, workspace: { id: 3 } }

assert.deepEqual(Model.sortedWindows([old, previous, active]), [active, previous, old])
assert.equal(Model.isCurrent(active), true)
assert.equal(Model.isCurrent({ activated: false, lastIpcObject: { focusHistoryID: 0 } }), true)
assert.deepEqual(Model.filteredWindows([active, previous, old], "foot"), [previous])
assert.deepEqual(Model.filteredWindows([active, previous, old], "notes"), [old])
// Quickshell leaks title-only toplevels (no class, no workspace) after apps close (#13).
const ghost = { address: "0xdead", title: "Spotify", activated: false, workspace: null, lastIpcObject: {} }
assert.deepEqual(Model.managedWindows([active, ghost, previous, undefined]), [active, previous],
  "workspace-less toplevels are not windows Hyprland manages")
assert.deepEqual(Model.managedWindows(null), [])
const visualOnly = { address: "0xabc", title: "Terminal", lastIpcObject: { class: "kitty" } }
assert.deepEqual(Model.filteredWindows([visualOnly], "ERR_404_DATABASE"), [])
assert.deepEqual(
  Model.filteredWindows([visualOnly], "ERR_404_DATABASE", { abc: "Build failed: ERR_404_DATABASE" }),
  [visualOnly],
  "OCR text must participate in normal case-insensitive filtering"
)
// --- OCR layout: TSV word boxes become highlight regions for OCR-only matches ---
const tsv = [
  "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext",
  "1\t1\t0\t0\t0\t0\t0\t0\t1000\t500\t-1\t",
  "5	1\t1\t1\t1\t1\t100\t50\t200\t20\t95\tBuild",
  "5	1\t1\t1\t1\t2\t320\t50\t300\t20\t95\tERR_404_DATABASE",
  "5	1\t2\t1\t1\t1\t100\t400\t100\t20\t95\tother"
].join("\n")
const layout = Model.parseOcrTsv(tsv)
assert.equal(layout.text, "Build ERR_404_DATABASE\nother")
const ocrIndex = { abc: layout }
const rounded = boxes => boxes.map(b => ({ x: +b.x.toFixed(4), y: +b.y.toFixed(4), w: +b.w.toFixed(4), h: +b.h.toFixed(4) }))
assert.deepEqual(Model.filteredWindows([visualOnly], "err_404", ocrIndex), [visualOnly])
assert.deepEqual(rounded(Model.ocrHighlights(visualOnly, "err_404", ocrIndex)), [{ x: 0.32, y: 0.1, w: 0.3, h: 0.04 }])
assert.deepEqual(rounded(Model.ocrHighlights(visualOnly, "build err", ocrIndex)), [{ x: 0.1, y: 0.1, w: 0.52, h: 0.04 }],
  "phrase matches span every overlapping word")
assert.deepEqual(Model.ocrHighlights(visualOnly, "terminal", ocrIndex), [],
  "metadata matches are not highlighted in the preview")
assert.deepEqual(Model.ocrHighlights(visualOnly, "missing", ocrIndex), [])
assert.deepEqual(Model.parseOcrTsv("").lines, [])
// toLowerCase() turns "İ" into two code units; later word boxes must not shift.
const dottedTsv = [
  "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext",
  "1\t1\t0\t0\t0\t0\t0\t0\t1000\t500\t-1\t",
  "5\t1\t1\t1\t1\t1\t0\t50\t100\t20\t95\tİSTANBUL",
  "5\t1\t1\t1\t1\t2\t120\t50\t100\t20\t95\tİZMİR",
  "5\t1\t1\t1\t1\t3\t320\t50\t300\t20\t95\tdeploy",
  "5\t1\t1\t1\t1\t4\t700\t50\t100\t20\t95\tnow"
].join("\n")
assert.deepEqual(rounded(Model.ocrHighlights(visualOnly, "deploy", { abc: Model.parseOcrTsv(dottedTsv) })),
  [{ x: 0.32, y: 0.1, w: 0.3, h: 0.04 }], "case folding that changes length must not shift highlight boxes")

const longTitle = { title: "x".repeat(180) + "needle", lastIpcObject: { class: "app" } }
assert.deepEqual(Model.filteredWindows([longTitle], "needle"), [longTitle],
  "search must use full metadata rather than display-truncated labels")
assert.equal(Model.detail(old), "obsidian · ws 3")
assert.equal(Model.label({ title: "x".repeat(161) }), "x".repeat(159) + "…")
assert.equal(Model.detail({ wayland: { appId: "x".repeat(161) } }), "x".repeat(159) + "…")
assert.equal(Model.label({ title: "x".repeat(158) + "😀 tail" }), "x".repeat(158) + "…",
  "truncation must not leave half of a surrogate pair")
assert.equal(Model.label({ title: "x".repeat(157) + "😀 tail" }), "x".repeat(157) + "😀…")

// --- window lifetime: delegate rows contain scalars, never compositor QObjects ---
const liveWindow = {
  address: "0xabc",
  title: "Editor",
  activated: true,
  wayland: { appId: "code" },
  workspace: { id: 4 },
  monitor: { name: "DP-1" },
  lastIpcObject: { focusHistoryID: 2 }
}
const snapshot = Model.windowSnapshot(liveWindow)
assert.deepEqual(snapshot, {
  address: "0xabc",
  title: "Editor",
  activated: true,
  workspace: { id: 4 },
  monitor: { name: "DP-1" },
  lastIpcObject: { class: "code", focusHistoryID: 2 }
})
assert.notEqual(snapshot.monitor, liveWindow.monitor, "monitor metadata must be copied")
assert.deepEqual(Model.scopedWindows([snapshot], "monitor", { monitorName: "DP-1" }), [snapshot])
assert.equal(snapshot.wayland, undefined, "delegate snapshots must not retain Toplevel QObjects")
assert.notEqual(snapshot.workspace, liveWindow.workspace, "workspace metadata must be copied")
assert.equal(Model.windowForAddress([liveWindow], "abc"), liveWindow)
assert.equal(Model.windowForAddress([liveWindow], "0xdead"), null)

// --- application icon lookup ---
const desktopEntries = [
  { id: "foot.desktop", name: "Foot", icon: "foot" },
  { id: "visual-studio-code.desktop", name: "Visual Studio Code", icon: "visual-studio-code" },
  { id: "org.telegram.desktop", name: "Telegram Desktop", icon: "telegram" }
]
assert.equal(Model.desktopEntryForWindow({ wayland: { appId: "foot" } }, desktopEntries), desktopEntries[0])
assert.equal(Model.desktopEntryForWindow({ wayland: { appId: "code" } }, desktopEntries), desktopEntries[1])
assert.equal(Model.desktopEntryForWindow({ lastIpcObject: { class: "telegram" } }, desktopEntries), desktopEntries[2])
assert.equal(Model.desktopEntryForWindow({ wayland: { appId: "unknown-app" } }, desktopEntries), null)

// --- focusCommand: switching to windows on other workspaces ---
// Reproduces the bug: confirming a selection previously used the native
// activate path, which focuses the window but does NOT move to its workspace,
// and the plain `focuswindow` fallback dropped the 0x address prefix, so the
// lookup silently missed. Verifies the fix always dispatches an explicit,
// workspace-switching command.
const target = { title: "Browser", address: "55ea685ceda0", workspace: { id: 5 } }
const targetHex = { title: "Browser", address: "0x55ea685ceda0", workspace: { id: 5 } }
const expected = "if hyprctl dispatch \"hl.dsp.focus({ window = 'address:0x55ea685ceda0' })\" >/dev/null 2>&1; then " +
  "hyprctl dispatch \"hl.dsp.window.alter_zorder({ mode = 'top', window = 'address:0x55ea685ceda0' })\"; " +
  "else hyprctl dispatch focuswindow \"address:0x55ea685ceda0\"; fi"

assert.ok(Model.focusCommand(target), "window with address must produce a dispatch command")
assert.equal(Model.focusCommand(target), expected, "address must be normalized with 0x prefix")
assert.equal(Model.focusCommand(targetHex), expected, "existing 0x prefix must be preserved")
// Run the command against a fake hyprctl: Lua focus must be followed by a
// raise (floating windows stay behind otherwise, #14); without Lua, fall back.
const focusCalls = (luaWorks) => {
  const nodeFs = require("node:fs")
  const dir = nodeFs.mkdtempSync(require("node:os").tmpdir() + "/omaswitch-")
  nodeFs.writeFileSync(dir + "/hyprctl", "#!/bin/sh\necho \"$*\" >> \"$LOG\"\n" +
    (luaWorks ? "exit 0\n" : "case \"$*\" in *hl.dsp*) exit 1;; esac\n"), { mode: 0o755 })
  require("node:child_process").execFileSync("sh", ["-c", Model.focusCommand(target)],
    { env: { PATH: dir + ":/usr/bin:/bin", LOG: dir + "/log" } })
  const calls = nodeFs.readFileSync(dir + "/log", "utf8").trim().split("\n")
  nodeFs.rmSync(dir, { recursive: true })
  return calls
}
assert.deepEqual(focusCalls(true), [
  "dispatch hl.dsp.focus({ window = 'address:0x55ea685ceda0' })",
  "dispatch hl.dsp.window.alter_zorder({ mode = 'top', window = 'address:0x55ea685ceda0' })"
], "Lua focus must raise the focused window")
assert.deepEqual(focusCalls(false), [
  "dispatch hl.dsp.focus({ window = 'address:0x55ea685ceda0' })",
  "dispatch focuswindow address:0x55ea685ceda0"
], "plain focuswindow must remain as the stock-Hyprland fallback")
assert.equal(Model.focusCommand({}), null, "no address cannot produce a focus command")
assert.equal(Model.focusCommand(null), null, "no window cannot produce a focus command")
assert.equal(Model.focusCommand({ address: "abc'; touch /tmp/pwned; '" }), null,
  "non-hex compositor addresses must never reach a shell command")
// Exercise the shipped QML capture handlers without a compositor or timing luck.
const fs = require("node:fs")
const vm = require("node:vm")
const qml = fs.readFileSync(__dirname + "/../Switcher.qml", "utf8")
const ocrIndexer = fs.readFileSync(__dirname + "/../services/OcrIndexer.qml", "utf8")
assert.match(qml, /function setFilter\(value\) \{[^}]*\n  \}\s+function refresh\(\)/, "close the filter handler before declaring refresh")
assert.match(qml, /onTextByAddressChanged:\s*if \(root\.opened\) Qt\.callLater\(root\.refreshAfterOcr\)/)
for (const event of ["Inserted", "Removed"])
  assert.match(qml, new RegExp(`onObject${event}Post\\(\\) [^}]*Qt\\.callLater\\(root\\.refreshAfterEvents\\)`))
assert.match(qml, /function refreshAfterEvents\(\) \{\s*if \(!root\.opened\) return\s*root\.refresh\(\)\s*ocrIndexer\.beginOcrIndex\(\)/)
assert.match(ocrIndexer, /onStreamFinished: \{\s*ocrProcess\.output = text\s*ocrProcess\.streamDone = true\s*ocrProcess\.maybeComplete\(\)/)
assert.match(ocrIndexer, /visible: root\.enabled && root\.ocrCaptureSource !== null/)
assert.match(qml, /\.map\(function\(window\) \{ return Model\.windowSnapshot\(window, root\.minimizedOrigins\) \}\)/, "ListView rows must use scalar snapshots")
assert.match(qml, /function refresh\(\) \{[\s\S]*?var sorted = Model\.sortedWindows\(Model\.managedWindows\(Hyprland\.toplevels\.values\)[\s\S]*?allWindows = sorted\b/,
  "rows must skip stale workspace-less toplevels")
const previewQml = fs.readFileSync(__dirname + "/../components/PreviewPane.qml", "utf8")
assert.match(qml, /onObjectRemovedPre\(window\)[^}]*previewPane\.release\(/)
assert.match(previewQml, /function release\(source\)[^}]*previewSourceA === source[^}]*previewSourceB === source[^}]*resetPreview\(\)/,
  "capture sources must clear before any retained toplevel is destroyed")
assert.match(qml, /function close\(\)[\s\S]*?root\.rows = \[\][\s\S]*?root\.allWindows = \[\]/,
  "closing the overlay must release all row snapshots")
assert.match(ocrIndexer, /query\.trim\(\)\.length >= 3[\s\S]*?beginOcrIndex\(\)/,
  "OCR must remain lazy until a meaningful search query exists")
assert.ok(
  ocrIndexer.includes('"timeout", "8s", "tesseract", path, "stdout"') &&
  ocrIndexer.includes('"--dpi", "150", "tsv"]') &&
  ocrIndexer.includes('Quickshell.execDetached(["rm", "-f", path])'),
  "OCR must invoke local tesseract without a shell and delete its temporary capture"
)
assert.match(ocrIndexer, /\^\[A-Za-z0-9_\+\-\]\+\$[\s\S]*?languages = "eng"/,
  "OCR language configuration must be validated before reaching a process")
assert.match(ocrIndexer, /runtimeDir[\s\S]*?\(\^\|\\\/\)\\\.\\\.\(\\\/\|\$\)/,
  "OCR must reject unsafe runtime directory traversal")
assert.match(ocrIndexer, /function reset\(\)[\s\S]*?ocrTextByAddress = \(\{\}\)/,
  "OCR text must remain session-only and clear when the overlay closes")
assert.match(ocrIndexer, /omaswitch-ocr-" \+[\s\S]*?Date\.now\(\)[\s\S]*?Math\.random\(\)/,
  "each OCR capture must use a unique runtime-directory path")
assert.match(ocrIndexer, /property int generation: -1[\s\S]*?property bool streamDone: false[\s\S]*?property bool exitedDone: false[\s\S]*?property bool active: false/,
  "OCR process reuse must wait for an immutable generation and both exit signals")
assert.match(qml, /function onObjectRemovedPre\(window\) \{[\s\S]*?ocrIndexer\.evict\(window\)/,
  "window removal must evict cached OCR text before an address can be reused")
const grabHandler = ocrIndexer.match(/^  function grabOcrFrame\(\) \{[\s\S]*?^  \}/m)
assert.ok(grabHandler)
const captureContext = vm.createContext({
  Qt: { size: function(width, height) { return { width, height } } },
  Quickshell: { env: function() { return "/run/user/1000" } }
})
vm.runInContext(grabHandler[0], captureContext)
for (const [width, height, dpr, expectedWidth, expectedHeight] of [
  [1920, 1080, 1, 3840, 2160],
  [3840, 2160, 1, 7680, 4320],
  [3840, 2160, 1.25, 6144, 3455],
  [3840, 2160, 1.5, 5120, 2880],
  [3840, 2160, 1.75, 4387, 2468],
  [3840, 2160, 2, 3840, 2160],
  [2160, 3840, 2, 2160, 3840],
  [5120, 1440, 1, 7680, 2160],
  [7680, 4320, 1, 7680, 4320],
  [10240, 2880, 2, 7680, 2160]
]) {
  let target
  captureContext.root = {
    ocrAddress: "abc", ocrCaptureSource: {}, ocrGrabPending: false,
    ocrGeneration: 1, ocrCaptureSerial: 0
  }
  captureContext.ocrCaptureView = {
    hasContent: true, sourceSize: { width, height },
    Screen: { devicePixelRatio: dpr },
    grabToImage: function(callback, size) { target = size; return true }
  }
  captureContext.grabOcrFrame()
  assert.deepEqual([Math.round(target.width * dpr), Math.round(target.height * dpr)], [expectedWidth, expectedHeight],
    "OCR capture must render at 2x logical size (not 2x a HiDPI buffer), preserve aspect ratio, and bound physical pixels")
}
{
  // Fractional scaling: Screen rounds 1.5 up to 2, but grabToImage uses the
  // host window's 1.5. Sizing from Screen rendered 0.75x and broke OCR.
  let target
  captureContext.root.ocrGrabPending = false
  captureContext.ocrCaptureView = {
    hasContent: true, sourceSize: { width: 1884, height: 1022 },
    Screen: { devicePixelRatio: 2 },
    Window: { window: { devicePixelRatio: 1.5 } },
    grabToImage: function(callback, size) { target = size; return true }
  }
  captureContext.grabOcrFrame()
  assert.deepEqual([Math.round(target.width * 1.5), Math.round(target.height * 1.5)], [2511, 1362],
    "OCR capture must size from the host window's fractional device pixel ratio")
}
const timeoutHandler = previewQml.match(/id: previewCaptureTimeout[\s\S]*?onTriggered: \{([\s\S]*?)^    \}/m)
assert.ok(timeoutHandler, "pending preview captures must have bounded cancellation")
const targetHandler = previewQml.match(/^  onPreviewTargetChanged: \{([\s\S]*?)^  \}/m)
assert.ok(targetHandler)
const root = {
  opened: true, previewTarget: null, previewSourceA: null, previewSourceB: null,
  activePreview: -1, pendingPreview: -1, previewAvailable: false
}
const later = []
let timeoutRunning = false
const previewViewA = { hasContent: false }
const previewViewB = { hasContent: false }
const context = vm.createContext({
  root, previewViewA, previewViewB,
  Qt: { callLater: function(callback) { later.push(callback) } },
  previewCaptureTimeout: {
    restart: function() { timeoutRunning = true },
    stop: function() { timeoutRunning = false }
  }
})
Object.defineProperty(context, "previewTarget", { get: function() { return root.previewTarget } })
for (const name of ["queuePreview", "previewReady", "cancelPendingPreview", "resetPreview"]) {
  const handler = previewQml.match(new RegExp("^  function " + name + "\\([^)]*\\) \\{[\\s\\S]*?^  \\}", "m"))
  assert.ok(handler, name)
  root[name] = vm.runInContext("(" + handler[0] + ")", context)
}

root.previewTarget = "no-frame"
root.queuePreview(root.previewTarget)
assert.equal(timeoutRunning, true)
root.previewTarget = "healthy"
root.queuePreview(root.previewTarget)
assert.equal(root.previewSourceA, "no-frame", "do not retarget an in-flight capture")
vm.runInContext(timeoutHandler[1], context)
assert.equal(root.previewSourceA, null)
assert.equal(timeoutRunning, false)
assert.equal(later.length, 1)
later.shift()()
assert.equal(root.previewSourceA, "healthy", "a failed capture must not block the newest target")
assert.equal(timeoutRunning, true)
root.previewReady(0)
assert.equal(root.activePreview, 0)
assert.equal(root.pendingPreview, -1)
assert.equal(timeoutRunning, false)

root.previewTarget = "failed-standby"
root.queuePreview(root.previewTarget)
vm.runInContext(timeoutHandler[1], context)
assert.equal(root.activePreview, 0, "a failed standby capture must retain the current frame")
assert.equal(root.previewSourceA, "healthy")
assert.equal(root.previewSourceB, null)

root.resetPreview()
root.previewTarget = "no-frame"
root.queuePreview(root.previewTarget)
vm.runInContext(timeoutHandler[1], context)
assert.equal(root.pendingPreview, -1)
assert.equal(later.length, 0, "do not repeatedly retry an unavailable source")

root.previewTarget = "old"
root.queuePreview(root.previewTarget)
root.previewTarget = "new"
root.previewReady(0)
assert.equal(root.activePreview, -1, "a stale frame must not replace the selected preview")
assert.equal(timeoutRunning, false)
assert.equal(later.length, 1)
root.opened = false
root.previewTarget = null
vm.runInContext("(function() {" + targetHandler[1] + "})()", context)
later.shift()()
assert.equal(root.previewSourceA, null, "a queued capture must not restart after closing")
assert.equal(root.previewSourceB, null)
assert.equal(timeoutRunning, false)

root.opened = true
root.activePreview = 0
root.previewSourceA = "old"
root.previewSourceB = "cached"
previewViewB.hasContent = true
root.queuePreview("cached")
assert.equal(root.activePreview, 1, "a ready standby buffer needs no new frame event")
assert.equal(timeoutRunning, false)

root.resetPreview()
let captureSourceA = null
Object.defineProperty(root, "previewSourceA", {
  get: function() { return captureSourceA },
  set: function(value) {
    captureSourceA = value
    previewViewA.hasContent = value !== null
    if (previewViewA.hasContent) root.previewReady(0)
  }
})
root.previewTarget = "instant"
root.queuePreview(root.previewTarget)
assert.equal(root.activePreview, 0)
assert.equal(timeoutRunning, false, "subscribe before assigning a source that becomes ready synchronously")

console.log("Model and preview lifecycle checks passed")

// --- MRU ordering: unranked windows (no meaningful focusHistoryID) ---
// Hyprland reports focusHistoryID: null / "" for windows not meaningfully in
// the focus history (transient/popup clients). Number(null) === 0 and
// Number("") === 0, so the old historyRank() wrongly ranked them as the
// current window (rank 0), surfacing stale windows above genuinely recent
// ones and mislabeling them as current. They must sort AFTER all ranked
// windows, in source order, and never be treated as current.
const editorCur = { title: "Editor", activated: true, lastIpcObject: { focusHistoryID: 0 }, wayland: { appId: "ed" } }
const termPrev = { title: "Term", activated: false, lastIpcObject: { focusHistoryID: 1 }, wayland: { appId: "foot" } }
const staleNull = { title: "StalePopup", activated: false, lastIpcObject: { focusHistoryID: null }, wayland: { appId: "popup" } }
const staleEmpty = { title: "Mystery", activated: false, lastIpcObject: { focusHistoryID: "" }, wayland: { appId: "unknown" } }
const staleBlank = { title: "Blank", activated: false, lastIpcObject: { focusHistoryID: " " }, wayland: { appId: "blank" } }

assert.deepEqual(
  Model.sortedWindows([termPrev, editorCur, staleNull, staleEmpty, staleBlank]).map(function(w) { return w.title }),
  ["Editor", "Term", "StalePopup", "Mystery", "Blank"],
  "unranked windows must sort AFTER ranked ones, in source order"
)

assert.equal(Model.isCurrent(staleNull), false, "null focusHistoryID must not be current")
assert.equal(Model.isCurrent(staleEmpty), false, "empty focusHistoryID must not be current")
assert.equal(Model.isCurrent({ activated: false, lastIpcObject: {} }), false, "missing focusHistoryID must not be current")
assert.equal(Model.isCurrent(editorCur), true, "activated window must be current")
assert.equal(Model.isCurrent({ activated: false, lastIpcObject: { focusHistoryID: 0 } }), true, "real rank 0 must be current")

// --- normalizeAddress: toplevel vs event-payload address forms ---
// Toplevels expose "0x55ea685ceda0" while the activewindowv2 event payload is
// the bare "55ea685ceda0". Comparing the two forms directly never matches, so
// the MRU would never recognise the window that was just focused.
assert.equal(Model.normalizeAddress("55ea685ceda0"), "0x55ea685ceda0", "bare address gains 0x")
assert.equal(Model.normalizeAddress("0x55ea685ceda0"), "0x55ea685ceda0", "0x form is preserved")
assert.equal(Model.normalizeAddress(" 55ea685ceda0 "), "0x55ea685ceda0", "surrounding space is trimmed")
assert.equal(Model.normalizeAddress(""), "", "empty stays empty")
assert.equal(Model.normalizeAddress("   "), "", "whitespace-only stays empty")
assert.equal(Model.normalizeAddress(null), "", "null stays empty")
assert.equal(Model.normalizeAddress(undefined), "", "undefined stays empty")
assert.equal(Model.normalizeAddress("../escape"), "", "non-hex addresses are rejected")

// --- sortedWindows(rankFn): caller-supplied ordering ---
// lastIpcObject is a cached snapshot that is not refreshed when focus moves, so
// focusHistoryID can name a stale window as rank 0 and the cycle pre-selection
// then lands on the window already focused. Switcher.qml supplies an MRU rank
// built from activewindowv2 events instead; the default must stay focusRank.
const byTitle = { Editor: 2, Term: 0, Notes: 1 }
assert.deepEqual(
  Model.sortedWindows([editorCur, termPrev, old], function(w) { return byTitle[w.title] }).map(function(w) { return w.title }),
  ["Term", "Notes", "Editor"],
  "rankFn must override focusRank"
)
assert.deepEqual(
  Model.sortedWindows([termPrev, editorCur, old]).map(function(w) { return w.title }),
  ["Editor", "Term", "Notes"],
  "omitting rankFn must keep the focusRank default"
)
assert.deepEqual(
  Model.sortedWindows([termPrev, editorCur, old], null).map(function(w) { return w.title }),
  ["Editor", "Term", "Notes"],
  "a non-function rankFn must fall back to focusRank"
)
assert.deepEqual(
  Model.sortedWindows([editorCur, termPrev], function() { return 0 }).map(function(w) { return w.title }),
  ["Editor", "Term"],
  "equal ranks must preserve source order"
)

// historyRank is exported so Switcher.qml can seed unseen windows with it.
assert.equal(Model.historyRank(editorCur), 0, "ranked window keeps its history rank")
assert.equal(Model.historyRank(staleNull), 1000000, "unranked window sorts last")

// --- MRU ordering across workspaces ---
// Quickshell's cached lastIpcObject ranks can become stale because focusing one
// client changes every client's rank, while not every cached object refreshes.
// The live activewindowv2 address order must take precedence across desktops.
const wsCurrent = { address: "aaa", title: "Current", activated: true, lastIpcObject: { focusHistoryID: 0 }, workspace: { id: 5 } }
const wsPrevious = { address: "0xbbb", title: "Previous", activated: false, lastIpcObject: { focusHistoryID: 9 }, workspace: { id: 2 } }
const wsStaleSecond = { address: "ccc", title: "Stale second", activated: false, lastIpcObject: { focusHistoryID: 1 }, workspace: { id: 5 } }

assert.deepEqual(
  Model.sortedWindows([wsStaleSecond, wsPrevious, wsCurrent], ["0xaaa", "bbb", "0xccc"]).map(function(w) { return w.title }),
  ["Current", "Previous", "Stale second"],
  "live global MRU addresses must override stale cached ranks across workspaces"
)
assert.deepEqual(Model.promoteAddress(["aaa", "bbb", "ccc"], "0xbbb"), ["bbb", "aaa", "ccc"])
assert.deepEqual(
  Model.addressesByHistory([
    { address: "0xccc", focusHistoryID: 8 },
    { address: "0xaaa", focusHistoryID: 0 },
    { address: "aaa", focusHistoryID: 0 },
    { address: "0xbbb", focusHistoryID: 1 }
  ]),
  ["aaa", "bbb", "ccc"]
)

var replayed = ["ddd", "eee"]
var seededMru = ["aaa", "bbb", "ccc"]
for (var replayIndex = replayed.length - 1; replayIndex >= 0; replayIndex--)
  seededMru = Model.promoteAddress(seededMru, replayed[replayIndex])
assert.deepEqual(seededMru, ["ddd", "eee", "aaa", "bbb", "ccc"])
console.log("Model checks passed")

// --- Task 3: scopedWindows, titleMatch, displayRows, windowRowIndex, stepWindowRow, clampSelection, matchSnippet, appCycleIndex, closeTarget, moveHereLua ---

const a1 = { address: "0xa1", title: "App A", workspace: { id: 1 }, monitor: { name: "DP-1" }, wayland: { appId: "app-a" } }
const b2 = { address: "0xb2", title: "App B", workspace: { id: 2 }, monitor: { name: "HDMI-A-1" }, wayland: { appId: "app-b" } }
const w1a = { address: "0xw1a", title: "Window 1A", workspace: { id: 1 }, wayland: { appId: "shared-app" } }
const w2a = { address: "0xw2a", title: "Window 2A", workspace: { id: 2 }, wayland: { appId: "different-app" } }
const w1b = { address: "0xw1b", title: "Window 1B", workspace: { id: 1 }, wayland: { appId: "shared-app" } }
const tenWindows = Array.from({ length: 10 }, (_, i) => ({
  address: "0xten" + i,
  title: "Window " + i,
  workspace: { id: 1 },
  wayland: { appId: "app" + i }
}))
const soloRows = Model.displayRows([w1a], { group: false })

// scopedWindows
assert.deepEqual(Model.scopedWindows([a1, b2], "workspace", { workspaceId: 2 }), [b2])
assert.deepEqual(Model.scopedWindows([a1, b2], "monitor", { monitorName: "DP-1" }), [a1])
assert.deepEqual(Model.scopedWindows([a1, b2], "all", {}), [a1, b2])

// displayRows and jump numbers
const rows = Model.displayRows([w1a, w2a, w1b], { group: true })
assert.deepEqual(rows.map(r => r.kind), ["header", "window", "window", "header", "window"])
assert.deepEqual(rows.filter(r => r.kind === "window").map(r => r.jump), [1, 2, 3])
assert.equal(rows[2].window, w1b)
assert.deepEqual(Model.displayRows([w1a, w2a], { group: false }).map(r => r.kind), ["window", "window"])
assert.equal(Model.displayRows(tenWindows, { group: false })[9].jump, null)

// windowRowIndex, stepWindowRow, clampSelection
assert.equal(Model.windowRowIndex(rows, 3), 4)
assert.equal(Model.stepWindowRow(rows, 2, 1), 4)
assert.equal(Model.stepWindowRow(rows, 4, 1), 1)
assert.equal(Model.clampSelection(rows, 9), 4)
assert.equal(Model.clampSelection([], 0), -1)

// matchSnippet
const ocr = { abc: "Build log\n  npm ERR! code ERR_404_DATABASE while fetching 🙂 more text here" }
assert.deepEqual(Model.matchSnippet(visualOnly, "err_404", ocr, 80).match, "ERR_404")
assert.equal(Model.matchSnippet(active, "browser", ocr, 80), null)
assert.deepEqual(Model.matchSnippet(visualOnly, "🙂", { abc: "Build log\nİ 🙂 done" }), {
  before: "İ ", match: "🙂", after: " done"
})
const longSnippet = Model.matchSnippet(visualOnly, "fetching", { abc: "x".repeat(300) + " fetching " + "🙂".repeat(100) }, 40)
assert.ok((longSnippet.before + longSnippet.match + longSnippet.after).length <= 40)
assert.ok(!/[\uD800-\uDBFF]$/.test(longSnippet.before))
assert.ok(!/[\uD800-\uDBFF]$/.test(longSnippet.match))
assert.ok(!/^[\uDC00-\uDFFF]/.test(longSnippet.after))

// appCycleIndex
assert.equal(Model.appCycleIndex(rows, 1, 1), 2) // w1a at index 1, next same app is w1b at index 2 (window row)
assert.equal(Model.appCycleIndex(soloRows, 0, 1), 0)

// titleMatch
assert.deepEqual(Model.titleMatch({ title: "GitHub - Pull" }, "hub"), { before: "Git", match: "Hub", after: " - Pull" })
assert.equal(Model.titleMatch({ title: "x" }, ""), null)
assert.deepEqual(Model.titleMatch({ title: "İ GitHub" }, "hub"), { before: "İ Git", match: "Hub", after: "" })
// Typing a plain "i" must find "İ": its default lowercase is "i" + U+0307.
const dotted = { title: "İstanbul probe", lastIpcObject: { class: "kitty" } }
assert.deepEqual(Model.filteredWindows([dotted], "istanbul"), [dotted], "a plain i must match a dotted capital İ")
assert.deepEqual(Model.titleMatch(dotted, "istanbul"), { before: "", match: "İstanbul", after: " probe" })
assert.deepEqual(rounded(Model.ocrHighlights(visualOnly, "izmir", { abc: Model.parseOcrTsv(dottedTsv) })),
  [{ x: 0.12, y: 0.1, w: 0.1, h: 0.04 }], "OCR boxes must find İ words from a plain i query")

// moveHereLua and closeTarget
assert.match(Model.moveHereLua({ address: "0xabc", workspace: { id: 3 } }, 1), /hl\.dsp\.window\.move\(\{ workspace = '1', follow = false, window = 'address:0xabc' \}\)/)
assert.equal(Model.moveHereLua({ address: "0xabc", workspace: { id: 1 } }, 1), null)
assert.equal(Model.moveHereLua({ address: "0xabc", workspace: { id: 1 } }, "not a workspace ID"), null)
assert.equal(Model.closeTarget({}), null)

// --- excluded: omit windows by app/class or title ---
assert.equal(Model.excluded(active, []), false)
assert.equal(Model.excluded(active, [/^chromium$/i]), true)
assert.equal(Model.excluded(active, [/^foot$/i]), false)
const pcloud = { title: "pCloud", wayland: { appId: "pcloud.bin" } }
assert.equal(Model.excluded(pcloud, [/^pcloud/i]), true)
assert.equal(Model.excluded(pcloud, [/^signal$/i]), false)
assert.equal(Model.excluded(pcloud, [/pcloud\.bin$/i]), true)
// A pattern matching only the title (not the appId) must still omit the window.
assert.equal(Model.excluded({ title: "Signal", wayland: { appId: "org.signal.desktop" } }, [/^signal$/i]), true)
// Matching is against the class too (X11 windows have no wayland appId).
assert.equal(Model.excluded({ title: "Notes", lastIpcObject: { class: "obsidian" } }, [/^obsidian$/i]), true)
assert.equal(Model.excluded(null, [/^chromium$/i]), false)

// --- special workspaces preserved in snapshots, details, headers, and search ---
const specialLive = {
  address: "0xspec",
  title: "Terminal",
  activated: false,
  wayland: { appId: "kitty" },
  workspace: { id: -98, name: "special:scratchpad" },
  lastIpcObject: { focusHistoryID: 1 }
}
const specialSnap = Model.windowSnapshot(specialLive)
assert.deepEqual(specialSnap.workspace, { id: -98, name: "special:scratchpad" })
assert.equal(Model.detail(specialSnap), "kitty · special scratchpad")
assert.equal(Model.displayRows([specialSnap], { group: true })[0].label, "Special scratchpad")
assert.deepEqual(Model.filteredWindows([specialSnap], "scratchpad"), [specialSnap])

// --- focusDispatches: direct Hyprland IPC focus + raise ---
assert.deepEqual(Model.focusDispatches(target), [
  "hl.dsp.focus({ window = 'address:0x55ea685ceda0' })",
  "hl.dsp.window.alter_zorder({ mode = 'top', window = 'address:0x55ea685ceda0' })"
])
assert.deepEqual(Model.focusDispatches({}), [])
assert.deepEqual(Model.focusDispatches({ address: "abc'; evil" }), [])

// --- removeAddress and promoteAddress cap ---
assert.deepEqual(Model.removeAddress(["aaa", "bbb", "ccc"], "0xbbb"), ["aaa", "ccc"])
assert.deepEqual(Model.removeAddress(["aaa", "bbb"], null), ["aaa", "bbb"])
const many = Array.from({ length: 300 }, (_, i) => i.toString(16))
assert.equal(Model.promoteAddress(many, "0xdead").length, 256)
assert.equal(Model.promoteAddress(many, "0xdead")[0], "dead")

// --- isPrintableInput: ASCII, AltGr symbols, surrogate pairs, control chars ---
assert.equal(Model.isPrintableInput("a"), true)
assert.equal(Model.isPrintableInput("@"), true)
assert.equal(Model.isPrintableInput("€"), true)
assert.equal(Model.isPrintableInput("ü"), true)
assert.equal(Model.isPrintableInput("🙂"), true)
assert.equal(Model.isPrintableInput(""), false)
assert.equal(Model.isPrintableInput("\n"), false)
assert.equal(Model.isPrintableInput("\x7f"), false)
assert.equal(Model.isPrintableInput("\x85"), false)

// --- prioritizeOcrAddresses: skip scanned/indexed, unmatched metadata first ---
const ocrWin1 = { address: "0x1", title: "Alpha", wayland: { appId: "term" } }
const ocrWin2 = { address: "0x2", title: "Needle inside title", wayland: { appId: "term" } }
const ocrWin3 = { address: "0x3", title: "Gamma", wayland: { appId: "term" } }
const ocrWin4 = { address: "0x4", title: "Scanned empty", wayland: { appId: "term" } }
const ocrWin5 = { address: "0x5", title: "Already indexed", wayland: { appId: "term" } }
assert.deepEqual(
  Model.prioritizeOcrAddresses(
    [ocrWin2, ocrWin1, ocrWin4, ocrWin5, ocrWin3, ocrWin1],
    "needle",
    { "4": true },
    { "5": { text: "cached", lines: [] } }
  ),
  ["1", "3", "2"]
)

// --- minimized windows are listed under the workspace they came from ---
const origins = Model.minimizedOrigins([{ address: "0xabc", tags: ["pop", "omarchy-minimized-from-2*"] }, { address: "0xdef", tags: [] }])
assert.deepEqual(origins, { abc: 2 })
const parked = { address: "abc", title: "Chat", workspace: { id: -98, name: "special:minimized" } }
const restored = Model.windowSnapshot(parked, origins)
assert.deepEqual(restored.workspace, { id: 2 })
assert.equal(Model.displayRows([restored], { group: true })[0].label, "Workspace 2")
assert.match(Model.detail(restored), /ws 2 · minimized$/)
assert.deepEqual(Model.filteredWindows([restored], "minimized"), [restored])
assert.match(Model.moveHereLua(restored, 2), /workspace = '2'/)
assert.equal(Model.windowSnapshot(parked, {}).workspace.name, "special:minimized")
assert.equal(Model.windowSnapshot({ address: "abc", workspace: { id: 3 } }, origins).workspace.id, 3)

// --- a selection with no frame must not show the previous window's ---
root.resetPreview()
root.previewTarget = "shown"
root.queuePreview(root.previewTarget)
root.previewReady(0)
root.previewTarget = "blank"
root.queuePreview(root.previewTarget)
vm.runInContext(timeoutHandler[1], context)
assert.equal(root.previewFailed, true)
root.previewTarget = "shown"
root.queuePreview(root.previewTarget)
assert.equal(root.previewFailed, false)
