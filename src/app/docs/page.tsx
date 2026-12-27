import type { Metadata } from "next";
import Link from "next/link";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isValidElement, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { ArrowLeft, ArrowRight, ArrowUp, BookOpen, ChevronDown, ChevronRight, Download, FileText, FolderTree, Server, ShieldCheck } from "lucide-react";
import { Brand } from "@/components/ui";
import DocsCodeBlock from "@/components/docs-code-block";
import { documentationSections, headingId, type DocumentationSection } from "@/lib/documentation";
import styles from "./docs.module.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Документация проекта — Logpulse",
  description: "Структура Logpulse, назначение файлов, настройка VPS, правила алертов, база данных и безопасное внесение изменений.",
};

function textContent(value: ReactNode): string {
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map(textContent).join("");
  if (isValidElement<{ children?: ReactNode }>(value)) return textContent(value.props.children);
  return "";
}
function Contents({ sections }: { sections: DocumentationSection[] }) {
  return <ol className={styles.contentsList}>{sections.map((section, index) => <li key={section.id}><a href={`#${section.id}`}><span>{String(index + 1).padStart(2, "0")}</span>{section.title.replace(/^\d+\.\s*/, "")}</a></li>)}</ol>;
}

export default async function DocumentationPage() {
  const markdown = await readFile(join(process.cwd(), "public", "project-guide.md"), "utf8");
  const sections = documentationSections(markdown);
  const body = markdown.replace(/^#\s+[^\n]+\n+/, "");
  return <div className={styles.shell} id="docs-top"><header className={styles.header}><div className={styles.headerInner}><Link href="/" prefetch={false} aria-label="Logpulse — вернуться в панель" className={styles.brandLink}><Brand/></Link><div className={styles.breadcrumb}><span>База знаний</span><ChevronRight size={13}/><strong>Документация</strong></div><div className={styles.headerActions}><Link href="/#overview" prefetch={false} className={styles.backLink} aria-label="Вернуться в панель"><ArrowLeft size={14}/><span>В панель</span></Link><a href="/project-guide.md" download className="button primary" aria-label="Скачать полный справочник"><Download size={14}/><span>Скачать .md</span></a></div></div></header>
    <main className={styles.layout}><aside className={styles.sidebar}><div className={styles.contentsHeading}><BookOpen size={15}/><span>В ЭТОМ РУКОВОДСТВЕ</span></div><nav aria-label="Содержание руководства"><Contents sections={sections}/></nav><div className={styles.sidebarNote}><ShieldCheck size={17}/><p>Сначала резервная копия.<br/>Потом — уверенные изменения.</p></div><a className={styles.installLink} href="/self-hosting.md" download><Server size={15}/><span>Инструкция по установке</span><ArrowRight size={13}/></a></aside>
      <div className={styles.mainColumn}><section className={styles.hero}><div className={styles.eyebrow}><span/>РУКОВОДСТВО ВЛАДЕЛЬЦА</div><h1>Документация проекта</h1><p>От первого запуска до собственных доработок.<br className={styles.desktopBreak}/> Все файлы, связи и настройки — в одном месте.</p><div className={styles.heroTags}><span><BookOpen size={13}/>{sections.length} разделов</span><span><FolderTree size={13}/>Карта исходников</span><span><Server size={13}/>VPS · Docker · PostgreSQL</span></div></section>
        <div className={styles.quickStart}><span className={styles.quickStartIcon}><FolderTree size={21}/></span><div><strong>Нужно быстро найти, где что менять?</strong><p>Начните с карты изменений: файлы, настройки и действия после правки.</p></div><a href="#12-что-изменить-и-в-каком-файле">Открыть карту<ArrowRight size={14}/></a></div>
        <details className={styles.mobileContents}><summary><span><BookOpen size={16}/>Содержание · {sections.length} разделов</span><ChevronDown size={15}/></summary><nav aria-label="Мобильное содержание руководства"><Contents sections={sections}/></nav></details>
        <article className={styles.prose} aria-label="Подробный справочник проекта"><ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml components={{
          h2: ({ children }) => <h2 id={headingId(textContent(children))}>{children}</h2>,
          pre: ({ children }) => <DocsCodeBlock>{children}</DocsCodeBlock>,
          table: ({ children }) => <div className={styles.tableScroll}><table>{children}</table></div>,
          a: ({ href, children }) => <a href={href} {...(href?.startsWith("https://") ? { target: "_blank", rel: "noopener noreferrer" } : {})}>{children}</a>,
        }}>{body}</ReactMarkdown></article>
        <footer className={styles.footer}><div><FileText size={17}/><span>Источник справочника<strong>public/project-guide.md</strong></span></div><a href="#docs-top">К началу<ArrowUp size={14}/></a></footer>
      </div>
    </main></div>;
}
