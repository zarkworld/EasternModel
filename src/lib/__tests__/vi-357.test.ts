/**
 * 3.5.7 VI integration: pure star on matte premium black, no seal, no text.
 * Brand red #BE3B47 / warm white #F5EFE6 / black #1B1B1F→#111113→#0A0A0C.
 * Core UI accent moved from violet to the vermilion family.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'

const ROOT = resolve(__dirname, '..', '..', '..')
const read = (...p: string[]) => readFileSync(resolve(ROOT, ...p), 'utf8')

describe('3.5.7 pure-star VI', () => {
  it('brand mark is the star tile, no invert (red must stay red)', () => {
    const brand = read('src/components/layout/brand.ts')
    expect(brand).toContain("export const MONOGRAM = '/eastern-star.svg'")
    expect(brand).toContain("export const MONOGRAM_INVERT = ''")
    const svg = read('public/eastern-star.svg')
    expect(svg).toContain('#BE3B47')
    expect(svg).toContain('#F5EFE6')
    expect(svg).toContain('#1B1B1F')
    expect(svg).toContain('#0A0A0C')
    expect(existsSync(resolve(ROOT, 'public/LU-monogram.svg'))).toBe(false)
  })

  it('favicon + Tauri icon set + NSIS images exist', () => {
    for (const f of [
      'public/favicon.svg', 'public/favicon.png', 'public/favicon-32x32.png',
      'public/favicon-16x16.png', 'public/apple-touch-icon.png',
      'src-tauri/icons/32x32.png', 'src-tauri/icons/128x128.png',
      'src-tauri/icons/128x128@2x.png', 'src-tauri/icons/icon.png',
      'src-tauri/icons/icon.ico', 'src-tauri/icons/icon.icns',
      'src-tauri/icons/nsis-header.bmp', 'src-tauri/icons/nsis-sidebar.bmp',
    ]) expect(existsSync(resolve(ROOT, f)), f).toBe(true)
    expect(read('public/favicon.svg')).toContain('#BE3B47')
    expect(read('index.html')).toContain('/eastern-star.svg')
  })

  it('core accent tokens are vermilion family, violet core gone', () => {
    const css = read('src/index.css')
    expect(css).toContain('--color-lu-accent: #e88a90;')
    expect(css).toContain('--color-lu-accent-edge: #be3b47;')
    expect(css).toContain('--color-lu-accent-ink: #a62e3a;')
    expect(css).toContain('--color-lu-cloud: #a62e3a;')
    expect(css).not.toContain('--color-lu-accent: #a094f8;')
    expect(css).not.toContain('--color-lu-cloud: #7c3aed;')
  })
})
