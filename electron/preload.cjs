/**
 * Preload bridge: the only surface the UI sees (`window.shellApi`).
 * CommonJS + contextBridge so it works with the sandbox enabled.
 */

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("shellApi", {
  getState: () => ipcRenderer.invoke("swc:getState"),
  addChannel: (slug) => ipcRenderer.invoke("swc:addChannel", slug),
  beginConnect: () => ipcRenderer.invoke("swc:beginConnect"),
  refreshAccount: () => ipcRenderer.invoke("swc:refreshAccount"),
  disconnectAccount: () => ipcRenderer.invoke("swc:disconnectAccount"),
  capture: () => ipcRenderer.invoke("swc:capture"),
  setOnboarding: (patch) => ipcRenderer.invoke("swc:onboarding", patch),
  widgetTypes: () => ipcRenderer.invoke("swc:widgetTypes"),
  guide: (typeId) => ipcRenderer.invoke("swc:guide", typeId),
  pickDesignFolder: () => ipcRenderer.invoke("swc:pickDesignFolder"),
  listBuiltIns: () => ipcRenderer.invoke("swc:listBuiltIns"),
  importBuiltIn: (name) => ipcRenderer.invoke("swc:importBuiltIn", name),
  compileDesign: (payload) => ipcRenderer.invoke("swc:compileDesign", payload),
  listWidgets: () => ipcRenderer.invoke("swc:listWidgets"),
  widgetList: () => ipcRenderer.invoke("swc:widgetList"),
  widgetDetail: (id) => ipcRenderer.invoke("swc:widgetDetail", id),
  simulateWidget: (id, options) => ipcRenderer.invoke("swc:simulateWidget", id, options),
  widgetSaveConfig: (payload) => ipcRenderer.invoke("swc:widgetSaveConfig", payload),
  replaceWidgetDesign: (payload) => ipcRenderer.invoke("swc:replaceWidgetDesign", payload),
  resetWidgetDesign: (id) => ipcRenderer.invoke("swc:resetWidgetDesign", id),
  widgetConfig: (widgetId, goalTarget) => ipcRenderer.invoke("swc:widgetConfig", widgetId, goalTarget),
  saveWidgetConfig: (payload) => ipcRenderer.invoke("swc:saveWidgetConfig", payload),
  openUrl: (url) => ipcRenderer.invoke("swc:openUrl", url),
  windowMinimize: () => ipcRenderer.invoke("swc:windowMinimize"),
  windowToggleMaximize: () => ipcRenderer.invoke("swc:windowToggleMaximize"),
  windowClose: () => ipcRenderer.invoke("swc:windowClose"),
  windowState: () => ipcRenderer.invoke("swc:windowState"),
  onWindowState: (callback) => {
    const listener = (_event, maximized) => callback(Boolean(maximized));
    ipcRenderer.on("swc:window-state", listener);
    return () => ipcRenderer.removeListener("swc:window-state", listener);
  },
  onStateChanged: (callback) => {
    const listener = () => callback();
    ipcRenderer.on("swc:state-changed", listener);
    return () => ipcRenderer.removeListener("swc:state-changed", listener);
  },
  saveSettings: (payload) => ipcRenderer.invoke("swc:saveSettings", payload),
});
