export interface DocumentationSection {
  id: string;
  title: string;
}

export function headingId(title: string): string {
  return title.toLowerCase().replace(/[`*_]/g, "").replace(/[^a-z0-9а-яё\s-]/g, "").trim().replace(/\s+/g, "-").replace(/-+/g, "-");
}

export function documentationSections(markdown: string): DocumentationSection[] {
  const sections: DocumentationSection[] = [];
  let inFence = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (line.trimStart().startsWith("```")) { inFence = !inFence; continue; }
    if (inFence) continue;
    const match = /^##\s+(.+?)\s*$/.exec(line);
    if (match) sections.push({ id: headingId(match[1]), title: match[1] });
  }
  return sections;
}
