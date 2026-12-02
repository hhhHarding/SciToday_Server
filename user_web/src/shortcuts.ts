import { ref } from "vue";

/** 键盘快捷键帮助面板是否打开（全局共享，AppShell 和详情页都能打开）。 */
export const shortcutHelpOpen = ref(false);

/** 正在输入（输入框、文本域、下拉框、可编辑内容）时不响应单键快捷键。 */
export function isTypingTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element || typeof element.closest !== "function") return false;
  if (element.isContentEditable) return true;
  return Boolean(element.closest("input, textarea, select, [contenteditable='true']"));
}

/**
 * 归一化单键快捷键：带 Ctrl/⌘/Alt、正在输入、输入法组合中时返回 null。
 * 字母统一小写；保留 "?"、"/"、"Escape"、方向键、数字等原样。
 */
export function shortcutKey(event: KeyboardEvent): string | null {
  if (event.defaultPrevented || event.isComposing) return null;
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  if (isTypingTarget(event.target)) return null;
  return event.key.length === 1 ? event.key.toLowerCase() : event.key;
}

const CARD = ".digest-card";

function visibleCards(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(CARD)).filter(
    (card) => card.offsetParent !== null,
  );
}

function focusCard(card: HTMLElement | undefined) {
  const target = card?.querySelector<HTMLElement>(".card-main");
  if (!target) return;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: "nearest" });
}

/** 当前有焦点的卡片；没有时为 null。 */
export function focusedCard(): HTMLElement | null {
  const active = document.activeElement as HTMLElement | null;
  return active?.closest<HTMLElement>(CARD) ?? null;
}

/** j/k：在页面上可见的文章卡片之间移动焦点。没有选中时从视口内第一张开始。 */
export function moveCardFocus(step: 1 | -1): void {
  const cards = visibleCards();
  if (!cards.length) return;
  const current = focusedCard();
  let index = current ? cards.indexOf(current) : -1;
  if (index < 0) {
    const firstInView = cards.findIndex((card) => card.getBoundingClientRect().bottom > 80);
    index = firstInView < 0 ? 0 : firstInView;
    focusCard(cards[index]);
    return;
  }
  focusCard(cards[Math.min(cards.length - 1, Math.max(0, index + step))]);
}

/**
 * 对选中卡片执行操作（点击带 data-action 的按钮）。操作可能让卡片从列表移除，
 * 这时把焦点交给原位置上的下一张卡片，方便连续处理。
 */
export function triggerCardAction(action: string): boolean {
  const card = focusedCard();
  const button = card?.querySelector<HTMLElement>(`[data-action="${action}"]`);
  if (!card || !button) return false;
  const cards = visibleCards();
  const index = cards.indexOf(card);
  button.click();
  window.setTimeout(() => {
    if (card.isConnected) {
      focusCard(card);
      return;
    }
    const remaining = visibleCards();
    focusCard(remaining[Math.min(index, remaining.length - 1)]);
  }, 0);
  return true;
}

export function openFocusedCard(): boolean {
  const main = focusedCard()?.querySelector<HTMLElement>(".card-main");
  if (!main) return false;
  main.click();
  return true;
}
