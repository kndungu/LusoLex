import { useEffect, useRef, type CSSProperties } from 'react';
import { ArrowRight, BookOpen, Headphones, RotateCcw, Sparkles, Trophy } from 'lucide-react';
import type { Achievement } from './goal-celebration';

const themes = {
  words: { title: 'New word goal reached!', label: 'New words', greeting: 'Muito bem!', Icon: BookOpen },
  reviews: { title: 'Daily goal achieved!', label: 'Answers', greeting: 'Parabéns!', Icon: RotateCcw },
  sentences: { title: 'Sentence goal reached!', label: 'Sentences', greeting: 'Excelente!', Icon: Headphones },
  double: { title: 'Two goals complete!', label: 'Daily goals', greeting: 'Fantástico!', Icon: Sparkles },
  triple: { title: 'Perfect study day!', label: 'Daily goals', greeting: 'Incrível!', Icon: Trophy },
};
const colors = ['#ff9974','#70f4cf','#ffe091','#aabaff','#ff89bd'];

function Lisbon() {
  return <div className="festa-town" aria-hidden="true">
    <svg viewBox="0 0 760 196" preserveAspectRatio="none">
      {[0,1,2].map(layer => <g key={layer}>
        {Array.from({length:22},(_,i) => {
          const seed = i * 41 + layer * 17;
          const x = i * 37 - layer * 11;
          const y = 44 + 36 * layer + seed % 31 + 32 * Math.sin(i * .6 + layer);
          return <g key={i} transform={`translate(${x} ${y})`}>
            <path d="M0 0 L6 -9 H32 L38 0 Z" fill={['#9b6681','#c56864','#a74f51'][layer]}/>
            <path d="M0 0 H38 V205 H0Z" fill={['#3c4469','#204257','#112d40'][layer]}/>
            <path d="M30 0 H38 V205 H30Z" fill="#081933" opacity=".34"/>
            {Array.from({length:9},(_,j) => <rect key={j} x={4+j%3*9} y={5+Math.floor(j/3)*14}
              width="4" height="7" rx="1" fill={(seed+j*7)%5<2 ? '#ffda88' : '#091f35'} opacity={.5+layer*.23}/>)}
          </g>;
        })}
      </g>)}
    </svg>
    <div className="festa-rail">
      <svg className="festa-tram" viewBox="0 0 124 78">
        <path d="M35 21 70 2h24L60 21" stroke="#90aab9" strokeWidth="2" fill="none"/>
        <rect x="7" y="20" width="109" height="46" rx="7" fill="#ffb534"/>
        <rect x="7" y="26" width="109" height="25" fill="#fff1cd"/>
        <path d="M5 23Q5 16 15 16H106Q118 16 118 23Z" fill="#cc5442"/>
        {Array.from({length:8},(_,i)=><rect key={i} x={11+i*13} y="28" width="10" height="20" rx="2" fill={i%3===0?'#235065':'#ffce74'}/>)}
        <path d="M9 62H115M4 67H120" stroke="#502f3d" strokeWidth="3"/>
        <circle cx="113" cy="56" r="4" fill="#fffdd5"/>
        <circle cx="25" cy="70" r="6" fill="#0b182a"/><circle cx="98" cy="70" r="6" fill="#0b182a"/>
      </svg>
    </div>
  </div>;
}

function Fireworks({ kind }: { kind: Achievement['kind'] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const bursts = kind === 'triple' ? 13 : kind === 'double' ? 8 : 5;
    let width = 0, height = 0, frame = 0;
    const sparks = Array.from({length:bursts * 55},(_,i)=>{
      const group = Math.floor(i/55);
      const angle = Math.random()*Math.PI*2;
      const speed = .4 + Math.random()*.65;
      return { x: group%2 ? .82 - group%3*.065 : .1 + group%3*.065,
        y: .13 + (group*17%47)/100, delay: .35 + group*.28,
        dx: Math.cos(angle)*speed, dy: Math.sin(angle)*speed, color: colors[(group+i%2)%colors.length] };
    });
    function resize() {
      const ratio = Math.min(devicePixelRatio,2);
      width = canvas!.clientWidth;
      height = canvas!.clientHeight;
      canvas!.width = width*ratio;
      canvas!.height = height*ratio;
      ctx!.setTransform(ratio,0,0,ratio,0,0);
    }
    const start = performance.now();
    function draw(now: number) {
      if (!ctx || motion.matches) return;
      const elapsed = (now-start)/1000;
      const radius = Math.min(width*.32,height*.28,225);
      ctx.clearRect(0,0,width,height);
      ctx.lineCap = 'round';
      for (const spark of sparks) {
        const age = elapsed-spark.delay;
        if (age<0 || age>1.55) continue;
        const travel = radius*(1-Math.exp(-age*3));
        const x = spark.x*width + travel*spark.dx;
        const y = spark.y*height + travel*spark.dy + age*age*radius*.34;
        ctx.globalAlpha = (1-age/1.55)**1.4;
        ctx.strokeStyle = spark.color;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(x,y);
        ctx.lineTo(x-spark.dx*13*Math.exp(-age*2),y-spark.dy*13*Math.exp(-age*2)-5*age);
        ctx.stroke();
      }
      if (elapsed < bursts*.28+2) frame = requestAnimationFrame(draw);
    }
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    if (!motion.matches) frame = requestAnimationFrame(draw);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  },[kind]);
  return <canvas className="achievement-burst" ref={ref} aria-hidden="true"/>;
}

export function GoalCelebration({achievement,onDismiss}:{achievement?:Achievement;onDismiss:()=>void}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const el = dialog.current;
    if (!achievement || !el) return;
    el.showModal();
    return ()=>el.close();
  },[achievement]);
  if (!achievement) return null;
  const {kind,completed,count,goal} = achievement;
  const {Icon,greeting,title,label} = themes[kind];
  return <dialog ref={dialog} className="achievement-screen" data-kind={kind} aria-labelledby="achievement-title"
    onCancel={event=>{event.preventDefault();onDismiss();}}>
    <section key={kind+achievement.date} className="festa">
      <div className="festa-stars" aria-hidden="true"/>
      <Fireworks kind={kind}/>
      <Lisbon/>
      <svg className="festa-lights" viewBox="0 0 600 90" preserveAspectRatio="none" aria-hidden="true">
        <path d="M-5 0Q300 125 605 0" fill="none" stroke="#ffe8b699" strokeWidth="1.5"/>
        {Array.from({length:25},(_,i)=>{
          const t = (i+.5)/25;
          return <g key={i} transform={`translate(${610*t-5} ${250*t*(1-t)}) rotate(${(0.5-t)*43})`}>
            <path fill={colors[i%5]} d="M-9 0H9V21L0 15L-9 21Z"/>
            <circle r="2.6" fill="#fffade" cx="11" cy="1"/>
          </g>;
        })}
      </svg>
      <div className="festa-center">
        <div className="festa-medal">
          <svg viewBox="0 0 240 240" className="festa-seal" aria-hidden="true">
            {Array.from({length:24},(_,i)=><path key={i} d="M108 24 Q120 -9 132 24 L120 46Z"
              transform={`rotate(${i*15} 120 120)`} fill="var(--gold)"/>)}
            <circle cx="120" cy="120" r="100" fill="#092539" stroke="var(--gold)" strokeWidth="4"/>
            <circle cx="120" cy="120" r="90" fill="none" stroke="#ffffff26" strokeWidth="6"/>
            <circle className="festa-close" cx="120" cy="120" r="90" pathLength="100" fill="none"
              stroke="var(--gold)" strokeWidth="6" strokeLinecap="round" transform="rotate(-90 120 120)"/>
          </svg>
          <div className="festa-score"><Icon aria-hidden="true"/>
            <strong data-wide={count >= 1000 || undefined} data-medium={count >= 100 && count < 1000 || undefined}>{count}<small>/{goal}</small></strong><span>{label}</span>
          </div>
          {[-1,1].map(side=><span key={side} aria-hidden="true" className="festa-glint" style={{'--side':side} as CSSProperties}>✦</span>)}
        </div>
        <div className="festa-copy"><p lang="pt">{greeting}</p><h1 id="achievement-title">{title}</h1></div>
        {completed && <div className="festa-goals">{(['words','reviews','sentences'] as const).map(key=>{
          const Goal = themes[key].Icon;
          const done = completed.includes(key);
          return <span key={key} data-complete={done}><Goal size={16}/>{themes[key].label}
            <span className="sr-only">{done ? ' complete' : ' remaining'}</span></span>;
        })}</div>}
        <button className="achievement-continue" onClick={onDismiss} autoFocus>Keep going <ArrowRight size={19}/></button>
      </div>
    </section>
  </dialog>;
}
