import { useState } from 'react'
import { Check, CircleAlert, Clapperboard, LoaderCircle, Play, Sparkles } from 'lucide-react'
import { Clip, Edit, Job, length, Media, pad, Plan, seconds, time, warn } from './core'
import { Bar, Modal, Thumb } from './shared'
import { CutDialog, defaultExcluded, ShotSettings } from './Cutting'

interface Props {
  pid: string; doc: Edit; media: Media[]; close: () => void; plan: Plan | null; job?: Job
  start: (idea: string, seconds: number, excluded: string[]) => Promise<void>
  cancel: (id: string) => void; reset: () => void; apply: (edit: Partial<Edit>) => void
}

const sample = '蓝色面包车出发，穿过盘山公路，冲浪者在浪尖滑行，最后用夕阳里的帆船收尾'

export function Director({ pid, media, doc, close, plan, job, start, cancel, reset, apply }: Props) {
  const [idea, setIdea] = useState(plan?.idea || '')
  const [sending, setSending] = useState(false)
  const [size, setSize] = useState(plan?.seconds ?? doc.seconds)
  const own = media.some(m => !m.sample)
  const [skip, setSkip] = useState(() => plan?.excluded || defaultExcluded(media))
  const [editing, setEditing] = useState<number | null>(null)
  const [changes, setChanges] = useState<Record<string, Clip>>({})
  const [selection, setSelection] = useState<Record<string, boolean>>({})
  const busy = sending || !!job
  const valid = !!idea.trim() && skip.length < media.length && !busy
  const shots = plan?.shots.map(({ clip, caption }) => changes[clip.id]
    ? { clip: changes[clip.id], caption: '已手动选段' }
    : { clip, caption }) ?? []
  const clips = shots.map(s => s.clip)
  const chosen = clips.filter(c => selection[c.id] ?? (!c.warning || c.warning === 'short'))
  const count = chosen.length

  if (plan && editing !== null) {
    return <CutDialog pid={pid} doc={{ ...doc, clips }} media={media} excluded={plan.excluded}
      target={{ index: editing, replace: true }} close={() => setEditing(null)} apply={clip => {
        setChanges({ ...changes, [clip.id]: clip })
        setSelection({ ...selection, [clip.id]: true })
        setEditing(null)
      }} />
  }
  const generate = async () => {
    if (!valid) return
    setSending(true)
    try { await start(idea.trim(), size, skip) }
    finally { setSending(false) }
  }
  return <Modal title={plan ? '核对分镜' : '一句话剪辑'} onClose={close} icon={<Sparkles />} className="director">
    {plan ? <>
      <p className="briefQuote">{plan.idea}</p>
      <p className="hint">点缩略图预览或换镜。AI 只核对中间帧，存疑、弱匹配和重复片段默认不选。</p>
      <div className="proposalList">{shots.map(({ clip, caption }, i) => {
        const item = media.find(m => m.id === clip.media)
        if (!item) return null
        const included = chosen.includes(clip)
        return <div key={clip.id} className={'proposal' + (included ? ' on' : '')}>
          <span className="mono">{pad(i + 1)}</span>
          <button className="reviewShot" aria-label={'预览或替换分镜 ' + (i + 1)}
            title="预览、精剪或替换" onClick={() => setEditing(i)}>
            <Thumb pid={pid} media={item} frame={(clip.start + clip.end) / 2}><Play /></Thumb>
          </button>
          <button className="selectShot" aria-pressed={included} aria-label={'选择分镜 ' + (i + 1)}
            onClick={() => setSelection({ ...selection, [clip.id]: !included })}>
            <span className="proposalInfo">
              <b>{clip.query}{clip.warning && <small className="warning"><CircleAlert />{warn[clip.warning]}</small>}</b>
              <span>{caption}</span>
              <small>{item.name} · {time(clip.start, 1)} – {time(clip.end, 1)}</small>
            </span>
            <span className="tickBox">{included && <Check />}</span>
          </button>
        </div>
      })}</div>
      <div className="modalFoot">
        <button className="secondary" onClick={() => {
          setIdea(plan.idea)
          setSkip(plan.excluded)
          setSize(plan.seconds)
          setChanges({})
          setSelection({})
          reset()
        }}>调整创意</button>
        <button className="primary" disabled={!count} onClick={() => apply({ clips: chosen,
          seconds: plan.seconds, script: chosen.map(c => c.query).join('\n') })}>
          <Clapperboard />{count ? '采用 ' + count + ' 镜 · ' + seconds(length(chosen)) : '请先选择镜头'}
        </button>
      </div>
    </> : <>
      <p className="hint">说说你想剪的故事。AI 会拆成最多 6 个镜头，再到本机素材里找对应画面。</p>
      <div className="ideaBox">
        <textarea aria-label="剪辑创意" autoFocus disabled={busy} value={idea} maxLength={240}
          placeholder={'从哪里出发？中间发生什么？希望用什么画面收尾？'} onChange={e => setIdea(e.target.value)}
          onKeyDown={e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') void generate() }} />
        <div className="scriptSummary">
          <button disabled={busy} onClick={() => setIdea(own ? '' : sample)}>{own ? '清空' : '填入示例创意'}</button>
          <span>{idea.length} / 240</span>
        </div>
      </div>
      <ShotSettings media={media} excluded={skip} setExcluded={setSkip} size={size} setSize={setSize} busy={busy} />
      {skip.length === media.length && <p className="formError">请至少选择一条素材。</p>}
      {busy && <div className="job"><div>{job?.stage || '准备中'}…</div><Bar value={job?.progress || 0} /></div>}
      <div className="modalFoot">
        {job ? <button className="secondary" onClick={() => cancel(job.id)}>取消分析</button>
          : <span className="hint">先核对候选画面，再替换时间线</span>}
        <button className="primary" disabled={!valid} onClick={generate}>
          {busy ? <LoaderCircle className="spin" /> : <Sparkles />}{busy ? '正在编排…' : '生成分镜方案'}
        </button>
      </div>
    </>}
  </Modal>
}
