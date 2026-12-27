"use client";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { Activity, Check, ChevronDown, Inbox, X } from "lucide-react";
import type { Level, Range } from "@/lib/types";

export function Brand({ compact = false }: { compact?: boolean }) {
  return <div className="brand"><span className="brand-symbol"><Activity size={23} strokeWidth={2.5} /></span>{!compact && <span>log<span className="brand-pulse">pulse</span><span className="brand-period">.</span></span>}</div>;
}
export function TelegramIcon({ size = 20 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="m21.14 3.4-3.2 16.17c-.24 1.14-.87 1.42-1.77.88l-4.88-3.6-2.35 2.26c-.26.26-.48.48-.99.48l.35-4.95 9.02-8.15c.39-.35-.09-.55-.6-.2L5.58 13.3.78 11.8c-1.05-.33-1.07-1.05.22-1.56L19.78 3c.87-.32 1.63.2 1.36.4Z" /></svg>;
}
export function StatusDot({ color = "green", pulse = false }: { color?: string; pulse?: boolean }) { return <span className={`status-dot ${color} ${pulse ? "pulse" : ""}`} />; }
export function LevelBadge({ level }: { level: Level | string }) { return <span className={`level-badge level-${level.toLowerCase()}`}><span />{level}</span>; }
export function Toggle({ checked, onChange, label, disabled = false }: { checked: boolean; onChange: () => void; label: string; disabled?: boolean }) { return <button type="button" className={`toggle ${checked ? "on" : ""}`} role="switch" aria-checked={checked} aria-label={label} onClick={onChange} disabled={disabled}><span>{checked && <Check size={10} strokeWidth={3} />}</span></button>; }
export function PeriodSelect({ value, onChange }: { value: Range; onChange: (range: Range) => void }) { return <div className="select-shell period-select"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M16 3v4M8 3v4M3 11h18"/></svg><select aria-label="Период событий" value={value} onChange={e => onChange(e.target.value as Range)}><option value="1h">Последний час</option><option value="24h">Последние 24 часа</option><option value="7d">Последние 7 дней</option></select><ChevronDown size={13}/></div>; }
export function EmptyState({ title, description, action }: { title: string; description?: string; action?: ReactNode }) { return <div className="empty-state"><span className="empty-icon"><Inbox size={26} strokeWidth={1.4}/></span><h3>{title}</h3>{description && <p>{description}</p>}{action}</div>; }
export function Modal({ title, subtitle, children, onClose, wide = false, side = false }: { title: string; subtitle?: string; children: ReactNode; onClose: () => void; wide?: boolean; side?: boolean }) {
  const id = useId(); const root = useRef<HTMLDivElement>(null); const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; }, [onClose]);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement;
    const oldOverflow = document.body.style.overflow; document.body.style.overflow = "hidden";
    const focusable = () => Array.from(root.current?.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]') || []);
    focusable()[0]?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRef.current();
      if (e.key === "Tab") { const nodes = focusable(); const first = nodes[0], last = nodes[nodes.length - 1]; if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); } }
    };
    document.addEventListener("keydown", onKey);
    return () => { document.body.style.overflow = oldOverflow; document.removeEventListener("keydown", onKey); previous?.focus(); };
  }, []);
  return <div className={`modal-backdrop ${side ? "drawer-backdrop" : ""}`} onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}><div ref={root} className={`modal ${wide ? "modal-wide" : ""} ${side ? "drawer" : ""}`} role="dialog" aria-modal="true" aria-labelledby={id}><div className="modal-head"><div><h2 id={id}>{title}</h2>{subtitle && <p>{subtitle}</p>}</div><button className="icon-button" aria-label="Закрыть окно" onClick={onClose}><X size={20}/></button></div>{children}</div></div>;
}
export const formatNumber = (value: number) => new Intl.NumberFormat("ru-RU").format(value);
export const formatTime = (date: string) => new Date(date).toLocaleTimeString("ru-RU", { timeZone: "UTC", hour: "2-digit", minute: "2-digit", second: "2-digit" });
export const formatDate = (date: string) => new Date(date).toLocaleString("ru-RU", { timeZone: "UTC", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
