# Workspace Apps

A bar widget showing one icon per app with a window on the current workspace.

## Install

```bash
omarchy plugin add https://github.com/t1nk3sh/omarchy-workspace-apps --enable
```

Then place it on the bar if needed, for example before the tray:

```bash
omarchy plugin enable t1nk3sh.workspace-apps --section right --before omarchy.tray
```

## Behavior

- Icon order follows where the windows sit on the workspace, for any layout
  (scrolling, dwindle, master, floating): floating apps first, then tiled apps;
  within each section, columns run left to right and each column runs top to
  bottom. Order updates when windows move, swap or change layout.
- Left click focuses the app; if it has several windows, repeated clicks cycle
  through them in that same spatial order. The pointer stays on the bar icon
  instead of jumping to the middle of the focused window.
- Middle click closes the app's focused window (or its first window).
- An underline under an icon marks the app that has the focused window.
- An accent-colored dot at the top-right of an icon marks an app with a floating
  window; an app can show both markers.
- Hover shows the window title, or the app name and window count for several
  windows.
- Apps past `maxIcons` collapse into a non-clickable `+N` chip whose tooltip
  lists the hidden apps.
- Nothing is drawn while the workspace has no windows.

## Settings

Set per-widget values with `omarchy bar set`:

| Setting     | Default | Meaning                                              |
|-------------|---------|------------------------------------------------------|
| `maxIcons`  | `10`    | Most icons shown before a `+N` chip (`0` = unlimited) |
| `slotSize`  | `20`    | Width (height on a vertical bar) of each icon slot    |

```bash
omarchy bar set t1nk3sh.workspace-apps maxIcons 8
omarchy bar set t1nk3sh.workspace-apps slotSize 22
```

## Tests

```bash
node --test ~/.config/omarchy/plugins/t1nk3sh.workspace-apps/tests
```
