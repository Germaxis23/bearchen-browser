import type { BrowserAPI } from '@shared/types'

declare global {
  interface Window {
    browser: BrowserAPI
  }
}

export {}
