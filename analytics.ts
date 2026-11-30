/** Тонкая обёртка над Яндекс.Метрикой. Счётчик подключён в index.html. */
const COUNTER_ID = 114791794;

type Params = Record<string, string | number | boolean | null | undefined>;

declare global {
  interface Window {
    ym?: (id: number, method: string, ...args: unknown[]) => void;
  }
}

const ATTEMPT_KEY = 'mosquito-trap-attempts';

/** Сквозной номер попытки игрока (хранится в localStorage). */
export function nextAttempt(): number {
  try {
    const n = Number(localStorage.getItem(ATTEMPT_KEY) ?? 0) + 1;
    localStorage.setItem(ATTEMPT_KEY, String(n));
    return n;
  } catch {
    return 0;
  }
}

/** Отправляет цель в Метрику. Не падает, если счётчик заблокирован блокировщиком. */
export function track(event: string, params: Params = {}): void {
  try {
    window.ym?.(COUNTER_ID, 'reachGoal', event, params);
  } catch {
    /* аналитика не должна ломать игру */
  }
}
