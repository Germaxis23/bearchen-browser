/// <reference types="vite/client" />

/** noVNC liefert keine Typen mit – nur das, was VncTab braucht. */
declare module '@novnc/novnc' {
  export default class RFB extends EventTarget {
    constructor(target: HTMLElement, url: string, options?: { credentials?: { password?: string }; wsProtocols?: string[] })
    scaleViewport: boolean
    resizeSession: boolean
    background: string
    disconnect(): void
    focus(): void
    sendCredentials(credentials: { username?: string; password?: string }): void
    sendCtrlAltDel(): void
    addEventListener(type: string, listener: (e: CustomEvent) => void): void
  }
}
