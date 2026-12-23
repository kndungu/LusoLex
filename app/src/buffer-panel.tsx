import { ArrowDownToLine, CheckCircle2 } from 'lucide-react';
import type { ProductionPriority } from './study-buffer';
export function BufferPanel({ buffer, hasFocus }: { buffer: ProductionPriority; hasFocus: boolean }) {
  const reserve = buffer.dailyNew * 2;
  const healthy = buffer.ready >= buffer.target && buffer.repairCount === 0;
  function download() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(buffer,null,2)], {type:'application/json'}));
    const link = document.createElement('a'); link.href=url; link.download='lusolex-production-priority.json'; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <section className="panel section-panel study-buffer" aria-labelledby="buffer-title">
    <div><h2 id="buffer-title">Study buffer</h2><p className="muted small">{healthy ? 'Your two-day reserve is ready.' : buffer.shortfall ? `${buffer.shortfall} more complete words needed for the reserve.` : `${buffer.repairCount} previously studied words need preparation.`}</p></div>
    <div className="buffer-metric"><strong>{buffer.ready}</strong><span> / {buffer.target} complete new words</span>{healthy && <CheckCircle2 size={20} aria-label="Buffer ready"/>}</div>
    <progress max={Math.max(1,buffer.target)} value={Math.min(buffer.ready,buffer.target)} aria-label="Complete vocabulary reserve" />
    <p className="muted small">{reserve} for the next two days{hasFocus ? ` · ${buffer.focusReady} in your current focus${buffer.focusShortfall ? ` (${buffer.focusShortfall} short of target)` : ''}` : ''}{buffer.repairCount ? ` · ${buffer.repairCount} review repairs prioritised` : ''}</p>
    <button className="button subtle compact" type="button" onClick={download}><ArrowDownToLine size={16}/> Export production priorities</button>
  </section>;
}
