import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * EasternModel fork: the in-app updater ships disabled.
 *
 * The inherited config pointed the updater endpoint and pubkey at upstream
 * (purpledoubled/locally-uncensored) with autoDownload on, so an upstream
 * release would have been offered — and fetched — as an update and could
 * overwrite EasternModel. EasternModel has no Tauri signing keypair or
 * signed updater artifacts yet, so until that chain exists every entry
 * point must be a quiet no-op: no check, no download, no install, no error
 * surfaced, and no stale upstream offer left standing. Updates are manual,
 * from EasternModel's own site.
 *
 * Run: npx vitest run src/stores/__tests__/updater-disabled-eastern.test.ts
 */

const backend = vi.hoisted(() => ({ openExternal: vi.fn() }))
const updater = vi.hoisted(() => ({ check: vi.fn() }))

vi.mock('../../api/backend', () => ({
  isTauri: () => true,
  isLinux: () => false,
  isMacOS: () => false,
  backendCall: vi.fn(),
  openExternal: backend.openExternal,
}))

vi.mock('../../../package.json', () => ({ version: '3.3.2' }))

vi.mock('@tauri-apps/plugin-updater', () => ({ check: updater.check }))

import {
  useUpdateStore,
  UPDATER_ENABLED,
  MANUAL_DOWNLOAD_URL,
  isUpdaterEnabled,
  initUpdateChecker,
} from '../updateStore'

beforeEach(() => {
  updater.check.mockReset()
  backend.openExternal.mockReset()
  // A stale upstream offer as a previous build could have persisted it.
  useUpdateStore.setState({
    currentVersion: '3.3.2',
    latestVersion: '9.9.9',
    updateAvailable: true,
    releaseNotes: 'upstream notes',
    isChecking: false,
    lastChecked: Date.now(),
    lastCheckFailed: false,
    noBuildForPlatform: false,
    dismissed: null,
    autoDownload: true,
    downloadStatus: 'idle',
    downloadProgress: 0,
    downloadedBytes: 0,
    totalBytes: 0,
    errorMessage: null,
    progressNote: null,
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the in-app updater is disabled in EasternModel', () => {
  it('ships disabled', () => {
    expect(UPDATER_ENABLED).toBe(false)
    expect(isUpdaterEnabled()).toBe(false)
  })

  it('a forced check never reaches the plugin or the network, and clears the stale offer quietly', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)

    await useUpdateStore.getState().checkForUpdate(true)

    expect(updater.check).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
    const s = useUpdateStore.getState()
    expect(s.updateAvailable).toBe(false)
    expect(s.latestVersion).toBeNull()
    expect(s.releaseNotes).toBeNull()
    expect(s.autoDownload).toBe(false)
    // Quiet: disabling must not surface as a failed check or an error.
    expect(s.isChecking).toBe(false)
    expect(s.lastCheckFailed).toBe(false)
    expect(s.errorMessage).toBeNull()
    expect(s.downloadStatus).toBe('idle')
  })

  it('download, install and auto-download are no-ops without errors', async () => {
    await useUpdateStore.getState().downloadUpdate()
    await useUpdateStore.getState().installAndRestart()
    useUpdateStore.getState().setAutoDownload(true)

    const s = useUpdateStore.getState()
    expect(updater.check).not.toHaveBeenCalled()
    expect(s.downloadStatus).toBe('idle')
    expect(s.errorMessage).toBeNull()
    expect(s.autoDownload).toBe(false)
  })

  it('the startup checker schedules nothing', async () => {
    vi.useFakeTimers()
    initUpdateChecker()
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000)
    expect(updater.check).not.toHaveBeenCalled()
  })

  it('the manual download page is EasternModel\'s own site, not upstream', () => {
    useUpdateStore.getState().openReleasePage()
    expect(MANUAL_DOWNLOAD_URL).toBe('https://easternmodel.netlify.app/')
    expect(backend.openExternal).toHaveBeenCalledWith(MANUAL_DOWNLOAD_URL)
    expect(backend.openExternal).not.toHaveBeenCalledWith(expect.stringContaining('github.com'))
  })

  it('tauri.conf.json points the endpoint at EasternModel and keeps the identifier', () => {
    const conf = JSON.parse(
      readFileSync(resolve(__dirname, '../../../src-tauri/tauri.conf.json'), 'utf8'),
    )
    expect(conf.plugins.updater.endpoints).toEqual([
      'https://easternmodel.netlify.app/latest.json',
    ])
    // The identifier decides the data directory; disabling the updater must
    // not move existing users to a fresh profile.
    expect(conf.identifier).toBe('com.purpledoubled.locally-uncensored')
    // A pubkey must stay while the plugin is registered, or the app fails
    // to start; it only fails closed until EasternModel has its own key.
    expect(typeof conf.plugins.updater.pubkey).toBe('string')
    expect(conf.plugins.updater.pubkey.length).toBeGreaterThan(40)
  })
})
