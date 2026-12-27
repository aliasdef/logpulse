"use client";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ArrowRight, Bell, BookOpen, Check, ChevronDown, ChevronRight, CircleHelp, Download, Grid2X2, Layers3, Menu, MoreHorizontal, Plus, Server, Settings2, ShieldCheck, SlidersHorizontal, Sparkles, TextAlignStart, TriangleAlert, Waypoints, WifiOff, X } from "lucide-react";
import type { AlertItem, DashboardData, LogEntry, Range, RuleItem, ServerItem, SettingsData, View } from "@/lib/types";
import { api, csvCell, downloadText } from "@/lib/client";
import { Brand, formatNumber, formatTime, PeriodSelect, StatusDot, TelegramIcon } from "./ui";
import ActivityChart from "./activity-chart";
import { LogsTable, Metrics, TelegramCard } from "./monitoring";
import { AddServerModal, RuleModal } from "./forms";
import { RulesView, ServersView, SettingsView, TelegramView } from "./screens";
import { AlertsDrawer, HelpModal, LogDetail, ServerDetail } from "./overlays";
import { CollectionView, WazuhView, WazuhOverview, WazuhMark } from "./collection-view";

type Filters = { range: Range; server: string; level: string; q: string; page: number; demo: "auto" | "1" | "0" };
const viewMeta: Record<View, { title: string; description: string }> = {
  overview: { title: "Обзор", description: "Ваши серверы под присмотром. Каждое событие на виду." },
  logs: { title: "Поток логов", description: "Находите ответы в событиях, а не в бесконечных строках." },
  rules: { title: "Правила алертов", description: "Нужные сигналы. В нужный момент. Прямо в Telegram." },
  servers: { title: "Серверы", description: "Вся ваша инфраструктура — в одном пространстве." },
  telegram: { title: "Telegram", description: "Будьте в курсе, даже когда терминал закрыт." },
  settings: { title: "Настройки", description: "Настройте пространство под себя и свои серверы." },
  collection: { title: "Правила сбора", description: "Собирайте только нужное. Условия отбора — до записи и уведомлений." },
  wazuh: { title: "Wazuh + Logpulse", description: "Wazuh обнаруживает. Logpulse отбирает, показывает и доставляет." },
};

function subscribeView(listener: () => void) {
  window.addEventListener("hashchange", listener);
  window.addEventListener("popstate", listener);
  return () => { window.removeEventListener("hashchange", listener); window.removeEventListener("popstate", listener); };
}
function currentView(): View {
  const value = typeof window === "undefined" ? "overview" : window.location.hash.slice(1);
  return Object.prototype.hasOwnProperty.call(viewMeta, value) ? value as View : "overview";
}
function initialDemo(): Filters["demo"] {
  if (typeof window === "undefined") return "auto";
  try { const value = localStorage.getItem("logpulse:demo"); return value === "1" || value === "0" ? value : "auto"; } catch { return "auto"; }
}

export default function Dashboard({ initialData }: { initialData: DashboardData }) {
  const [data, setData] = useState(initialData); const view = useSyncExternalStore(subscribeView, currentView, () => "overview" as View);
  const [filters, setFilters] = useState<Filters>(() => ({ range: "24h", server: "all", level: "all", q: "", page: 1, demo: initialDemo() }));
  const [search, setSearch] = useState(""); const searchRef = useRef<HTMLInputElement>(null);
  const [live, setLive] = useState(true); const [fetching, setFetching] = useState(false); const [loadError, setLoadError] = useState("");
  const [showAdd, setShowAdd] = useState(false); const [addKind, setAddKind] = useState<"logs" | "wazuh">("logs"); const [ruleModal, setRuleModal] = useState<RuleItem | null | undefined>(undefined);
  const [logDetail, setLogDetail] = useState<LogEntry | null>(null); const [serverDetail, setServerDetail] = useState<ServerItem | null>(null);
  const [showAlerts, setShowAlerts] = useState(false); const [showHelp, setShowHelp] = useState(false);
  const [workspaceMenu, setWorkspaceMenu] = useState(false); const [mobileMenu, setMobileMenu] = useState(false); const [demoPopover, setDemoPopover] = useState(false);
  const [busyRule, setBusyRule] = useState(""); const [testing, setTesting] = useState(false); const [demoRead, setDemoRead] = useState<Set<string>>(new Set());
  const [toast, setToast] = useState<{ message: string; error: boolean; id: number } | null>(null);
  const requestNumber = useRef(0);
  const notify = useCallback((message: string, error = false) => setToast({ message, error, id: Date.now() }), []);
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => setToast(null), 5000); return () => clearTimeout(timer); }, [toast]);
  const navigate = useCallback((next: View) => { setMobileMenu(false); setWorkspaceMenu(false); setDemoPopover(false); setFilters(f => ({ ...f, page: 1 })); window.location.hash = next; window.scrollTo({ top: 0, behavior: "instant" }); }, []);
  const refresh = useCallback(async () => {
    const sequence = ++requestNumber.current;
    const params = new URLSearchParams({ range: filters.range, server: filters.server, level: filters.level, q: filters.q, page: String(filters.page), limit: view === "logs" ? "12" : "6" });
    if (filters.demo !== "auto") params.set("demo", filters.demo);
    if (view === "wazuh" || view === "collection") { params.set("demo", "0"); params.set("server", "all"); params.set("level", "all"); params.set("q", ""); if (view === "wazuh") params.set("origin", "wazuh"); }
    try { const result = await api<DashboardData>(`/api/dashboard?${params}`); if (sequence === requestNumber.current) { setData(result); setLoadError(""); } }
    catch (error) { if (sequence === requestNumber.current) setLoadError(error instanceof Error ? error.message : "Нет связи с сервером."); }
    finally { if (sequence === requestNumber.current) setFetching(false); }
  }, [filters, view]);
  useEffect(() => { const scheduled = setTimeout(() => { void refresh(); }, 0); return () => clearTimeout(scheduled); }, [refresh]);
  useEffect(() => { if (!live) return; const timer = setInterval(() => { if (!document.hidden) void refresh(); }, 10_000); return () => clearInterval(timer); }, [live, refresh]);
  useEffect(() => { const timer = setTimeout(() => setFilters(f => f.q === search ? f : { ...f, q: search, page: 1 }), 250); return () => clearTimeout(timer); }, [search]);
  useEffect(() => {
    function shortcut(e: KeyboardEvent) { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); if (view !== "logs" && view !== "overview") navigate("logs"); setTimeout(() => searchRef.current?.focus(), 50); } }
    window.addEventListener("keydown", shortcut); return () => window.removeEventListener("keydown", shortcut);
  }, [navigate, view]);
  const displayData = useMemo(() => !data.demo ? data : { ...data, alerts: data.alerts.map(a => ({ ...a, acknowledged: a.acknowledged || demoRead.has(a.id) })) }, [data, demoRead]);
  const unread = displayData.alerts.filter(a => !a.acknowledged).length;
  const activeRules = data.rules.filter(r => r.enabled).length;
  const systemOkay = data.stats.totalServers > 0 && data.stats.online === data.stats.totalServers;
  function updateFilter(key: keyof Filters, value: string | number) { setFilters(f => ({ ...f, [key]: value, ...(key !== "page" ? { page: 1 } : {}) })); }
  function resetFilters() { setSearch(""); setFilters(f => ({ ...f, server: "all", level: "all", q: "", page: 1 })); }
  function serverLogs(id: string) { setSearch(""); const real = !id.startsWith("demo-"); setFilters(f => ({ ...f, server: id, level: "all", q: "", page: 1, ...(real ? { demo: "0" as const } : {}) })); if (real) { try { localStorage.setItem("logpulse:demo", "0"); } catch {} } navigate("logs"); }
  function toggleDemo() { const mode = data.demo ? "0" : "1"; setFilters(f => ({ ...f, demo: mode, server: "all", level: "all", q: "", page: 1 })); setSearch(""); setWorkspaceMenu(false); setDemoPopover(false); try { localStorage.setItem("logpulse:demo", mode); } catch {} notify(mode === "1" ? "Открыт демонстрационный workspace" : "Показаны данные ваших серверов"); }
  function serverCreated() { setFilters(f => ({ ...f, demo: "0", server: "all", level: "all", q: "", page: 1 })); setSearch(""); try { localStorage.setItem("logpulse:demo", "0"); } catch {} notify("Подключение создано. Осталось запустить коллектор."); }
  async function toggleRule(rule: RuleItem) { setBusyRule(rule.id); try { await api("/api/rules", "PATCH", { id: rule.id, enabled: !rule.enabled }); await refresh(); notify(rule.enabled ? "Правило приостановлено" : "Правило включено"); } catch (e) { notify(e instanceof Error ? e.message : "Ошибка сохранения", true); } finally { setBusyRule(""); } }
  async function saveSettings(value: Partial<SettingsData>) { try { await api("/api/settings", "PATCH", value); await refresh(); notify("Настройки сохранены"); return true; } catch (e) { notify(e instanceof Error ? e.message : "Ошибка сохранения", true); return false; } }
  async function testTelegram() {
    if (!data.settings.botConfigured || !data.settings.chatId || !data.settings.enabled) { navigate("telegram"); notify("Подключите бота, сохраните Chat ID и включите уведомления."); return; }
    setTesting(true); try { await api("/api/telegram/test", "POST"); notify("Тестовый алерт доставлен в Telegram"); } catch (e) { notify(e instanceof Error ? e.message : "Ошибка отправки", true); } finally { setTesting(false); }
  }
  async function acknowledge(id?: string) { if (data.demo) { setDemoRead(previous => new Set([...previous, ...(id ? [id] : data.alerts.map(a => a.id))])); notify("Уведомления отмечены прочитанными"); return; } try { await api("/api/alerts", "PATCH", id ? { id } : { all: true }); await refresh(); notify("Уведомления отмечены прочитанными"); } catch (e) { notify(e instanceof Error ? e.message : "Ошибка обновления", true); } }
  function openAlert(alert: AlertItem) { setShowAlerts(false); serverLogs(alert.serverId); const rule = data.rules.find(r => r.id === alert.ruleId); if (rule && !data.demo) setSearch(rule.pattern); }
  async function deleteServer(server: ServerItem) { try { await api("/api/servers", "DELETE", { id: server.id }); setFilters(f => ({ ...f, server: "all", page: 1, demo: "0" })); notify("Сервер удалён. Токен агента отозван."); return true; } catch (e) { notify(e instanceof Error ? e.message : "Ошибка удаления", true); return false; } }
  function exportLogs() { const rows = [["timestamp_utc", "level", "server", "source", "message"], ...data.logs.map(l => [l.timestamp, l.level, l.serverName, l.source, l.message])]; downloadText(`logpulse-${new Date().toISOString().slice(0, 10)}.csv`, "\uFEFF" + rows.map(row => row.map(csvCell).join(",")).join("\r\n"), "text/csv;charset=utf-8"); notify(`Экспортировано ${data.logs.length} событий текущей страницы`); }
  function openWazuhAdd() { setAddKind("wazuh"); setShowAdd(true); }
  const table = <LogsTable data={data} search={search} onSearch={setSearch} searchRef={searchRef} server={filters.server} level={filters.level} onServer={v => updateFilter("server", v)} onLevel={v => updateFilter("level", v)} onPage={v => updateFilter("page", v)} onOpen={setLogDetail} live={live} onLive={() => setLive(!live)} onRefresh={() => { setFetching(true); void refresh(); }} fetching={fetching} full={view === "logs"} onAll={() => navigate("logs")} onReset={resetFilters}/>;
  return <div className="app-shell">
    {mobileMenu && <button className="sidebar-overlay" aria-label="Закрыть меню" onClick={() => setMobileMenu(false)}/>}
    <aside className={`sidebar ${mobileMenu ? "mobile-open" : ""}`}><button className="brand-link" aria-label="Logpulse — обзор" onClick={() => navigate("overview")}><Brand/></button><div className="workspace-switcher-wrap"><button className={`workspace-switcher ${workspaceMenu ? "open" : ""}`} onClick={() => setWorkspaceMenu(!workspaceMenu)} aria-expanded={workspaceMenu}><span className="workspace-icon"><Layers3 size={17}/></span><span><strong>Мой workspace</strong><small>Личное пространство</small></span><ChevronDown size={13}/></button>{workspaceMenu && <div className="workspace-menu"><span>РАБОЧЕЕ ПРОСТРАНСТВО</span><button onClick={() => { setWorkspaceMenu(false); navigate("overview"); }}><Layers3 size={15}/>Мой workspace<Check size={14}/></button><button onClick={toggleDemo}><Sparkles size={15}/>{data.demo ? "Реальные данные" : "Демо-данные"}</button><button onClick={() => navigate("settings")}><Settings2 size={15}/>Настройки пространства</button></div>}</div>
      <nav className="sidebar-navigation" aria-label="Основная навигация"><div className="nav-section-label">МОНИТОРИНГ</div><button className={`nav-item ${view === "overview" ? "active" : ""}`} onClick={() => navigate("overview")}><Grid2X2 size={18}/><span>Обзор</span></button><button className={`nav-item ${view === "logs" ? "active" : ""}`} onClick={() => navigate("logs")}><TextAlignStart size={18}/><span>Поток логов</span><span className="nav-live-dot"/></button><button className={`nav-item ${view === "rules" ? "active" : ""}`} onClick={() => navigate("rules")}><Waypoints size={18}/><span>Правила алертов</span><span className="nav-count">{data.rules.length}</span></button><button className={`nav-item ${view === "servers" ? "active" : ""}`} onClick={() => navigate("servers")}><Server size={18}/><span>Серверы</span><span className="nav-count">{data.servers.length}</span></button><button className={`nav-item ${view === "collection" ? "active" : ""}`} onClick={() => navigate("collection")}><SlidersHorizontal size={18}/><span>Сбор логов</span></button><div className="nav-section-label integrations-label">ИНТЕГРАЦИИ</div><button className={`nav-item ${view === "wazuh" ? "active" : ""}`} onClick={() => navigate("wazuh")}><WazuhMark size={18}/><span>Wazuh</span><span className="nav-count">{data.demo ? "4.x" : data.servers.filter(s => s.kind === "wazuh").length}</span></button><button className={`nav-item ${view === "telegram" ? "active" : ""}`} onClick={() => navigate("telegram")}><TelegramIcon size={18}/><span>Telegram</span><StatusDot color={data.settings.botConfigured && data.settings.chatId && data.settings.enabled ? "green" : "gray"}/></button></nav>
      <div className="sidebar-bottom"><div className="peace-card"><span className="peace-icon"><Sparkles size={19} strokeWidth={1.5}/></span><h3>Всё под контролем</h3><p>Логи работают.<br/>Вы — занимаетесь важным.</p><button onClick={() => setShowHelp(true)}>Как это работает<ArrowRight size={13}/></button><div className="peace-orbit orbit-one"/><div className="peace-orbit orbit-two"/></div><button className={`nav-item settings-nav ${view === "settings" ? "active" : ""}`} onClick={() => navigate("settings")}><Settings2 size={18}/><span>Настройки</span></button><button className="sidebar-profile" onClick={() => navigate("settings")}><span className="avatar sidebar-avatar">А</span><span><strong>Администратор</strong><small>Личный аккаунт</small></span><MoreHorizontal size={17}/></button></div>
    </aside>
    <div className="main-wrapper"><header className="topbar"><div className="breadcrumb"><button className="icon-button mobile-menu-button" aria-label="Открыть меню" onClick={() => setMobileMenu(!mobileMenu)}><Menu size={20}/></button><span className="breadcrumb-workspace">Workspace</span><ChevronRight size={13}/><strong>{viewMeta[view].title}</strong>{data.demo && <div className="demo-popover-wrap"><button className="demo-indicator" onClick={() => setDemoPopover(!demoPopover)}><span/>Демо-данные</button>{demoPopover && <div className="demo-popover"><Sparkles size={20}/><strong>Знакомьтесь с Logpulse</strong><p>Вы видите пример инфраструктуры. Демо-события не отправляются в Telegram.</p><button className="button primary small" onClick={() => { setDemoPopover(false); setShowAdd(true); }}>Подключить свой VPS<ArrowRight size={13}/></button><button className="text-link" onClick={toggleDemo}>Выйти из демо-режима</button></div>}</div>}</div><div className="topbar-actions"><span className={`system-status ${systemOkay ? "" : "waiting"}`}><StatusDot color={systemOkay ? "green" : "yellow"}/>{systemOkay ? "Коллекторы на связи" : "Ожидание данных"}</span><span className="topbar-divider"/><button className="icon-button" title="Документация" aria-label="Документация" onClick={() => setShowHelp(true)}><CircleHelp size={18}/></button><button className="icon-button notification-bell" title="Уведомления" aria-label={`Уведомления, ${unread} непрочитанных`} onClick={() => setShowAlerts(true)}><Bell size={18}/>{unread > 0 && <i/>}</button><button className="avatar topbar-avatar" aria-label="Настройки аккаунта" onClick={() => navigate("settings")}>А</button></div></header>
      <main className="main-content"><div className="page-heading"><div><div className="page-title-line"><h1>{viewMeta[view].title}</h1>{view === "servers" && <span className="heading-count">{data.servers.length}</span>}{view === "rules" && <span className="heading-count">{data.rules.length}</span>}</div><p>{viewMeta[view].description}</p></div><div className="page-actions">{["overview", "logs", "servers"].includes(view) && <PeriodSelect value={filters.range} onChange={v => updateFilter("range", v)}/>} {view === "logs" ? <button className="button secondary" title="Экспорт событий текущей страницы" onClick={exportLogs}><Download size={15}/>Экспорт CSV</button> : view === "rules" ? <button className="button primary" onClick={() => setRuleModal(null)}><Plus size={17}/>Создать правило</button> : view === "wazuh" ? <><a className="button secondary" href="/wazuh-integration.md" download><BookOpen size={15}/>Инструкция</a><button className="button primary" onClick={openWazuhAdd}><Plus size={16}/>Подключить Manager</button></> : view === "collection" ? <button className="button primary" onClick={() => { setAddKind("logs"); setShowAdd(true); }}><Plus size={16}/>Добавить подключение</button> : ["overview", "servers"].includes(view) ? <button className="button primary" onClick={() => setShowAdd(true)}><Plus size={17}/>Добавить сервер</button> : <button className="button secondary" onClick={() => setShowHelp(true)}><BookOpen size={15}/>Инструкция</button>}</div></div>
        {loadError && <div className="connection-error" role="alert"><WifiOff size={17}/><span>{loadError}</span><button onClick={() => void refresh()}>Повторить</button></div>}
        {view === "overview" && <><WazuhOverview data={data} onOpen={() => navigate("wazuh")}/><Metrics data={data} onLogs={() => { resetFilters(); navigate("logs"); }} onErrors={() => { setSearch(""); setFilters(f => ({ ...f, q: "", level: "ERROR", server: "all", page: 1 })); navigate("logs"); }} onAlerts={() => setShowAlerts(true)} onServers={() => navigate("servers")}/><div className="dashboard-middle"><ActivityChart points={data.series} range={filters.range}/><TelegramCard data={data} onConfigure={() => navigate("telegram")} onTest={testTelegram} testing={testing}/></div>{table}<section className="infrastructure-strip panel"><div className="infrastructure-title"><Server size={16}/><strong>Ваши серверы</strong></div><div className="infrastructure-servers">{data.servers.slice(0, 3).map(s => <button key={s.id} onClick={() => { setServerDetail(s); }}><StatusDot color={s.online ? "green" : "yellow"}/>{s.name}<span>{s.environment}</span></button>)}{!data.servers.length && <button onClick={() => setShowAdd(true)}><Plus size={15}/>Подключить первый сервер</button>}</div><button className="icon-button" aria-label="Все серверы" onClick={() => navigate("servers")}><ArrowRight size={16}/></button></section></>}
        {view === "logs" && <><div className="log-summary"><span><span className="log-summary-dot lime"/>{formatNumber(data.stats.total)} событий</span><button onClick={() => updateFilter("level", "ERROR")}><span className="log-summary-dot red"/>{formatNumber(data.stats.errors)} ошибок</button><button onClick={() => updateFilter("level", "WARN")}><span className="log-summary-dot yellow"/>{formatNumber(data.stats.warnings)} предупреждений</button><span className="summary-right">Все временные метки в UTC</span></div>{table}</>}
        {view === "rules" && <RulesView data={data} onEdit={setRuleModal} onToggle={toggleRule} busyId={busyRule}/>}
        {view === "servers" && <ServersView data={data} onLogs={s => serverLogs(s.id)} onDetails={setServerDetail} onAdd={() => setShowAdd(true)}/>}
        {view === "wazuh" && <WazuhView data={data} onAdd={openWazuhAdd} onChanged={refresh} onLogs={serverLogs} notify={notify}/>}
        {view === "collection" && <CollectionView data={data} onAdd={() => { setAddKind("logs"); setShowAdd(true); }} onChanged={refresh} onLogs={serverLogs} notify={notify}/>}
        {view === "telegram" && <TelegramView key={`${data.settings.chatId}:${data.settings.enabled}`} data={displayData} onSave={saveSettings} onTest={testTelegram} testing={testing} onAck={acknowledge} onAlert={openAlert}/>}
        {view === "settings" && <SettingsView data={data} onSave={saveSettings} onDemo={toggleDemo} onHelp={() => setShowHelp(true)}/>}
        <footer className="page-footer"><span><ShieldCheck size={13}/>Ваши логи. Ваш сервер. Ваш контроль.</span><span><StatusDot color={loadError ? "yellow" : "green"}/>{data.demo ? "Демо-режим" : live ? "Синхронизировано" : "Поток приостановлен"}<i>·</i>{formatTime(data.now)} UTC{view === "rules" && <><i>·</i>{activeRules} активных правил</>}</span></footer>
      </main>
    </div>
    {showAdd && <AddServerModal kind={addKind} onClose={() => { setShowAdd(false); setAddKind("logs"); }} onCreated={serverCreated} notify={notify}/>}
    {ruleModal !== undefined && <RuleModal rule={ruleModal || undefined} onClose={() => setRuleModal(undefined)} onSaved={() => void refresh()} notify={notify}/>}
    {logDetail && <LogDetail log={logDetail} demo={data.demo} onClose={() => setLogDetail(null)} onServer={serverLogs} notify={notify}/>}
    {serverDetail && <ServerDetail server={serverDetail} demo={serverDetail.id.startsWith("demo-")} onClose={() => setServerDetail(null)} onLogs={() => serverLogs(serverDetail.id)} onDelete={() => deleteServer(serverDetail)} notify={notify}/>}
    {showAlerts && <AlertsDrawer alerts={displayData.alerts} demo={data.demo} onClose={() => setShowAlerts(false)} onAck={acknowledge} onOpen={openAlert} onTelegram={() => { setShowAlerts(false); navigate("telegram"); }}/>}
    {showHelp && <HelpModal onClose={() => setShowHelp(false)} onAdd={() => { setShowHelp(false); setShowAdd(true); }} onTelegram={() => { setShowHelp(false); navigate("telegram"); }}/>}
    {toast && <div className={`toast ${toast.error ? "error" : ""}`} role="status">{toast.error ? <TriangleAlert size={18}/> : <span className="toast-check"><Check size={14}/></span>}<span>{toast.message}</span><button className="icon-button" aria-label="Закрыть уведомление" onClick={() => setToast(null)}><X size={15}/></button></div>}
  </div>;
}
