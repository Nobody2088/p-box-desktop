'use strict'

// macOS sends Dock Quit and the standard quit AppleEvent through before-quit.
// Neither is an instruction to tear down a running proxy. Explicit exits are
// requested only by trusted main-process code, never by a renderer argument.
function createLifecycle({ app, state, platform, shutdown, onError }) {
  let exitRequested = false
  let stopping = false
  let stopped = false
  let showingDock = null

  function canBackground() {
    return platform === 'darwin' && (state.trayPending || !!state.trayHandle?.canQuit())
  }

  // Keep the pinned launcher usable until the menu has actually been built.
  // Hiding an app's windows alone leaves its Dock running indicator behind.
  function hideDock() {
    if (platform !== 'darwin' || !app.isReady() || !state.trayHandle?.canQuit()) return
    try {
      app.dock.hide()
      // On macOS a second hide after dock.show() can leave the app regular.
      // Accessory mode keeps the status item and its quick panel interactive.
      if (app.dock.isVisible()) app.setActivationPolicy('accessory')
    } catch (error) { onError(error) }
  }

  function background() {
    if (!canBackground() || state.isQuitting) return false
    state.backgrounded = true
    state.quickPanel?.hide()
    if (state.mainWindow && !state.mainWindow.isDestroyed()) state.mainWindow.hide()
    hideDock()
    return true
  }

  function foreground() {
    state.backgrounded = false
    if (platform !== 'darwin' || !app.isReady() || state.isQuitting) return
    try {
      if (!showingDock && !app.dock.isVisible()) {
        // Native show is asynchronous. A close while it resolves must win;
        // a second open reuses the same request and keeps the icon visible.
        showingDock = app.dock.show().catch(onError).finally(() => {
          showingDock = null
          if (state.backgrounded && !state.isQuitting) hideDock()
        })
      }
    } catch (error) { onError(error) }
  }

  function trayReady() {
    state.trayPending = false
    if (!state.backgrounded || state.isQuitting) return
    if (canBackground()) hideDock()
    else foreground()
  }

  function requestExit() {
    if (exitRequested || stopping) return
    exitRequested = true
    app.quit()
  }

  function beforeQuit(event) {
    if (stopped) return
    // A second Quit during asynchronous cleanup must not skip restoration.
    event.preventDefault()
    if (stopping) return
    if (!exitRequested && background()) return
    stopping = true
    state.isQuitting = true
    void (async () => {
      try {
        await shutdown()
      } catch (error) {
        onError(error)
      } finally {
        stopped = true
        app.quit()
      }
    })()
  }

  return { canBackground, background, foreground, trayReady, requestExit, beforeQuit }
}
module.exports = { createLifecycle }
