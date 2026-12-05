import { contextBridge, ipcRenderer } from 'electron'

/**
 * Preload des KI-Bildhelfers (unsichtbares Fenster). Gibt der Seite nur das Nötigste:
 * Modelldateien lesen, Hintergrundbilder lesen, Nutzerzahl melden.
 * Neue Verbindungen (MessagePorts) von Webseiten werden per window.postMessage weitergereicht,
 * weil Ports nicht über die contextBridge passen.
 */
contextBridge.exposeInMainWorld('visionHost', {
  asset: (name: string): Promise<Uint8Array> => ipcRenderer.invoke('vision:asset', name),
  background: (id: string): Promise<Uint8Array | null> => ipcRenderer.invoke('vision:background', id),
  clients: (n: number): void => ipcRenderer.send('vision:clients', n)
})

ipcRenderer.on('vision:client', (e) => {
  const port = e.ports[0]
  if (port) window.postMessage({ visionClient: true }, '*', [port])
})
