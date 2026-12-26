// Pure helpers for the Workspace Apps bar widget. Nothing here touches QML, so
// the module can be loaded by Node in the tests.

// Windows in the same column can differ by a border or a rounding pixel; this
// much x difference still counts as the same column.
var COLUMN_TOLERANCE = 8

function plain(value) {
  return String(value === undefined || value === null ? "" : value).trim()
}

// Hyprland addresses are hex strings; Quickshell and hyprctl can differ in case
// or the 0x prefix, so both sides go through this before being joined.
function addressKey(value) {
  var address = plain(value).toLowerCase()
  if (!address) return ""
  if (address.indexOf("0x") !== 0) address = "0x" + address
  return address
}

// A terminal app's window carries the app id its launcher gave the terminal,
// which no desktop entry names as its class. The entry that passes that app id
// claims it, and so does a terminal entry for the command Omarchy's TUI
// launcher named it after (org.omarchy.nvim for nvim). Entries are
// { id, execString, command, runInTerminal }.
function claimingEntryId(appId, entries) {
  var id = plain(appId)
  if (!id) return ""
  var list = entries || []
  var flag = "--app-id=" + id
  for (var i = 0; i < list.length; i++) {
    var words = String(list[i].execString || "").split(/\s+/)
    if (words.indexOf(flag) >= 0) return list[i].id
  }
  if (id.indexOf("org.omarchy.") !== 0) return ""
  var command = id.slice("org.omarchy.".length)
  for (var j = 0; j < list.length; j++) {
    var program = String((list[j].command || [])[0] || "")
    if (list[j].runInTerminal && program.slice(program.lastIndexOf("/") + 1) === command) return list[j].id
  }
  return ""
}

// A web app's window is named after the address it opened at, and its launcher
// names only the window the app starts at. One opened further into the app is
// no entry's class, so the entry whose own window is on the same host claims
// it. Entries are { id, startupClass }.
function webAppEntryId(appId, entries) {
  var id = plain(appId)
  var end = id.indexOf("__")
  if (end <= 0) return ""
  var host = id.slice(0, end + 2)
  var list = entries || []
  var i
  for (i = 0; i < list.length; i++) {
    if (String(list[i].startupClass || "").indexOf(host) === 0) return list[i].id
  }
  // A web app's desktop entry keeps the browser its launcher used in the
  // StartupWMClass prefix (chrome-youtube.com__-Default) even when another
  // browser of the same family opens the window (brave-youtube.com__-Default).
  // Match on the host after the browser prefix in that case.
  var dash = host.indexOf("-")
  if (dash <= 0) return ""
  var hostPart = host.slice(dash + 1)
  if (hostPart.length <= 2) return ""
  for (i = 0; i < list.length; i++) {
    var startup = String(list[i].startupClass || "")
    var startDash = startup.indexOf("-")
    if (startDash > 0 && startup.slice(startDash + 1).indexOf(hostPart) === 0) return list[i].id
  }
  return ""
}

// Icon names to try for an app in order, matching the dock: the entry's icon if
// it has one, else the window's app id, and for unclaimed Omarchy windows
// (org.omarchy.<name> or Omarchy) the suffix and then Omarchy's own icon.
function iconCandidates(entryIcon, key) {
  var icon = plain(entryIcon)
  if (icon) return [icon]
  var id = plain(key)
  if (!id) return []
  var names = [id]
  if (id.indexOf("org.omarchy.") === 0) {
    var suffix = id.slice("org.omarchy.".length)
    if (suffix && suffix !== "omarchy") names.push(suffix)
    names.push("omarchy")
  } else if (id.toLowerCase() === "omarchy" && id !== "omarchy") {
    names.push("omarchy")
  }
  return names
}

// Geometry and floating flags from `hyprctl -j clients`, keyed by window
// address so workspaceWindows can attach them to Hyprland toplevels. A
// malformed or empty answer gives an empty map; ordering then keeps the
// toplevel order until a later refresh.
function parseClientGeometry(raw) {
  var list
  try {
    list = JSON.parse(String(raw || ""))
  } catch (error) {
    return {}
  }
  var out = {}
  if (!Array.isArray(list)) return out
  for (var i = 0; i < list.length; i++) {
    var client = list[i]
    if (!client) continue
    var address = addressKey(client.address)
    if (!address) continue
    var at = client.at || []
    var size = client.size || []
    var x = Number(at[0])
    var y = Number(at[1])
    if (!isFinite(x) || !isFinite(y)) continue
    out[address] = {
      x: x,
      y: y,
      width: isFinite(Number(size[0])) ? Number(size[0]) : 0,
      height: isFinite(Number(size[1])) ? Number(size[1]) : 0,
      floating: client.floating === true
    }
  }
  return out
}

// The windows on a workspace, in the shape groupWindows expects, leaving out
// windows with no app id and transient dialogs (which belong to their parent's
// window and have no icon of their own). toplevels is a workspace's toplevel
// list; entryForAppId returns the desktop entry claiming an app id, or null;
// geometryByAddress is parseClientGeometry's map.
function workspaceWindows(toplevels, entryForAppId, geometryByAddress) {
  var out = []
  var list = toplevels || []
  var geometryMap = geometryByAddress || {}
  for (var i = 0; i < list.length; i++) {
    var toplevel = list[i]
    var wayland = toplevel ? toplevel.wayland : null
    if (!wayland) continue
    var appId = plain(wayland.appId)
    if (!appId) continue
    if (wayland.parent) continue
    var entry = typeof entryForAppId === "function" ? entryForAppId(appId) : null
    var address = addressKey(toplevel.address || wayland.address)
    var geometry = address && geometryMap[address] ? geometryMap[address] : null
    var x = geometry ? Number(geometry.x) : NaN
    var y = geometry ? Number(geometry.y) : NaN
    var hasGeometry = isFinite(x) && isFinite(y)
    out.push({
      key: entry && entry.id ? String(entry.id) : appId,
      appId: appId,
      address: address,
      title: plain(toplevel.title) || plain(wayland.title),
      activated: toplevel.activated === true,
      urgent: toplevel.urgent === true,
      floating: !!(geometry && geometry.floating === true),
      geometry: hasGeometry ? { x: x, y: y } : null,
      toplevel: wayland,
      entry: entry || null,
      appName: entry && entry.name ? String(entry.name) : ""
    })
  }
  return out
}

// Sorts one section (floating or tiled) spatially: columns from left to right,
// and within a column from top to bottom. Windows with no geometry yet keep
// their order at the end of the section.
function spatialOrder(windows) {
  var known = []
  var missing = []
  var list = windows || []
  for (var i = 0; i < list.length; i++) {
    var window = list[i]
    if (!window) continue
    var geometry = window.geometry
    var x = geometry ? Number(geometry.x) : NaN
    var y = geometry ? Number(geometry.y) : NaN
    if (isFinite(x) && isFinite(y)) {
      known.push({ window: window, x: x, y: y, index: i })
    } else {
      missing.push(window)
    }
  }
  known.sort(function(a, b) {
    return a.x - b.x || a.y - b.y || a.index - b.index
  })
  var result = []
  var start = 0
  while (start < known.length) {
    var columnX = known[start].x
    var end = start + 1
    while (end < known.length && known[end].x - columnX <= COLUMN_TOLERANCE) end++
    var column = known.slice(start, end)
    column.sort(function(a, b) {
      return a.y - b.y || a.x - b.x || a.index - b.index
    })
    for (var j = 0; j < column.length; j++) result.push(column[j].window)
    start = end
  }
  for (var k = 0; k < missing.length; k++) result.push(missing[k])
  return result
}

// Floating windows always come first, ordered spatially among themselves;
// tiled windows follow in the same spatial order. Works the same for
// scrolling, dwindle, master and floating layouts because it only reads
// window positions.
function sortWindowsSpatially(windows) {
  var floating = []
  var tiled = []
  var list = windows || []
  for (var i = 0; i < list.length; i++) {
    var window = list[i]
    if (!window) continue
    if (window.floating === true) floating.push(window)
    else tiled.push(window)
  }
  return spatialOrder(floating).concat(spatialOrder(tiled))
}

// One group per app, in the order the apps first appear. A group's title is
// its focused window's title when it has one, else the first non-empty title.
// Windows are { key, title, activated, urgent, appName, floating, ... }.
function groupWindows(windows) {
  var groups = []
  var byKey = {}
  var list = windows || []
  for (var i = 0; i < list.length; i++) {
    var window = list[i]
    if (!window) continue
    var key = plain(window.key)
    if (!key) continue
    var group = byKey[key]
    if (!group) {
      group = { key: key, appName: "", title: "", active: false, urgent: false, floating: false, windows: [] }
      byKey[key] = group
      groups.push(group)
    }
    if (!group.appName) group.appName = plain(window.appName)
    group.windows.push(window)
    if (window.activated === true) group.active = true
    if (window.urgent === true) group.urgent = true
    if (window.floating === true) group.floating = true
  }
  for (var j = 0; j < groups.length; j++) {
    var g = groups[j]
    var activeTitle = ""
    var firstTitle = ""
    for (var k = 0; k < g.windows.length; k++) {
      var title = plain(g.windows[k].title)
      if (!title) continue
      if (!firstTitle) firstTitle = title
      if (!activeTitle && g.windows[k].activated === true) activeTitle = title
    }
    g.title = activeTitle || firstTitle
  }
  return groups
}

// Lua passed to `hyprctl eval` to focus a Hyprland window at `address` without
// leaving the pointer centered in it: Hyprland's focus dispatcher warps the
// cursor to the window, so the cursor position is read first and restored in
// the same Lua call, before a frame is rendered. Returns "" for anything that
// is not a Hyprland hex window address.
function focusWithoutWarpExpression(address) {
  var key = addressKey(address)
  if (!/^0x[0-9a-f]+$/.test(key)) return ""
  return [
    "local p = hl.get_cursor_pos()",
    "local ok = pcall(function()",
    '  hl.dispatch(hl.dsp.focus({ window = "address:' + key + '" }))',
    "end)",
    "if ok and p and p.x and p.y then",
    "  hl.dispatch(hl.dsp.cursor.move({ x = p.x, y = p.y }))",
    "end"
  ].join("\n")
}

// The groups that fit, and how many were left out. A max of 0 or less is
// unlimited.
function visibleGroups(groups, max) {
  var list = groups || []
  var limit = Math.floor(Number(max))
  if (!isFinite(limit) || limit <= 0 || list.length <= limit) {
    return { shown: list.slice(), hidden: 0 }
  }
  return { shown: list.slice(0, limit), hidden: list.length - limit }
}

// Names of the apps left out by maxIcons, for the overflow chip's tooltip.
function hiddenAppNames(groups, shownCount) {
  var list = groups || []
  var start = Math.max(0, Math.floor(Number(shownCount)) || 0)
  var names = []
  for (var i = start; i < list.length; i++) {
    var group = list[i]
    if (!group) continue
    var name = plain(group.appName) || plain(group.key)
    if (name) names.push(name)
  }
  return names
}

// The overflow chip's tooltip: the hidden app names joined under the
// translated template. Names are inserted literally so markup or a $& in an
// app name stays as typed.
function overflowText(names, template) {
  var list = names || []
  if (list.length === 0) return ""
  var joined = list.join(", ")
  var format = String(template === undefined || template === null ? "" : template)
  if (!format) return joined
  return format.replace("%1", function() { return joined })
}

// The window a left click on an app brings forward: the next one after the
// app's focused window, or its first window when none of its windows is
// focused. The index is -1 when there is nothing to focus.
function pickWindowIndex(windows) {
  var list = windows || []
  if (list.length === 0) return -1
  for (var i = 0; i < list.length; i++) {
    if (list[i] && list[i].activated === true) return (i + 1) % list.length
  }
  return 0
}

// The window a middle click closes: the app's focused window if it has one,
// else its first window.
function pickCloseWindowIndex(windows) {
  var list = windows || []
  for (var i = 0; i < list.length; i++) {
    if (list[i] && list[i].activated === true) return i
  }
  return list.length > 0 ? 0 : -1
}

// The title shown in the bar's tooltip. A single window shows its title; an
// app with several windows shows its name and how many windows it has, using
// the translated plural template. The text is returned as-is: the bar tooltip
// renders it with Text.PlainText, so markup-shaped titles stay literal.
function tooltipText(group, windowsTemplate, formattedCount) {
  if (!group) return ""
  var name = plain(group.appName) || plain(group.key)
  var windows = group.windows || []
  if (windows.length <= 1) return plain(group.title) || name
  var template = String(windowsTemplate === undefined || windowsTemplate === null ? "" : windowsTemplate)
  if (!template) return name
  var count = formattedCount === undefined || formattedCount === null
    ? String(windows.length) : String(formattedCount)
  return template
    .replace("%1", function() { return name })
    .replace("%2", function() { return count })
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    plain: plain,
    addressKey: addressKey,
    claimingEntryId: claimingEntryId,
    webAppEntryId: webAppEntryId,
    iconCandidates: iconCandidates,
    parseClientGeometry: parseClientGeometry,
    workspaceWindows: workspaceWindows,
    sortWindowsSpatially: sortWindowsSpatially,
    focusWithoutWarpExpression: focusWithoutWarpExpression,
    groupWindows: groupWindows,
    visibleGroups: visibleGroups,
    hiddenAppNames: hiddenAppNames,
    overflowText: overflowText,
    pickWindowIndex: pickWindowIndex,
    pickCloseWindowIndex: pickCloseWindowIndex,
    tooltipText: tooltipText
  }
}
