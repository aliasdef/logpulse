"use client";
import { Children, isValidElement, useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Copy, Terminal } from "lucide-react";
import { copyText } from "@/lib/client";
import styles from "@/app/docs/docs.module.css";

export default function DocsCodeBlock({ children }: { children: ReactNode }) {
  const block = useRef<HTMLPreElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const code = Children.toArray(children).find(child => isValidElement(child));
  const language = isValidElement<{ className?: string }>(code) ? code.props.className?.replace("language-", "") || "text" : "text";
  async function copy() {
    try { await copyText(block.current?.textContent || ""); setStatus("copied"); }
    catch { setStatus("failed"); }
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setStatus("idle"), 2200);
  }
  return <div className={styles.codeBlock}><div className={styles.codeHeader}><span><Terminal size={13}/>{language === "bash" ? "Терминал" : language === "text" ? "Схема / текст" : language}</span><button type="button" onClick={copy} aria-label="Скопировать фрагмент" className={status === "copied" ? styles.copied : undefined}>{status === "copied" ? <Check size={13}/> : <Copy size={13}/>}<span aria-live="polite">{status === "copied" ? "Скопировано" : status === "failed" ? "Не удалось скопировать" : "Скопировать"}</span></button></div><pre ref={block}>{children}</pre></div>;
}
