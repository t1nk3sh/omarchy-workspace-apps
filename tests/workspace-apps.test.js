"use strict"

const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const model = require("../WorkspaceApps.js")

const pluginDir = path.join(__dirname, "..")

test("claimingEntryId claims an app id passed to a terminal entry", () => {
  const entries = [
    { id: "kitty.desktop", execString: "kitty", command: ["kitty"], runInTerminal: false },
    { id: "code.desktop", execString: "code --app-id=code-url-handler %U", command: ["code"], runInTerminal: false }
  ]
  assert.equal(model.claimingEntryId("code-url-handler", entries), "code.desktop")
  assert.equal(model.claimingEntryId("kitty", entries), "")
  assert.equal(model.claimingEntryId("", entries), "")
})

test("claimingEntryId claims org.omarchy.<command> for a terminal entry", () => {
  const entries = [
    { id: "nvim.desktop", command: ["/usr/bin/nvim"], runInTerminal: true },
    { id: "htop.desktop", command: ["/usr/bin/htop"], runInTerminal: false }
  ]
  assert.equal(model.claimingEntryId("org.omarchy.nvim", entries), "nvim.desktop")
  assert.equal(model.claimingEntryId("org.omarchy.htop", entries), "")
  assert.equal(model.claimingEntryId("org.other.nvim", entries), "")
  assert.equal(model.claimingEntryId("org.omarchy.", entries), "")
})

test("webAppEntryId claims chrome windows on the same host", () => {
  const entries = [
    { id: "chrome-mail.desktop", startupClass: "chrome-mail.google.com__" }
  ]
  assert.equal(model.webAppEntryId("chrome-mail.google.com__mail/u/0", entries), "chrome-mail.desktop")
  assert.equal(model.webAppEntryId("chrome-other.example__", entries), "")
  assert.equal(model.webAppEntryId("firefox", entries), "")
  assert.equal(model.webAppEntryId("chrome-__", entries), "")
})

test("webAppEntryId claims a window opened by another browser for the same host", () => {
  const entries = [
    { id: "YouTube.desktop", startupClass: "chrome-youtube.com__-Default" },
    { id: "other.desktop", startupClass: "crx_abcdef" }
  ]
  assert.equal(model.webAppEntryId("brave-youtube.com__-Default", entries), "YouTube.desktop")
  assert.equal(model.webAppEntryId("brave-other.example__-Default", entries), "")
  assert.equal(model.webAppEntryId("brave-__", entries), "")
})

test("iconCandidates prefers the entry icon and falls back to the app id", () => {
  assert.deepEqual(model.iconCandidates("firefox", "firefox"), ["firefox"])
  assert.deepEqual(model.iconCandidates("", "org.gnome.Calculator"), ["org.gnome.Calculator"])
  assert.deepEqual(model.iconCandidates("", "org.omarchy.nvim"), ["org.omarchy.nvim", "nvim", "omarchy"])
  assert.deepEqual(model.iconCandidates("", "org.omarchy.omarchy"), ["org.omarchy.omarchy", "omarchy"])
  assert.deepEqual(model.iconCandidates("", "Omarchy"), ["Omarchy", "omarchy"])
  assert.deepEqual(model.iconCandidates("", ""), [])
})

test("workspaceWindows keeps live app windows, skips dialogs and nameless ones, and resolves entries", () => {
  const titled = { title: "From toplevel", wayland: { appId: "firefox", title: "From wayland" } }
  const entries = {
    firefox: { id: "firefox.desktop", name: "Firefox", icon: "firefox" },
    "org.omarchy.opencode": { id: "omarchy-agent-opencode.desktop", name: "OpenCode", icon: "omarchy-agent-opencode" }
  }
  const windows = model.workspaceWindows([
    null,
    { wayland: null },
    { wayland: { appId: "   " } },
    { wayland: { appId: "firefox", parent: {} }, title: "dialog" },
    { ...titled, activated: true, urgent: false },
    { wayland: { appId: "org.omarchy.opencode", title: "fallback title" }, title: "", urgent: true }
  ], appId => entries[appId] || null)

  assert.equal(windows.length, 2)
  assert.equal(windows[0].key, "firefox.desktop")
  assert.equal(windows[0].title, "From toplevel")
  assert.equal(windows[0].appName, "Firefox")
  assert.equal(windows[0].activated, true)
  assert.equal(windows[0].urgent, false)
  assert.equal(windows[0].entry, entries.firefox)
  assert.equal(windows[1].key, "omarchy-agent-opencode.desktop")
  assert.equal(windows[1].title, "fallback title")
  assert.equal(windows[1].urgent, true)
})

test("parseClientGeometry reads positions and floating flags keyed by address", () => {
  const raw = JSON.stringify([
    { address: "0xABC", at: [10, 20], size: [400, 300], floating: true },
    { address: "0xdef", at: [-640, 5], size: [640, 720], floating: false },
    { address: "0xbad", at: ["x", 0], size: [1, 1] },
    null
  ])
  const geometry = model.parseClientGeometry(raw)
  assert.deepEqual(Object.keys(geometry).sort(), ["0xabc", "0xdef"])
  assert.deepEqual(geometry["0xabc"], { x: 10, y: 20, width: 400, height: 300, floating: true })
  assert.deepEqual(geometry["0xdef"], { x: -640, y: 5, width: 640, height: 720, floating: false })
  assert.deepEqual(model.parseClientGeometry("not json"), {})
  assert.deepEqual(model.parseClientGeometry(""), {})
  assert.deepEqual(model.parseClientGeometry("{}"), {})
})

test("addressKey normalizes Hyprland addresses the same way on both sides", () => {
  assert.equal(model.addressKey("0xABC"), "0xabc")
  assert.equal(model.addressKey("ABC"), "0xabc")
  assert.equal(model.addressKey("  0xdef  "), "0xdef")
  assert.equal(model.addressKey(""), "")
  assert.equal(model.addressKey(null), "")
})

test("focusWithoutWarpExpression focuses an address and restores the cursor in one call", () => {
  const expression = model.focusWithoutWarpExpression("0xABC")
  assert.match(expression, /hl\.get_cursor_pos\(\)/)
  assert.match(expression, /hl\.dsp\.focus\(\{ window = "address:0xabc" \}\)/)
  assert.match(expression, /hl\.dsp\.cursor\.move\(\{ x = p\.x, y = p\.y \}\)/)
  // The cursor is read before focusing and put back afterwards, in the same
  // Lua chunk passed to a single hyprctl eval.
  assert.ok(expression.indexOf("get_cursor_pos") < expression.indexOf("dsp.focus"))
  assert.ok(expression.indexOf("dsp.focus") < expression.indexOf("cursor.move"))
  assert.match(model.focusWithoutWarpExpression("0x55806bf78db0"), /address:0x55806bf78db0/)
  assert.match(model.focusWithoutWarpExpression("  ABC  "), /address:0xabc/)
})

test("focusWithoutWarpExpression rejects values that are not window addresses", () => {
  const bad = ["", "   ", null, undefined, "0x", "0xzzzz", "address:0xabc", "0xabc\") os.execute(\"true\")"]
  for (const value of bad) {
    assert.equal(model.focusWithoutWarpExpression(value), "", String(value))
  }
})

test("workspaceWindows attaches geometry and floating flags by address", () => {
  const windows = model.workspaceWindows([
    { address: "0xABC", wayland: { appId: "a" }, title: "A" },
    { address: "0xdef", wayland: { appId: "b" }, title: "B" },
    { address: "0x999", wayland: { appId: "c" }, title: "C" }
  ], appId => ({ id: appId + ".desktop", name: appId }), {
    "0xabc": { x: 100, y: 40, width: 300, height: 200, floating: true },
    "0xdef": { x: 0, y: 0, width: 640, height: 720, floating: false }
  })
  assert.equal(windows[0].address, "0xabc")
  assert.deepEqual(windows[0].geometry, { x: 100, y: 40 })
  assert.equal(windows[0].floating, true)
  assert.deepEqual(windows[1].geometry, { x: 0, y: 0 })
  assert.equal(windows[1].floating, false)
  assert.equal(windows[2].geometry, null)
  assert.equal(windows[2].floating, false)
})

test("sortWindowsSpatially orders columns left to right and rows top to bottom", () => {
  const windows = [
    { key: "right", geometry: { x: 1280, y: 0 } },
    { key: "left-bottom", geometry: { x: 0, y: 360 } },
    { key: "left-top", geometry: { x: 0, y: 0 } },
    { key: "mid-top", geometry: { x: 640, y: 0 } },
    { key: "mid-bottom", geometry: { x: 640, y: 360 } }
  ]
  assert.deepEqual(
    model.sortWindowsSpatially(windows).map(window => window.key),
    ["left-top", "left-bottom", "mid-top", "mid-bottom", "right"]
  )
})

test("sortWindowsSpatially treats small x differences as the same column", () => {
  const windows = [
    { key: "left-top", geometry: { x: 0, y: 0 } },
    { key: "right", geometry: { x: 640, y: 0 } },
    { key: "left-bottom", geometry: { x: -4, y: 360 } }
  ]
  assert.deepEqual(
    model.sortWindowsSpatially(windows).map(window => window.key),
    ["left-top", "left-bottom", "right"]
  )
})

test("sortWindowsSpatially puts floating windows first and missing geometry last", () => {
  const windows = [
    { key: "tiled-left", geometry: { x: 0, y: 0 }, floating: false },
    { key: "floating-right", geometry: { x: 900, y: 100 }, floating: true },
    { key: "floating-left-bottom", geometry: { x: 100, y: 300 }, floating: true },
    { key: "floating-left-top", geometry: { x: 100, y: 50 }, floating: true },
    { key: "tiled-missing", geometry: null, floating: false },
    { key: "floating-missing", geometry: null, floating: true },
    { key: "tiled-right", geometry: { x: 640, y: 0 }, floating: false }
  ]
  assert.deepEqual(
    model.sortWindowsSpatially(windows).map(window => window.key),
    [
      "floating-left-top", "floating-left-bottom", "floating-right", "floating-missing",
      "tiled-left", "tiled-right", "tiled-missing"
    ]
  )
})

test("spatially sorted windows grouped per app give each app its earliest position", () => {
  const sorted = model.sortWindowsSpatially([
    { key: "b", geometry: { x: 0, y: 0 } },
    { key: "a", geometry: { x: 640, y: 0 } },
    { key: "a", geometry: { x: 100, y: 100 }, floating: true },
    { key: "a", geometry: { x: 100, y: 400 }, floating: true },
    { key: "b", geometry: { x: 0, y: 400 } }
  ])
  const groups = model.groupWindows(sorted)
  assert.deepEqual(groups.map(group => group.key), ["a", "b"])
  assert.deepEqual(groups[0].windows.map(window => window.geometry.y), [100, 400, 0])
  assert.equal(groups[0].floating, true)
  assert.equal(groups[0].windows[2].floating, undefined)
  assert.equal(groups[1].floating, false)
})

test("workspaceWindows falls back to the app id when no entry claims the window", () => {
  const windows = model.workspaceWindows([
    { wayland: { appId: "unknown-app", title: "Unknown" } }
  ], () => null)
  assert.equal(windows.length, 1)
  assert.equal(windows[0].key, "unknown-app")
  assert.equal(windows[0].appName, "")
  assert.equal(windows[0].entry, null)
  assert.equal(windows[0].title, "Unknown")
})

test("groupWindows groups by key, preserves first-seen order and aggregates state", () => {
  const groups = model.groupWindows([
    { key: "firefox", title: "", appName: "Firefox", activated: false, urgent: false },
    { key: "kitty", title: "~/work", appName: "Kitty", activated: false, urgent: false },
    { key: "firefox", title: "GitHub", appName: "Firefox", activated: true, urgent: false }
  ])
  assert.deepEqual(groups.map(group => group.key), ["firefox", "kitty"])
  assert.equal(groups[0].windows.length, 2)
  assert.equal(groups[0].active, true)
  assert.equal(groups[0].title, "GitHub")
  assert.equal(groups[1].active, false)
  assert.equal(groups[1].title, "~/work")
})

test("groupWindows skips windows with no key and keeps the first non-empty title", () => {
  const groups = model.groupWindows([
    null,
    { key: "  ", title: "no key" },
    { key: "kitty", title: "", appName: "Kitty", activated: false },
    { key: "kitty", title: "second title", appName: "", activated: false },
    { key: "kitty", title: "third title", appName: "", activated: false }
  ])
  assert.equal(groups.length, 1)
  assert.equal(groups[0].title, "second title")
  assert.equal(groups[0].appName, "Kitty")
  assert.equal(groups[0].active, false)
})

test("groupWindows keeps markup-shaped titles literal", () => {
  const title = '<img src="https://example.invalid/tracker"> & <b>bold</b>'
  const groups = model.groupWindows([
    { key: "app", title: title, appName: "App", activated: true }
  ])
  assert.equal(groups[0].title, title)
  assert.equal(model.tooltipText(groups[0], "%1 — %2 windows", "1"), title)
})

test("visibleGroups caps the icons and reports hidden apps", () => {
  const groups = [{ key: "a" }, { key: "b" }, { key: "c" }]
  assert.deepEqual(model.visibleGroups(groups, 10), { shown: groups, hidden: 0 })
  assert.deepEqual(model.visibleGroups(groups, 2).shown.map(group => group.key), ["a", "b"])
  assert.equal(model.visibleGroups(groups, 2).hidden, 1)
  assert.deepEqual(model.visibleGroups(groups, 3).shown.map(group => group.key), ["a", "b", "c"])
  assert.equal(model.visibleGroups(groups, 0).hidden, 0)
  assert.equal(model.visibleGroups(groups, -1).hidden, 0)
  assert.equal(model.visibleGroups(groups, NaN).hidden, 0)
})

test("hiddenAppNames lists the apps past the cap and overflowText joins them literally", () => {
  const groups = [
    { key: "a", appName: "Alpha" },
    { key: "b", appName: "" },
    { key: "c", appName: "Gamma <b>" },
    { key: "d", appName: "A$&B" }
  ]
  const names = model.hiddenAppNames(groups, 2)
  assert.deepEqual(names, ["Gamma <b>", "A$&B"])
  assert.deepEqual(model.hiddenAppNames(groups, 10), [])
  assert.deepEqual(model.hiddenAppNames(groups, 0), ["Alpha", "b", "Gamma <b>", "A$&B"])
  assert.equal(model.overflowText(names, "More: %1"), "More: Gamma <b>, A$&B")
  assert.equal(model.overflowText(names, ""), "Gamma <b>, A$&B")
  assert.equal(model.overflowText([], "More: %1"), "")
})

test("pickWindowIndex cycles the app's windows and falls back to the first", () => {
  assert.equal(model.pickWindowIndex([]), -1)
  assert.equal(model.pickWindowIndex([{ activated: false }, { activated: false }]), 0)
  assert.equal(model.pickWindowIndex([{ activated: true }, { activated: false }]), 1)
  assert.equal(model.pickWindowIndex([{ activated: false }, { activated: true }]), 0)
  assert.equal(model.pickWindowIndex([{ activated: true }]), 0)
})

test("pickCloseWindowIndex prefers the focused window", () => {
  assert.equal(model.pickCloseWindowIndex([]), -1)
  assert.equal(model.pickCloseWindowIndex([{ activated: false }, { activated: false }]), 0)
  assert.equal(model.pickCloseWindowIndex([{ activated: false }, { activated: true }]), 1)
})

test("tooltipText shows a single title and a translated count for several windows", () => {
  const single = { key: "kitty", appName: "Kitty", title: "~/work", windows: [{}] }
  assert.equal(model.tooltipText(single, "%1 — %2 windows", "1"), "~/work")
  assert.equal(model.tooltipText({ key: "fallback", appName: "", title: "", windows: [{}] }, "", "1"), "fallback")

  const multi = { key: "firefox", appName: "Firefox", title: "GitHub", windows: [{}, {}] }
  assert.equal(model.tooltipText(multi, "%1 — %2 windows", "2"), "Firefox — 2 windows")
  assert.equal(model.tooltipText(multi, "%1 — %2 windows", "2").includes("GitHub"), false)

  // Replacement text is literal: $& in a name must not expand.
  const dollar = { key: "app", appName: "A$&B", windows: [{}, {}] }
  assert.equal(model.tooltipText(dollar, "%1 — %2 windows", "2"), "A$&B — 2 windows")
  assert.equal(model.tooltipText(null, "%1", "1"), "")
})

test("the English catalog carries the tooltip plural and overflow template", () => {
  const catalog = JSON.parse(fs.readFileSync(path.join(pluginDir, "i18n/en.json"), "utf8"))
  assert.equal(catalog["tooltip.windows"].other, "%1 — %2 windows")
  assert.equal(typeof catalog["tooltip.windows"].one, "string")
  assert.equal(catalog["overflow.more"], "More: %1")
})

test("the widget has no auto-text sink for dynamic window titles", () => {
  const qml = fs.readFileSync(path.join(pluginDir, "BarWidget.qml"), "utf8")
  // Window titles only reach the bar's tooltip (Text.PlainText), and the
  // overflow count is drawn by WidgetButton (Text.PlainText). The widget
  // itself creates no Text element and no rich/auto text format.
  assert.doesNotMatch(qml, /\bText\s*\{/)
  assert.doesNotMatch(qml, /Text\.(AutoText|RichText|StyledText|MarkdownText)/)
  assert.match(qml, /tooltipText:\s*root\.tooltipFor\(slot\.group\)/)
})

test("the widget reads live geometry and marks floating apps apart from the active one", () => {
  const qml = fs.readFileSync(path.join(pluginDir, "BarWidget.qml"), "utf8")
  assert.match(qml, /command:\s*\["hyprctl", "-j", "clients"\]/)
  assert.match(qml, /function onRawEvent\(event\)/)
  assert.match(qml, /slot\.group\.active === true/)
  assert.match(qml, /slot\.group\.floating === true/)
  assert.doesNotMatch(qml, /orderGroups/)
})

test("the widget focuses through the no-warp expression with an activate fallback", () => {
  const qml = fs.readFileSync(path.join(pluginDir, "BarWidget.qml"), "utf8")
  assert.match(qml, /WorkspaceApps\.focusWithoutWarpExpression\(/)
  assert.match(qml, /focusProcess\.exec\(\["hyprctl", "eval", expression\]\)/)
  assert.match(qml, /onExited:\s*function\(exitCode\)[\s\S]{0,260}toplevel\.activate\(\)/)
})

test("Omarchy's shared tooltip and button labels render dynamic text as plain text", () => {
  const bar = "/usr/share/omarchy/shell/plugins/bar/Bar.qml"
  if (fs.existsSync(bar)) {
    const text = fs.readFileSync(bar, "utf8")
    assert.match(text, /textFormat:\s*Text\.PlainText[\s\S]{0,80}text:\s*root\.tooltipText/)
  }
  const button = "/usr/share/omarchy/shell/Ui/WidgetButton.qml"
  if (fs.existsSync(button)) {
    const text = fs.readFileSync(button, "utf8")
    assert.match(text, /id:\s*label[\s\S]{0,40}textFormat:\s*Text\.PlainText/)
  }
})
