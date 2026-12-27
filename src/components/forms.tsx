"use client";
import { useState, type FormEvent } from "react";
import { Check, CheckCircle2, ChevronDown, Copy, Download, Eye, EyeOff, Info, LoaderCircle, Plus, Server, ShieldCheck, Terminal, Trash2 } from "lucide-react";
import { api, copyText, downloadText } from "@/lib/client";
import type { CollectorKind } from "@/lib/collection";
import type { RuleItem } from "@/lib/types";
import { Modal } from "./ui";

type Notice = (message: string, error?: boolean) => void;
export function AddServerModal({ onClose, onCreated, notify, kind = "logs" }: { onClose: () => void; onCreated: () => void; notify: Notice; kind?: CollectorKind }) {
  const [name, setName] = useState(""); const [host, setHost] = useState(""); const [environment, setEnvironment] = useState("production");
  const [profile, setProfile] = useState("operations");
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const [result, setResult] = useState<{ server: { name: string }; token: string } | null>(null);
  const [showToken, setShowToken] = useState(false);
  const wazuh = kind === "wazuh";
  const origin = typeof window !== "undefined" ? window.location.origin : "https://your-logpulse.example";
  const files = wazuh ? "/var/ossec/logs/alerts/alerts.json" : "/var/log/nginx/error.log";
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError("");
    try { const response = await api<{ server: { name: string }; token: string }>("/api/servers", "POST", { name, host, environment, kind, profile: wazuh ? "legacy" : profile }); setResult(response); onCreated(); }
    catch (err) { setError(err instanceof Error ? err.message : "Не удалось добавить подключение."); }
    finally { setBusy(false); }
  }
  const command = `curl -fsS '${origin}/agent.py' -o agent.py\nexport LOGPULSE_URL='${origin}'\nread -rsp 'Токен агента: ' LOGPULSE_TOKEN; export LOGPULSE_TOKEN\nexport LOGPULSE_MODE='${kind}'\nexport LOGPULSE_FILES='${files}'\npython3 agent.py`;
  async function copy(value: string) { try { await copyText(value); notify("Скопировано в буфер обмена"); } catch { notify("Не удалось скопировать текст", true); } }
  return <Modal title={result ? "Подключение создано" : wazuh ? "Подключить Wazuh Manager" : "Добавить сервер"} subtitle={result ? "Остался один шаг — запустите агент на нужном хосте." : wazuh ? "Читайте готовые JSON-алерты Wazuh 4.x, не меняя его правила." : "Операционные логи приложений — без дублирования security-потока."} onClose={onClose} wide={Boolean(result)}>
    {!result ? <form onSubmit={submit} className="modal-form"><div className="form-callout"><span className="callout-icon">{wazuh ? <ShieldCheck size={20}/> : <Server size={20}/>}</span><p><strong>{wazuh ? "Wazuh обнаруживает. Logpulse дополняет." : "Явный список файлов. Понятный отбор."}</strong><br/>{wazuh ? "Отдельный read-only коллектор рядом с alerts.json. Не нужен API-пароль Wazuh. Формат 5/WCS не поддерживается." : "Python 3.9+, без SSH-доступа из панели. Пути журналов задаются только на самом VPS."}</p></div>
      <label className="field-label">{wazuh ? "Название Manager" : "Название сервера"}<input required maxLength={60} autoComplete="off" placeholder={wazuh ? "Например, wazuh-manager-01" : "Например, production-01"} value={name} onChange={e => setName(e.target.value)}/></label>
      <label className="field-label">IP-адрес или домен<input required maxLength={200} placeholder={wazuh ? "192.0.2.10" : "192.0.2.12"} value={host} onChange={e => setHost(e.target.value)}/><small>Это подпись подключения. Панель не подключается к хосту напрямую.</small></label>
      <label className="field-label">Окружение<span className="form-select"><select value={environment} onChange={e => setEnvironment(e.target.value)}><option value="production">Production</option><option value="staging">Staging</option><option value="development">Development</option></select><ChevronDown size={15}/></span></label>
      {!wazuh && <label className="field-label">Профиль сбора<span className="form-select"><select value={profile} onChange={e => setProfile(e.target.value)}><option value="operations">Дополнение Wazuh: операционные WARN / ERROR</option><option value="legacy">Все уровни выбранных файлов</option></select><ChevronDown size={15}/></span><small>Профиль можно изменить в разделе «Сбор логов». По умолчанию auth, SSH и audit остаются в Wazuh.</small></label>}
      {wazuh && <div className="form-note"><Info size={15}/><span>Начальная политика: сохранять rule.level ≥ 7. Telegram выключен до отдельного включения; порог уведомлений — 12.</span></div>}
      {error && <div className="form-error" role="alert">{error}</div>}<div className="modal-footer"><button type="button" className="button secondary" onClick={onClose}>Отмена</button><button className="button primary" disabled={busy}>{busy ? <LoaderCircle size={16} className="spin"/> : <Plus size={16}/>} {wazuh ? "Подключить Manager" : "Добавить сервер"}</button></div>
    </form> : <div className="modal-form setup-content"><div className="setup-success"><CheckCircle2 size={23}/><div><strong>{result.server.name}</strong><span>Ожидает первого сигнала от коллектора</span></div><span className="tag">{wazuh ? "Wazuh 4.x" : "Логи"}</span></div>
      <div className="setup-step"><span className="step-number">1</span><div><h3>Сохраните токен подключения</h3><p>Он показывается только один раз. Это токен Logpulse, а не пароль Wazuh.</p></div></div>
      <div className="token-box"><input aria-label="Токен агента" readOnly type={showToken ? "text" : "password"} value={result.token}/><button className="icon-button" aria-label={showToken ? "Скрыть токен" : "Показать токен"} onClick={() => setShowToken(!showToken)}>{showToken ? <EyeOff size={16}/> : <Eye size={16}/>}</button><button className="icon-button" title="Скопировать токен" aria-label="Скопировать токен" onClick={() => copy(result.token)}><Copy size={16}/></button></div>
      <div className="setup-step"><span className="step-number">2</span><div><h3>{wazuh ? "Запустите коллектор на Wazuh Manager" : "Запустите агент на сервере"}</h3><p>Проверьте скачанный файл. Токен вставляется в скрытый запрос терминала. Для другого VPS укажите доступный с него HTTPS-адрес панели.</p></div></div>
      <div className="code-block"><div className="code-heading"><span><Terminal size={13}/>Bash · {wazuh ? "Wazuh Manager" : "ваш VPS"}</span><button onClick={() => copy(command)} aria-label="Скопировать команды"><Copy size={14}/></button></div><pre>{command}</pre></div>
      <div className="form-note"><Info size={15}/><span>{wazuh ? "Выдайте отдельному пользователю только чтение alerts.json. Не меняйте ruleset Wazuh. Для постоянного запуска используйте logpulse-wazuh.service." : "Добавьте нужные файлы приложения в LOGPULSE_FILES. Не включайте повторно auth.log, audit.log и syslog, если ими занимается Wazuh."}</span></div>
      <a className="text-link" href="/wazuh-integration.md" download>Инструкция по доступу, службе и политике сбора<Download size={13}/></a>
      <div className="modal-footer spread"><button className="button secondary" onClick={() => { downloadText(wazuh ? "wazuh.env" : "agent.env", `LOGPULSE_URL=${origin}\nLOGPULSE_TOKEN=${result.token}\nLOGPULSE_MODE=${kind}\nLOGPULSE_FILES=${files}\n`); notify("Конфигурация сохранена. Ограничьте права файла до 600."); }}><Download size={15}/>Сохранить конфигурацию</button><button className="button primary" onClick={onClose}><Check size={16}/>Готово</button></div>
    </div>}
  </Modal>;
}

export function RuleModal({ rule, onClose, onSaved, notify }: { rule?: RuleItem; onClose: () => void; onSaved: () => void; notify: Notice }) {
  const [name, setName] = useState(rule?.name || ""); const [description, setDescription] = useState(rule?.description || "");
  const [pattern, setPattern] = useState(rule?.pattern || ""); const [source, setSource] = useState(rule?.source || ""); const [level, setLevel] = useState(rule?.level || "ALL");
  const [threshold, setThreshold] = useState(rule?.threshold || 1); const [windowMinutes, setWindowMinutes] = useState(rule?.windowMinutes || 5); const [cooldownMinutes, setCooldownMinutes] = useState(rule?.cooldownMinutes || 15);
  const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [confirmDelete, setConfirmDelete] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError("");
    try { await api("/api/rules", rule ? "PATCH" : "POST", { id: rule?.id, name, description, pattern, source, level, threshold, windowMinutes, cooldownMinutes }); notify(rule ? "Правило обновлено" : "Новое правило активно"); onSaved(); onClose(); }
    catch (err) { setError(err instanceof Error ? err.message : "Не удалось сохранить правило."); } finally { setBusy(false); }
  }
  async function remove() { if (!confirmDelete) { setConfirmDelete(true); return; } setBusy(true); try { await api("/api/rules", "DELETE", { id: rule?.id }); notify("Правило удалено"); onSaved(); onClose(); } catch (err) { setError(err instanceof Error ? err.message : "Ошибка удаления"); } finally { setBusy(false); } }
  return <Modal title={rule ? "Настроить правило" : "Новое правило алерта"} subtitle="Правила для собственных логов. Алерты Wazuh маршрутизируются отдельно." onClose={onClose}><form onSubmit={submit} className="modal-form">
    <label className="field-label">Название<input required maxLength={100} placeholder="Например, ошибки авторизации" value={name} onChange={e => setName(e.target.value)}/></label>
    <label className="field-label">Описание <span className="optional">необязательно</span><input maxLength={250} placeholder="Что отслеживает это правило" value={description} onChange={e => setDescription(e.target.value)}/></label>
    <label className="field-label">Сообщение содержит<input className="mono-input" required maxLength={300} placeholder="Failed password" value={pattern} onChange={e => setPattern(e.target.value)}/><small>Поиск подстроки без учёта регистра, не регулярное выражение.</small></label>
    <div className="form-grid"><label className="field-label">Источник<input maxLength={80} placeholder="Любой источник" value={source} onChange={e => setSource(e.target.value)}/></label><label className="field-label">Уровень<span className="form-select"><select value={level} onChange={e => setLevel(e.target.value)}><option value="ALL">Все уровни</option><option>ERROR</option><option>WARN</option><option>INFO</option><option>DEBUG</option></select><ChevronDown size={14}/></span></label></div>
    <div className="form-grid three"><label className="field-label">Событий от<input type="number" required min={1} max={10000} value={threshold} onChange={e => setThreshold(Number(e.target.value))}/></label><label className="field-label">За период, мин<input type="number" required min={1} max={1440} value={windowMinutes} onChange={e => setWindowMinutes(Number(e.target.value))}/></label><label className="field-label">Пауза, мин<input type="number" required min={1} max={1440} value={cooldownMinutes} onChange={e => setCooldownMinutes(Number(e.target.value))}/></label></div>
    <div className="form-note"><ShieldCheck size={17}/><span>Правило проверяется отдельно на каждом сервере только после отбора логов. Оно не запускается повторно для готовых алертов Wazuh.</span></div>
    {error && <div className="form-error" role="alert">{error}</div>}<div className="modal-footer spread">{rule ? <button type="button" className={`button ${confirmDelete ? "danger" : "text-danger"}`} disabled={busy} onClick={remove}><Trash2 size={15}/>{confirmDelete ? "Точно удалить?" : "Удалить"}</button> : <button type="button" className="button secondary" onClick={onClose}>Отмена</button>}<button className="button primary" disabled={busy}>{busy ? <LoaderCircle size={16} className="spin"/> : <Check size={16}/>}Сохранить правило</button></div>
  </form></Modal>;
}
