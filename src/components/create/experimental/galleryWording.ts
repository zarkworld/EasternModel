// What the result view and the gallery strip say about a local file, per
// host. The sentences were written for ComfyUI and Windows ("as soon as
// ComfyUI is running", "Recycle Bin") and stood like that on a Mac too, where
// there is no ComfyUI and no Recycle Bin (persona walk, 09.10.2026). `mac` is
// isMlxImageHost(); with it false every string is the one Windows and Linux
// always had.

import type { DeleteFate } from '../../../lib/gallery-trash'

/** The line over a result whose file cannot be shown. */
export function unavailableLine(gone: boolean, mac: boolean): string {
  if (mac) {
    return gone
      ? '此文件已不在这台 Mac 上。'
      : '此渲染在这台 Mac 上，但刚才无法读取其文件。'
  }
  return gone
    ? '此文件已不在 ComfyUI 输出文件夹中。'
    : 'This render lives on the local engine, which isn\'t reachable right now. It shows up again as soon as ComfyUI is running.'
}

/** The same state as a tooltip on a gallery tile. */
export function unavailableTitle(gone: boolean, mac: boolean): string {
  if (mac) return gone ? '已不在这台 Mac 上' : '本地渲染，但无法读取其文件'
  return gone ? '已不在 ComfyUI 输出文件夹中' : "Local render, but the local engine isn't reachable"
}

/**
 * The words of Delete, after what it really does (lib/gallery-trash.ts,
 * deleteFate). A local file goes to the Recycle Bin on Windows and to the
 * Trash on a Mac, each called by its own name. A cloud result only leaves
 * this gallery: the copy in the cloud account is not deleted.
 */
export function deleteTitle(mac: boolean, fate: DeleteFate): string {
  if (fate === 'cloud') return 'Delete (only from this gallery, the cloud copy stays)'
  if (fate === 'entry') return 'Delete (only from the gallery)'
  return mac ? '删除（将文件移到废纸篓）' : '删除（将文件移到回收站）'
}

/**
 * Whether the player of a result draws its own controls.
 *
 * A video whose file cannot be read still drew them, and the line saying so
 * lay on top: "0:00" and the play button shone through the sentence (persona
 * walk, 09.10.2026, Fund 26). There is nothing to play, so the player goes
 * without controls for as long as the file is missing, on every platform.
 */
export function playerHasControls(unavailable: boolean): boolean {
  return !unavailable
}

/**
 * The room an unreadable video keeps. A video without a file is the
 * browser's 300 by 150 box, too low for the icon and three lines.
 */
export const UNAVAILABLE_VIDEO_BOX = 'min-w-[360px] min-h-[200px] bg-black'
