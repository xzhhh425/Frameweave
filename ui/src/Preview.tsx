import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ChevronDown, Film, Maximize, Minimize, Pause, Play, Proportions, Scan, SkipBack,
  SkipForward, Volume2, VolumeX, WandSparkles,
} from 'lucide-react'
import { clamp, Clip, Edit, FPS, length, locate, Ratio, source, time } from './core'
import { IconButton } from './shared'
import { Player } from './state'

function VideoLayer({ pid, clip, offset, active, playing, volume }: {
  pid: string; clip?: Clip; offset: number; active: boolean; playing: boolean; volume: number
}) {
  const ref = useRef<HTMLVideoElement>(null)
  const [failed, setFailed] = useState(false)
  const url = clip ? source(pid, clip.media) + '/preview.mp4' : undefined
  const show = active && playing

  useLayoutEffect(() => {
    const video = ref.current!
    if (!clip) {
      video.pause()
      return
    }
    const update = () => {
      const target = clamp(clip.start + offset, clip.start, clip.end - 1) / FPS
      if (Math.abs(video.currentTime - target) > (show ? 0.16 : 0.012)) {
        video.currentTime = target
      }
      video.volume = volume
      if (show && video.paused) {
        video.play().catch(e => {
          if (e.name === 'NotAllowedError') {
            video.muted = true
            void video.play().catch(() => {})
          }
        })
      } else if (!show) video.pause()
    }
    if (video.readyState > 0) update()
    else video.addEventListener('loadedmetadata', update, { once: true })
    return () => video.removeEventListener('loadedmetadata', update)
  }, [clip, offset, show, volume])

  return <>
    <video ref={ref} className={active ? 'live' : ''} preload="auto" playsInline
      style={{ objectPosition: (clip?.crop_x ?? 50) + '% ' + (clip?.crop_y ?? 50) + '%' }}
      src={url} muted={!volume || !show} onLoadedData={() => setFailed(false)}
      onError={() => { if (url) setFailed(true) }} />
    {active && failed && <span className="videoError">浏览器无法播放这段素材，请检查原片。</span>}
  </>
}

interface Props {
  pid: string; doc: Edit; player: Player; changeRatio: (r: Ratio) => void
  jump: (index: number) => void; empty: () => void; hasMedia: boolean; reframe?: () => void
}

export function Preview({ pid, doc, player, changeRatio, jump, empty, hasMedia, reframe }: Props) {
  const { clips, ratio, original, music } = doc
  const { frame, playing, toggle } = player
  const { index, start, clip } = locate(clips, frame)
  const total = length(clips)
  const [muted, setMuted] = useState(false)
  const [full, setFull] = useState(false)
  const stage = useRef<HTMLElement>(null)
  const bg = useRef<HTMLAudioElement>(null)
  const [rw, rh] = ratio.split(':').map(Number)

  useEffect(() => {
    const onFull = () => setFull(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onFull)
    return () => document.removeEventListener('fullscreenchange', onFull)
  }, [])

  useEffect(() => {
    const audio = bg.current!
    if (!music || muted || !playing) {
      audio.pause()
      return
    }
    const expected = (frame / FPS) % 24
    if (Math.abs(audio.currentTime - expected) > 0.16) audio.currentTime = expected
    const fade = Math.min(0.8, total / FPS / 4)
    audio.volume = music / 100 * clamp((total - frame) / FPS / fade, 0, 1)
    if (audio.paused) void audio.play().catch(() => {})
  }, [frame, playing, muted, music, total])

  function fullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen()
    else if (full) setFull(false)
    else if (stage.current?.requestFullscreen) stage.current.requestFullscreen().catch(() => setFull(true))
    else setFull(true)
  }

  return <section aria-label="成片预览" className={'viewer' + (full ? ' full' : '')} ref={stage}>
    <div className="previewStage">
      {clip ? <div className="picture" style={{ aspectRatio: rw + '/' + rh, width: 'min(100%, ' + (rw / rh * 100) + 'cqh)' }}
        onClick={toggle} onDoubleClick={fullscreen}>
        {[0, 1].map(deck => {
          const active = index % 2 === deck
          return <VideoLayer key={deck} active={active} pid={pid} clip={active ? clip : clips[index + 1]}
            offset={active ? frame - start : 0} playing={playing} volume={muted ? 0 : original / 100} />
        })}
      </div> : <button className="emptyViewer" onClick={empty}>
        {hasMedia ? <WandSparkles /> : <Film />}
        <strong>{hasMedia ? '用一句话找到画面' : '从一段视频开始'}</strong>
        <span>{hasMedia ? '编写分镜，让 AI 从素材中挑选镜头' : '点击导入，或直接拖入本地视频'}</span>
      </button>}
    </div>
    <audio ref={bg} preload="auto" src="/api/track.mp3" loop />
    <div className="playerControls">
      <div className="timecode mono"><b>{time(frame, 2)}</b><span>/</span>{time(total, 2)}</div>
      <div className="transport">
        <IconButton label="上一个镜头" disabled={!clip} onClick={() => jump(Math.max(0, index - 1))}><SkipBack fill="currentColor" /></IconButton>
        <IconButton className="playButton" label={playing ? '暂停' : '播放'} disabled={!clip} onClick={toggle}>
          {playing ? <Pause fill="currentColor" /> : <Play className="triangle" fill="currentColor" />}
        </IconButton>
        <IconButton label="下一个镜头" disabled={!clip || index >= clips.length - 1}
          onClick={() => jump(index + 1)}><SkipForward fill="currentColor" /></IconButton>
      </div>
      <div className="viewerActions">
        {!full && reframe && <button className="reframe" aria-label="调整取景" title="拖动裁切框或让 AI 建议取景"
          onClick={reframe}><Scan /><span>取景</span></button>}
        <label className="ratio"><Proportions />{ratio}<ChevronDown />
          <select value={ratio} aria-label="画幅比例" onChange={e => changeRatio(e.target.value as Ratio)}>
            <option value="16:9">16:9 横屏</option><option value="9:16">9:16 竖屏</option><option value="1:1">1:1 方形</option>
          </select>
        </label>
        <IconButton label={muted ? '开启预览声音' : '预览静音'} onClick={() => setMuted(!muted)}>
          {muted ? <VolumeX /> : <Volume2 />}
        </IconButton>
        <IconButton label={full ? '退出全屏' : '全屏预览'} onClick={fullscreen}>{full ? <Minimize /> : <Maximize />}</IconButton>
      </div>
    </div>
    {full && <input className="fullSeek" type="range" min="0" max={total} value={frame}
      aria-label="全屏进度" onChange={e => player.seek(Number(e.target.value))} />}
  </section>
}
