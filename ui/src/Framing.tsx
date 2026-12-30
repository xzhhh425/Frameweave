import { PointerEvent, useRef, useState } from 'react'
import { Check, LoaderCircle, Scan, ScanLine, Sparkles } from 'lucide-react'
import { api, clamp, Clip, FPS, Media, message, Ratio, source, time } from './core'
import { Modal } from './shared'

interface Props {
  pid: string; clip: Clip; media: Media; ratio: Ratio; close: () => void; apply: (next: Clip) => void
}

export function cropGeometry(media: Media, ratio: Ratio) {
  const [w, h] = ratio.split(':').map(Number)
  const aspect = media.width / media.height
  const target = w / h
  const horizontal = aspect > target
  const fraction = Math.min(target / aspect, aspect / target)
  return { aspect, horizontal, fraction }
}

export function Framing({ pid, clip, media, ratio, close, apply }: Props) {
  const { aspect, horizontal, fraction } = cropGeometry(media, ratio)
  const field = horizontal ? 'crop_x' : 'crop_y'
  const [position, setPosition] = useState(clip[field] ?? 50)
  const [subject, setSubject] = useState(clip.query === media.name.slice(0, 120) ? '' : clip.query)
  const [frame, setFrame] = useState(Math.floor((clip.start + clip.end) / 2))
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState('')
  const [error, setError] = useState('')
  const video = useRef<HTMLVideoElement>(null)
  const start = position * (1 - fraction) + '%'
  const span = 100 * fraction + '%'

  function move(e: PointerEvent<HTMLDivElement>) {
    if (busy || !e.currentTarget.hasPointerCapture(e.pointerId)) return
    const box = e.currentTarget.getBoundingClientRect()
    const point = horizontal ? (e.clientX - box.left) / box.width : (e.clientY - box.top) / box.height
    setPosition(clamp(Math.round((point - fraction / 2) * 100 / (1 - fraction)), 0, 100))
    setResult('')
  }

  async function suggest() {
    if (busy || !subject.trim()) return
    setBusy(true)
    setError('')
    setResult('')
    try {
      const data = await api<{ position: number }>('projects/' + pid + '/framing', 'POST',
        { clip, ratio, subject: subject.trim() })
      setPosition(data.position)
      setResult('已根据三帧建议取景，可拖动微调。')
    } catch (e) { setError(message(e)) }
    finally { setBusy(false) }
  }

  return <Modal title="调整取景" className="framing" icon={<Scan />} onClose={close}>
    <p className="hint">拖动画面中的亮框，框内区域会铺满 {ratio} 画幅。位置对整段镜头生效。</p>
    <div className="frameStage">
      <div className={'sourcePicture' + (horizontal ? '' : ' vertical')}
        style={{ aspectRatio: aspect, width: 'min(100%, ' + (aspect * 100) + 'cqh)' }}
        onPointerDown={e => {
          if (e.button !== 0 || busy) return
          e.currentTarget.setPointerCapture(e.pointerId)
          move(e)
        }} onPointerMove={move}>
        <video ref={video} muted playsInline preload="auto" src={source(pid, clip.media) + '/preview.mp4'}
          onLoadedMetadata={e => { e.currentTarget.currentTime = frame / FPS }} />
        <span className="cropBox" style={horizontal ? { left: start, width: span } : { top: start, height: span }} />
      </div>
    </div>
    <div className="frameScrub">
      <ScanLine /><span className="mono">{time(frame, 2)}</span>
      <input type="range" aria-label="取景检查进度" min={clip.start} max={clip.end - 1} value={frame}
        onChange={e => {
          const at = Number(e.target.value)
          setFrame(at)
          if (video.current?.readyState) video.current.currentTime = at / FPS
        }} />
    </div>
    <div className="frameScrub">
      <span>{horizontal ? '左' : '上'}</span>
      <input type="range" aria-label="裁切位置" min={0} max={100} value={position} disabled={busy}
        onChange={e => { setResult(''); setPosition(Number(e.target.value)) }} />
      <span>{horizontal ? '右' : '下'}</span>
      <button className="secondary" disabled={busy} onClick={() => { setPosition(50); setResult('') }}>居中</button>
    </div>
    <form className="subject" onSubmit={e => { e.preventDefault(); void suggest() }}>
      <input aria-label="取景主体" placeholder="输入想保留的主体，如草地上的小狗" maxLength={120}
        disabled={busy} value={subject} onChange={e => { setSubject(e.target.value); setResult('') }} />
      <button className="secondary" disabled={busy || !subject.trim()}>
        {busy ? <LoaderCircle className="spin" /> : <Sparkles />}{busy ? '正在分析' : 'AI 取景'}
      </button>
    </form>
    {error && <p className="formError">{error}</p>}
    <div className="modalFoot">
      <span className="hint" role="status">{result || '拖动进度条，核对主体是否出框。'}</span>
      <button className="primary" disabled={busy} onClick={() => apply({ ...clip, [field]: position })}>
        <Check />应用取景
      </button>
    </div>
  </Modal>
}
