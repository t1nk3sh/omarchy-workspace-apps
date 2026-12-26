import QtQuick
import QtQuick.Layouts
import Quickshell
import Quickshell.Hyprland
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "WorkspaceApps.js" as WorkspaceApps

// An icon per app with a window on this bar's active workspace. Icons follow
// where the windows sit on screen: floating apps first, then tiled apps,
// ordered in columns left to right and top to bottom within a column. Left
// click focuses the app (cycling its windows when it has several); middle
// click closes its focused window (or its first). Hover shows the window title.
// An underline marks the active app and an accent dot marks a floating app.
BarWidget {
  id: root
  moduleName: "t1nk3sh.workspace-apps"

  readonly property var monitor: {
    var window = root.QsWindow.window
    var screen = window ? window.screen : null
    return screen ? Hyprland.monitorFor(screen) : Hyprland.focusedMonitor
  }
  readonly property var activeWorkspace: root.monitor ? root.monitor.activeWorkspace : null

  // Per-widget settings, e.g.:
  //   omarchy bar set t1nk3sh.workspace-apps maxIcons 8
  //   omarchy bar set t1nk3sh.workspace-apps slotSize 22
  property int maxIcons: {
    var value = Number(root.setting("maxIcons", 10))
    return isFinite(value) ? Math.max(0, Math.floor(value)) : 10
  }
  property real slotSize: {
    var value = Number(root.setting("slotSize", Style.space(20)))
    return isFinite(value) && value > 0 ? value : Style.space(20)
  }

  // The groups that fit under maxIcons, and how many apps and which ones were
  // left out.
  property var shownGroups: []
  property int hiddenCount: 0
  property var hiddenNames: []

  readonly property bool hasApps: root.shownGroups.length > 0

  visible: root.hasApps
  implicitWidth: root.hasApps ? (root.vertical ? root.barSize : grid.implicitWidth) : 0
  implicitHeight: root.hasApps ? (root.vertical ? grid.implicitHeight : root.barSize) : 0

  Commons.Translations { id: strings; directory: Qt.resolvedUrl("i18n") }

  ListModel { id: appModel }

  // Entries that can claim a terminal app's window: those run in a terminal,
  // and those that hand the terminal an app id of their own.
  readonly property var terminalEntries: {
    var values = DesktopEntries.applications.values
    var out = []
    for (var i = 0; i < values.length; i++) {
      var entry = values[i]
      if (entry.runInTerminal || String(entry.execString || "").indexOf("--app-id=") >= 0)
        out.push({ id: entry.id, execString: entry.execString, command: entry.command, runInTerminal: entry.runInTerminal })
    }
    return out
  }

  // Entries that name a web app's window, which can claim that app's other
  // windows.
  readonly property var webAppEntries: {
    var values = DesktopEntries.applications.values
    var out = []
    for (var i = 0; i < values.length; i++) {
      var entry = values[i]
      if (String(entry.startupClass || "").indexOf("__") >= 0)
        out.push({ id: entry.id, startupClass: entry.startupClass })
    }
    return out
  }

  function entryForAppId(appId) {
    var entry = DesktopEntries.heuristicLookup(appId)
    if (entry) return entry
    var id = WorkspaceApps.claimingEntryId(appId, root.terminalEntries)
      || WorkspaceApps.webAppEntryId(appId, root.webAppEntries)
    return id ? DesktopEntries.byId(id) : null
  }

  // HyprlandToplevel has no geometry, so positions and floating flags come
  // from Hyprland's client list, keyed by window address.
  property var windowGeometry: ({})
  property bool geometryPending: false

  function refreshGeometry() {
    if (geometryProcess.running) {
      root.geometryPending = true
      return
    }
    geometryProcess.running = true
  }

  Timer {
    id: geometryDebounce
    interval: 60
    repeat: false
    onTriggered: root.refreshGeometry()
  }

  // Animations move windows after the layout event fires; one more read well
  // after the last event catches their final positions.
  Timer {
    id: geometrySettle
    interval: 350
    repeat: false
    onTriggered: root.refreshGeometry()
  }

  Connections {
    target: Hyprland
    function onRawEvent(event) {
      geometryDebounce.restart()
      geometrySettle.restart()
    }
  }

  Process {
    id: geometryProcess
    command: ["hyprctl", "-j", "clients"]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: root.windowGeometry = WorkspaceApps.parseClientGeometry(text)
    }
    onExited: {
      if (root.geometryPending) {
        root.geometryPending = false
        root.refreshGeometry()
      }
    }
  }

  // Focusing through Hyprland's Lua dispatch restores the cursor position on
  // the bar in the same call, so clicking an app icon does not warp the
  // pointer to the middle of the focused window. The toplevel is kept only
  // for the fallback when `hyprctl eval` is unavailable.
  property var focusFallback: null

  Process {
    id: focusProcess
    onExited: function(exitCode) {
      var toplevel = root.focusFallback
      root.focusFallback = null
      if (exitCode !== 0 && toplevel && typeof toplevel.activate === "function")
        toplevel.activate()
    }
  }

  // The apps with a window on the active workspace of this bar's monitor,
  // already in spatial order.
  readonly property var rawGroups: {
    var workspace = root.activeWorkspace
    var toplevels = workspace && workspace.toplevels ? workspace.toplevels.values : []
    var windows = WorkspaceApps.workspaceWindows(toplevels, function(appId) {
      return root.entryForAppId(appId)
    }, root.windowGeometry)
    return WorkspaceApps.groupWindows(WorkspaceApps.sortWindowsSpatially(windows))
  }

  onRawGroupsChanged: root.updateGroups()
  onMaxIconsChanged: root.updateGroups()
  Component.onCompleted: {
    root.refreshGeometry()
    root.updateGroups()
  }

  function updateGroups() {
    var groups = root.rawGroups || []
    var visible = WorkspaceApps.visibleGroups(groups, root.maxIcons)
    root.shownGroups = visible.shown
    root.hiddenCount = visible.hidden
    root.hiddenNames = WorkspaceApps.hiddenAppNames(groups, visible.shown.length)
    root.syncModel()
  }

  // The slots follow this model rather than the groups array, so an icon keeps
  // its slot while focus or a window title changes instead of being rebuilt.
  function syncModel() {
    var keys = root.shownGroups.map(function(group) { return group.key })
    for (var i = 0; i < keys.length; i++) {
      if (i < appModel.count && appModel.get(i).key === keys[i]) continue
      var found = -1
      for (var j = i + 1; j < appModel.count; j++) {
        if (appModel.get(j).key === keys[i]) { found = j; break }
      }
      if (found >= 0) appModel.move(found, i, 1)
      else appModel.insert(i, { key: keys[i] })
    }
    if (appModel.count > keys.length) appModel.remove(keys.length, appModel.count - keys.length)
  }

  function groupFor(key) {
    var list = root.shownGroups
    for (var i = 0; i < list.length; i++) {
      if (list[i].key === key) return list[i]
    }
    return null
  }

  function resolveIcon(name) {
    var value = String(name || "").trim()
    if (!value) return ""
    if (value.indexOf("file://") === 0 || value.indexOf("image://") === 0) return value
    if (value.charAt(0) === "/") return Util.fileUrl(value)
    return Quickshell.iconPath(value, true)
  }

  function iconFor(group) {
    if (!group) return ""
    var first = group.windows && group.windows.length > 0 ? group.windows[0] : null
    var entry = first ? first.entry : null
    var candidates = WorkspaceApps.iconCandidates(entry ? entry.icon : "", group.key)
    for (var i = 0; i < candidates.length; i++) {
      var resolved = root.resolveIcon(candidates[i])
      if (resolved && String(resolved).length > 0) return resolved
    }
    return root.resolveIcon("application-x-executable")
  }

  function tooltipFor(group) {
    if (!group) return ""
    var count = group.windows ? group.windows.length : 0
    return WorkspaceApps.tooltipText(
      group,
      strings.tn("tooltip.windows", count),
      Commons.I18n.formatNumber(count)
    )
  }

  function activateGroup(group) {
    if (!group) return
    var index = WorkspaceApps.pickWindowIndex(group.windows)
    if (index < 0) return
    var window = group.windows[index]
    var toplevel = window ? window.toplevel : null
    var expression = WorkspaceApps.focusWithoutWarpExpression(window ? window.address : "")
    if (expression && !focusProcess.running) {
      root.focusFallback = toplevel
      focusProcess.exec(["hyprctl", "eval", expression])
      return
    }
    if (toplevel && typeof toplevel.activate === "function") toplevel.activate()
  }

  function closeGroup(group) {
    if (!group) return
    var index = WorkspaceApps.pickCloseWindowIndex(group.windows)
    if (index < 0) return
    var toplevel = group.windows[index] ? group.windows[index].toplevel : null
    if (toplevel && typeof toplevel.close === "function") toplevel.close()
  }

  GridLayout {
    id: grid
    anchors.centerIn: parent
    columns: root.vertical ? 1 : Math.max(1, appModel.count + (root.hiddenCount > 0 ? 1 : 0))
    columnSpacing: 0
    rowSpacing: 0

    Repeater {
      model: appModel
      delegate: AppSlot {}
    }

    WidgetButton {
      visible: root.hiddenCount > 0
      Layout.alignment: Qt.AlignHCenter | Qt.AlignVCenter
      bar: root.bar
      text: "+" + Commons.I18n.formatNumber(root.hiddenCount)
      tooltipText: WorkspaceApps.overflowText(
        root.hiddenNames,
        strings.t("overflow.more", "More: %1")
      )
      fontSize: Style.font.bodySmall
      horizontalMargin: 5
      pressable: false
    }
  }

  component AppSlot: Item {
    id: slot
    required property string key
    readonly property var group: root.groupFor(slot.key)

    implicitWidth: button.implicitWidth
    implicitHeight: button.implicitHeight

    BarIconButton {
      id: button
      anchors.fill: parent
      bar: root.bar
      slotSize: root.slotSize
      tooltipText: root.tooltipFor(slot.group)
      iconComponent: Component {
        Image {
          width: Style.bar.iconCanvas
          height: Style.bar.iconCanvas
          source: slot.group ? root.iconFor(slot.group) : ""
          sourceSize: Qt.size(Style.bar.iconCanvas * 3, Style.bar.iconCanvas * 3)
          fillMode: Image.PreserveAspectFit
          asynchronous: true
          smooth: true
          mipmap: true
        }
      }
      onPressed: function(mouseButton) {
        if (!slot.group) return
        if (mouseButton === Qt.MiddleButton) root.closeGroup(slot.group)
        else if (mouseButton === Qt.LeftButton) root.activateGroup(slot.group)
      }
    }

    // A short underline under the icon marks the app that has the focused
    // window; a dot at the icon's top-right marks an app with a floating
    // window. Both can show on the same slot.
    Rectangle {
      visible: slot.group !== null && slot.group.active === true
      anchors.horizontalCenter: parent.horizontalCenter
      anchors.bottom: parent.bottom
      anchors.bottomMargin: root.vertical ? 0 : Style.space(2)
      width: Math.max(8, Math.round(Style.space(10)))
      height: Math.max(2, Math.round(Style.space(2)))
      radius: height / 2
      color: root.bar ? root.bar.barForeground : Commons.Color.foreground
    }

    Rectangle {
      visible: slot.group !== null && slot.group.floating === true
      anchors.right: parent.right
      anchors.top: parent.top
      anchors.rightMargin: Style.space(2)
      anchors.topMargin: Style.space(2)
      width: Math.max(3, Math.round(Style.space(3)))
      height: width
      radius: width / 2
      color: Commons.Color.accent
    }
  }
}
