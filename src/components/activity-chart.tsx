"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { ChartPoint, Range } from "@/lib/types";
import { formatNumber } from "./ui";

const colors = { info: "#b6e976", warn: "#d5a857", error: "#ef7b7b" };
type SeriesKey = keyof typeof colors;
export default function ActivityChart({ points, range }: { points: ChartPoint[]; range: Range }) {
  const [visible, setVisible] = useState({ info: true, warn: true, error: true });
  const [hover, setHover] = useState<number | null>(null);
  const [group, setGroup] = useState(1);
  const [chartWidth, setChartWidth] = useState(780);
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!container.current) return;
    const observer = new ResizeObserver(entries => setChartWidth(Math.max(300, entries[0].contentRect.width)));
    observer.observe(container.current);
    return () => observer.disconnect();
  }, []);
  const data = useMemo(() => group === 1 ? points : points.reduce<ChartPoint[]>((result, point, i) => { if (i % group === 0) result.push({ ...point }); else { const last = result[result.length - 1]; last.info += point.info; last.warn += point.warn; last.error += point.error; } return result; }, []), [points, group]);
  const keys: SeriesKey[] = ["info", "warn", "error"];
  const max = Math.max(100, ...data.flatMap(p => keys.filter(k => visible[k]).map(k => p[k])));
  const ceiling = Math.ceil(max / 200) * 200;
  const w = chartWidth, h = 190, left = chartWidth < 450 ? 34 : 44, right = 14, top = 12, bottom = 28;
  const plotW = w - left - right, plotH = h - top - bottom;
  const x = (i: number) => left + i / Math.max(1, data.length - 1) * plotW;
  const y = (value: number) => top + plotH - value / ceiling * plotH;
  const path = (key: SeriesKey) => data.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(2)},${y(p[key]).toFixed(2)}`).join(" ");
  const time = (value: string) => new Date(value).toLocaleTimeString("ru-RU", { timeZone: "UTC", hour: "2-digit", minute: "2-digit" });
  const point = hover !== null ? data[hover] : null;
  const ticks = chartWidth < 450 ? 5 : 7;
  return <section className="panel activity-panel"><div className="panel-heading chart-heading"><div><h2>Активность событий</h2><p>Всё, что происходит на ваших серверах</p></div><div className="chart-group"><select aria-label="Детализация графика" value={group} onChange={e => { setGroup(Number(e.target.value)); setHover(null); }}><option value={1}>{range === "24h" ? "По 30 мин." : "Детально"}</option><option value={2}>{range === "24h" ? "По часам" : "Укрупнённо"}</option></select><ChevronDown size={12}/></div></div>
    <div className="chart-legend">{keys.map(key => <button key={key} className={!visible[key] ? "muted-legend" : ""} onClick={() => setVisible(v => ({ ...v, [key]: !v[key] }))} aria-pressed={visible[key]}><span style={{ background: colors[key] }}/>{key.toUpperCase()}</button>)}<span className="chart-timezone">UTC</span></div>
    <div ref={container} className="chart-container" onMouseLeave={() => setHover(null)}><svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label="График количества событий по уровням" onMouseMove={e => { const bounds = e.currentTarget.getBoundingClientRect(); const position = (e.clientX - bounds.left) / bounds.width * w; setHover(Math.max(0, Math.min(data.length - 1, Math.round((position - left) / plotW * (data.length - 1))))); }}>
      <defs><linearGradient id="chart-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#a5da68" stopOpacity=".17"/><stop offset="100%" stopColor="#a5da68" stopOpacity=".005"/></linearGradient></defs>
      {[0, 1, 2, 3].map(i => { const value = ceiling / 3 * i; return <g key={i}><line x1={left} x2={w - right} y1={y(value)} y2={y(value)} stroke="#252b33" strokeDasharray={i === 0 ? undefined : "3 4"}/><text x={left - 10} y={y(value) + 3.5} textAnchor="end" fill="#7b8798" fontSize="10">{value >= 1000 ? `${(value / 1000).toFixed(1).replace(".0", "")}k` : Math.round(value)}</text></g>; })}
      {visible.info && data.length > 0 && <path d={`${path("info")} L${x(data.length - 1)},${y(0)} L${x(0)},${y(0)} Z`} fill="url(#chart-fill)"/>}
      {keys.filter(key => visible[key]).map(key => <path key={key} d={path(key)} fill="none" stroke={colors[key]} strokeWidth={key === "info" ? 1.9 : 1.35} strokeLinejoin="round" vectorEffect="non-scaling-stroke"/>)}
      {Array.from({ length: ticks }, (_, i) => { const index = Math.round(i / (ticks - 1) * (data.length - 1)); const p = data[index]; return p && <text key={i} x={x(index)} y={h - 5} textAnchor={i === 0 ? "start" : i === ticks - 1 ? "end" : "middle"} fill="#8390a1" fontSize="10">{range === "7d" ? new Date(p.at).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", timeZone: "UTC" }) : time(p.at)}</text>; })}
      {hover !== null && point && <g><line x1={x(hover)} x2={x(hover)} y1={top} y2={y(0)} stroke="#7c8a6e" strokeDasharray="3 3"/>{keys.filter(key => visible[key]).map(key => <circle key={key} cx={x(hover)} cy={y(point[key])} r="3.3" fill={colors[key]} stroke="#14191f" strokeWidth="2"/>)}</g>}
    </svg>{point && hover !== null && <div className="chart-tooltip" style={{ left: `${Math.min(74, Math.max(8, x(hover) / w * 100))}%` }}><strong>{time(point.at)} UTC</strong>{keys.filter(k => visible[k]).map(k => <span key={k}><i style={{ background: colors[k] }}/>{k.toUpperCase()}<b>{formatNumber(point[k])}</b></span>)}</div>}</div>
  </section>;
}
