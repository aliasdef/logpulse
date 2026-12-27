import { getSettings } from "./data";

export async function sendTelegram(text: string): Promise<{ ok: boolean; skipped?: boolean; error?: string }> {
  const settings = await getSettings();
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0") return { ok: false, skipped: true, error: "Отправка закрыта: проверка TLS-сертификатов не должна быть отключена." };
  if (!token || !settings.chatId || !settings.enabled) return { ok: false, skipped: true, error: !token ? "Добавьте TELEGRAM_BOT_TOKEN в окружение сервера и перезапустите приложение." : !settings.chatId ? "Укажите Chat ID в настройках Telegram." : "Уведомления Telegram выключены." };
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: settings.chatId, text: text.slice(0, 4000), link_preview_options: { is_disabled: true }, protect_content: true }),
      signal: AbortSignal.timeout(10_000), cache: "no-store", redirect: "error",
    });
    const result = await response.json();
    if (!response.ok || !result.ok) return { ok: false, error: `Telegram: ${String(result.description || "не удалось доставить сообщение").replaceAll(token, "[скрыто]").slice(0, 250)}` };
    return { ok: true };
  } catch { return { ok: false, error: "Telegram недоступен или не ответил за 10 секунд. Попробуйте позже." }; }
}
