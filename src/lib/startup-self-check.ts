/**
 * Venice batch item 1+2 (3.5.7), frontend half.
 *
 * - Global `error` / `unhandledrejection` handlers mirror uncaught
 *   frontend failures into the app log file (via logger → `log_write`),
 *   so a crash that never reaches React still leaves a record on disk.
 * - At boot, run the data-separation migration pass (copy-not-move legacy
 *   state next to the exe into the app-data dir, portable marker honoured)
 *   and the startup self-check; the one-line summary goes to the log.
 *   A `failed-fallback` migration is logged as an error and returned so
 *   the caller can surface it — never a silent empty-config start.
 */
import { log } from './logger'

export interface MigrationReport {
  status: 'portable' | 'already' | 'no-legacy' | 'migrated' | 'failed-fallback' | string
  portable: boolean
  copied: string[]
  skippedExisting: string[]
  errors: string[]
  dataDir: string
}

export interface SelfCheck {
  version: string
  os: string
  arch: string
  dataDir: string
  logDir: string
  portable: boolean
  webview2: string
  vcppRuntime: string
  vulkanLoader: string
  summary: string
}

let handlersInstalled = false

export function installGlobalErrorLogging(): void {
  if (handlersInstalled || typeof window === 'undefined') return
  handlersInstalled = true
  window.addEventListener('error', (e) => {
    log.error('uncaught frontend error', {
      message: e.message,
      source: e.filename,
      line: e.lineno,
      stack: e.error instanceof Error ? e.error.stack : undefined,
    })
  })
  window.addEventListener('unhandledrejection', (e) => {
    const r: unknown = e.reason
    log.error('unhandled promise rejection', {
      message: r instanceof Error ? r.message : String(r),
      stack: r instanceof Error ? r.stack : undefined,
    })
  })
}

async function invoke<T>(cmd: string): Promise<T | null> {
  try {
    const { invoke: tauriInvoke } = await import('@tauri-apps/api/core')
    return await tauriInvoke<T>(cmd)
  } catch {
    return null // web build / no Tauri: nothing to migrate or probe
  }
}

export async function runStartupSelfCheck(): Promise<{
  migration: MigrationReport | null
  selfCheck: SelfCheck | null
}> {
  const migration = await invoke<MigrationReport>('run_data_migration')
  if (migration) {
    if (migration.status === 'failed-fallback') {
      log.error('data migration failed, legacy data kept as fallback', {
        errors: migration.errors,
        dataDir: migration.dataDir,
      })
    } else if (migration.status === 'migrated' || migration.status === 'portable') {
      log.info('data separation', {
        status: migration.status,
        copied: migration.copied,
        skippedExisting: migration.skippedExisting,
        dataDir: migration.dataDir,
      })
    }
  }
  const selfCheck = await invoke<SelfCheck>('startup_self_check')
  if (selfCheck) log.info(`startup self-check: ${selfCheck.summary}`)
  return { migration, selfCheck }
}
