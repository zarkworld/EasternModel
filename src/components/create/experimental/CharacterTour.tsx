import { useState } from 'react'
import { createPortal } from 'react-dom'
import { ExternalLink } from 'lucide-react'
import { useCreateStore } from '../../../stores/createStore'
import { isMlxImageHost } from '../../../api/mlx-image'
import { mlxTakesStartImage } from '../../../api/mlx-video'
import { isIntentAvailable } from './intents'
import { Modal } from '../../ui/Modal'
import { ModalActions, ModalButton } from '../../ui/ModalActions'
import { openExternal } from '../../../api/backend'
import { HANDBOOK_CHARACTER_PHOTOS, handbookUrl } from '../../../lib/howto'
import { MIN_TRAIN_IMAGES } from '../../../lib/train-image-cap'

/** The prompt step 1 puts into Animate: a slow turn shows the face from
 *  several sides, which is what a training set needs. */
export const TOUR_ANIMATE_PROMPT =
  '人物缓慢从左向右转头再转回，镜头绕其移动，光线平稳均匀，背景简洁。'

/** The four steps, as the tour shows them (also read by the tests). */
export const TOUR_STEPS: readonly { title: string; text: string }[] = [
  {
    title:'把图片变成短片',
    text:'在「动画」中，以你的图片作为起始帧。提示词要求缓慢转身，因此短片会从多个侧面展示面部。',
  },
  {
    title:'从短片中提取帧',
    text: '在画廊中打开该片段。在大图视图中，「用帧创建角色」会从整段中抽取若干帧。取消勾选那些看不清人物的帧。',
  },
  {
    title:'训练',
    text: `Back in Character, Train new: the frames are the photos (at least ${MIN_TRAIN_IMAGES}, more varied ones are better). Type a made-up trigger word and press Create.`,
  },
  {
    title:'使用该角色',
    text:'在「使用角色」下选中它，并在提示词中写入触发词。使用它训练时所用的模型。',
  },
]

/**
 * W50 (3.1.4, Discord 20.11.2026): "from one picture to a trained character".
 * The Character Studio needs several photos; with one picture the way is
 * Animate, then frames of the clip, then training. The tour names the steps
 * and starts the first one; it builds on what the app already has
 * ("Use frames for a character", the handbook chapter on photos).
 */
export function CharacterTour({ open, onClose, onStartAnimate }: {
  open: boolean
  onClose: () => void
  /** Goes to Animate with the tour prompt. Missing where Animate is not
   *  available here (a Mac without a video model). */
  onStartAnimate?: () => void
}) {
  return (
    <Modal open={open} onClose={onClose} title="从一张图片训练角色" maxWidth="max-w-lg">
      <div className="flex flex-col gap-3" data-testid="character-tour">
        <ol className="flex flex-col gap-2.5">
          {TOUR_STEPS.map((s, i) => (
            <li key={s.title} className="flex gap-2.5">
              <span className="t-mono text-gray-500 w-4 shrink-0 text-right">{i + 1}</span>
              <span className="flex flex-col gap-0.5">
                <span className="t-control font-medium text-gray-800 dark:text-gray-100">{s.title}</span>
                <span className="t-body text-gray-500">{s.text}</span>
              </span>
            </li>
          ))}
        </ol>
        <button
          type="button"
          onClick={() => { void openExternal(handbookUrl(HANDBOOK_CHARACTER_PHOTOS)) }}
          className="t-control self-start inline-flex items-center gap-1 text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 transition-colors"
        >
          Read the full guide <ExternalLink size={10} />
        </button>
        <ModalActions>
          <ModalButton variant="quiet" onClick={onClose}>关闭</ModalButton>
          {onStartAnimate && (
            <ModalButton variant="primary" onClick={() => { onClose(); onStartAnimate() }}>从第 1 步开始</ModalButton>
          )}
        </ModalActions>
      </div>
    </Modal>
  )
}

/** The one line that opens the tour, where someone with one picture stands:
 *  the Character area with no character yet, and Train new with no photo.
 *  "Start with step 1" opens Animate with the tour prompt where Animate is
 *  available here. */
export function CharacterTourLink() {
  const [open, setOpen] = useState(false)
  const backend = useCreateStore((s) => s.backend)
  const mlxAnimate = useCreateStore((s) => mlxTakesStartImage(s.videoModelList))
  const animateHere = isIntentAvailable('animate', backend, isMlxImageHost(), mlxAnimate)
  const startAnimate = () => {
    const st = useCreateStore.getState()
    st.setIntent('animate')
    st.setPrompt(TOUR_ANIMATE_PROMPT)
  }
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="t-control text-gray-500 hover:text-gray-300 underline underline-offset-2 transition-colors"
      >
        Only one picture? From one picture to a trained character
      </button>
      {typeof document !== 'undefined' && createPortal(
        <CharacterTour open={open} onClose={() => setOpen(false)} onStartAnimate={animateHere ? startAnimate : undefined} />,
        document.body,
      )}
    </>
  )
}
