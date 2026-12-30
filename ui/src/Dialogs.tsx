import { useState } from 'react'
import { ArrowRight, AudioLines, Check, CircleHelp, Download, FileJson, Film, FolderPlus, Music2, Volume2 } from 'lucide-react'
import { bytes, Edit, exportList, fileName, Job, length, Media, seconds } from './core'
import { Bar, Modal } from './shared'

export function NameDialog({ mode, name, submit, close }: {
  mode: 'new' | 'rename'; name: string; submit: (name: string) => Promise<void>; close: () => void
}) {
  const [value, setValue] = useState(mode === 'new' ? '' : name)
  const [busy, setBusy] = useState(false)
  return <Modal title={mode === 'new' ? '新建工程' : '重命名工程'} icon={<FolderPlus />} onClose={close} className="smallDialog">
    <form onSubmit={async e => {
      e.preventDefault()
      if (!value.trim()) return
      setBusy(true)
      try { await submit(value.trim()) } finally { setBusy(false) }
    }}>
      <label className="field">工程名称
        <input autoFocus aria-label="工程名称" value={value} maxLength={80} placeholder="给工程取个名字" onChange={e => setValue(e.target.value)} />
      </label>
      <div className="modalFoot"><button type="button" className="secondary" onClick={close}>取消</button>
        <button className="primary" disabled={!value.trim() || busy}>{mode === 'new' ? '创建工程' : '保存'}<ArrowRight /></button></div>
    </form>
  </Modal>
}

export function ExportDialog({ doc, media, job, result, start, cancel, close }: {
  doc: Edit; media: Media[]; job?: Job; result: Job | null; start: (resolution: number) => Promise<void>
  cancel: (id: string) => void; close: () => void
}) {
  const [resolution, setResolution] = useState(1080)
  const [busy, setBusy] = useState(false)
  const size = resolution * 16 / 9
  const dimensions = { '16:9': [size, resolution], '1:1': [resolution, resolution], '9:16': [resolution, size] }[doc.ratio]
  return <Modal title={result ? '导出完成' : job ? '正在导出' : '导出视频'} icon={<Download />} onClose={close} className="exportDialog">
    {result?.result?.url ? <>
      <video src={result.result.url} controls playsInline />
      <div className="trimTitle"><b>{result.title}.mp4</b><small>{bytes(result.result.size!)}</small></div>
      <div className="modalFoot"><button className="secondary" onClick={close}>返回编辑</button>
        <a className="primary" href={result.result.url} download={fileName(result.title) + '.mp4'}><Download />下载 MP4</a></div>
    </> : job ? <div>
      <div className="trimTitle"><b>{job.stage}</b><small>{Math.round(job.progress * 100)}%</small></div>
      <Bar value={job.progress} />
      <div className="modalFoot"><button className="secondary" onClick={() => cancel(job.id)}>取消导出</button>
        <button className="primary" onClick={close}>后台导出</button></div>
    </div> : <>
      <div className="exportInfo"><Film /><div><b>{doc.name}.mp4</b>
        <small>{doc.clips.length} 个镜头 · {seconds(length(doc.clips))} · {doc.ratio} · 30 fps</small></div></div>
      <label className="field">分辨率<select aria-label="分辨率" value={resolution} onChange={e => setResolution(Number(e.target.value))}>
        <option value="1080">1080p · 高清</option><option value="720">720p · 较小文件</option>
      </select></label>
      <p className="hint">{dimensions.join(' × ')} · MP4 / H.264 · 按镜头取景填满画面</p>
      <div className="modalFoot">
        <button className="secondary" onClick={() => exportList(doc, media)} title="下载含原片名称及起止帧的 JSON 清单">
          <FileJson />镜头清单</button>
        <button className="primary" disabled={busy || !doc.clips.length} onClick={async () => {
          setBusy(true)
          try { await start(resolution) } finally { setBusy(false) }
        }}>{busy ? '准备中…' : '开始导出'}<ArrowRight /></button>
      </div>
    </>}
  </Modal>
}

export function SoundDialog({ doc, close, apply }: { doc: Edit; close: () => void; apply: (edit: Partial<Edit>) => void }) {
  const [music, setMusic] = useState(doc.music)
  const [original, setOriginal] = useState(doc.original)
  return <Modal title="配乐与原声" icon={<AudioLines />} onClose={close} className="smallDialog">
    <div className="exportInfo"><Music2 /><div><b>Coastline</b><small>原创器乐 · 24 秒 · 循环铺满时间线</small></div></div>
    <audio className="audition" src="/api/track.mp3" controls onPlay={e => { e.currentTarget.volume = music / 100 }}
      ref={el => { if (el) el.volume = music / 100 }} />
    <label className="volumeRow"><Music2 />配乐<input aria-label="配乐音量" type="range" min="0" max="100" value={music}
      onChange={e => setMusic(Number(e.target.value))} /><b className="mono">{music}%</b></label>
    <label className="volumeRow"><Volume2 />原声<input aria-label="原声音量" type="range" min="0" max="100" value={original}
      onChange={e => setOriginal(Number(e.target.value))} /><b className="mono">{original}%</b></label>
    <div className="modalFoot"><button className="secondary" onClick={close}>取消</button>
      <button className="primary" onClick={() => apply({ music, original })}><Check />应用音量</button></div>
  </Modal>
}

export function Help({ close, director }: { close: () => void; director: boolean }) {
  return <Modal title="使用帧序" icon={<CircleHelp />} onClose={close} className="help">
    <ol>
      <li><b>导入自己的素材</b><p>在电脑上新建工程，点「导入素材」或拖入视频。手机上点右上角加号，原片副本和画面索引保存在剪辑主机。</p></li>
      {director && <li><b>一句话剪辑</b><p>描述你想讲的故事，点击生成方案。点缩略图播放或换镜，勾选要保留的分镜。AI 只看中间帧来写画面描述，可能看错。</p></li>}
      <li><b>编写分镜脚本</b><p>每行写一个具体画面，如“蓝色面包车驶过海岸”。中文视觉模型按画面选段，无法理解对白或保证动作顺序。弱匹配请人工核对。</p></li>
      <li><b>调整镜头</b><p>拖动分镜排序，触屏可点选中镜头的上下箭头。拖时间线两侧裁切，或在「精剪」里调整入点和出点。小屏横放后可切换「时间线」面板，左右滑动工具栏。</p></li>
      <li><b>预览和导出</b><p>点击配乐轨调节音量。播放器的静音只影响试听。更换画幅后点「取景」，可拖动裁切框或输入主体让 AI 建议位置。</p></li>
      <li><b>连接设备</b><p>在电脑的「连接设备」中共享当前工程，用同一网络的手机扫码配对。切换设备前请等待保存完成。在这里也能查看安装方式。</p></li>
    </ol>
    <div className="keys"><span><kbd>空格</kbd> 播放</span><span><kbd>⌘ K</kbd> 脚本</span>
      <span><kbd>S</kbd> 分割</span><span><kbd>⌘ Z</kbd> 撤销</span><span><kbd>←</kbd> <kbd>→</kbd> 逐帧</span></div>
    <p className="hint">本地推理 · Chinese-CLIP{director && ' + Qwen3.5'} · 示例视频来自 Pexels · 配乐由 Sound 生成</p>
  </Modal>
}
