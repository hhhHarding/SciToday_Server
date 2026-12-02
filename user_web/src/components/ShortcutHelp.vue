<script setup lang="ts">
import { nextTick, ref, watch } from "vue";
import { t, type MessageKey } from "../i18n";
import { shortcutHelpOpen } from "../shortcuts";

const dialog = ref<HTMLElement | null>(null);
const groups: Array<{ title: MessageKey; rows: Array<[string[], MessageKey]> }> = [
  {
    title: "shortcuts.list",
    rows: [
      [["J", "K"], "shortcuts.nextCard"],
      [["O", "Enter"], "shortcuts.openCard"],
      [["I"], "shortcuts.interested"],
      [["F"], "shortcuts.favorite"],
      [["D"], "shortcuts.dislike"],
      [["M"], "shortcuts.toggleRead"],
      [["/"], "shortcuts.search"],
    ],
  },
  {
    title: "shortcuts.detail",
    rows: [
      [["K", "J"], "shortcuts.prevNext"],
      [["←", "→"], "shortcuts.prevNext"],
      [["I"], "shortcuts.interested"],
      [["F"], "shortcuts.favorite"],
      [["D"], "shortcuts.dislike"],
      [["M"], "shortcuts.toggleRead"],
      [["O"], "shortcuts.openOriginal"],
      [["Esc"], "shortcuts.back"],
    ],
  },
  {
    title: "shortcuts.global",
    rows: [
      [["1", "2", "3", "4"], "shortcuts.sections"],
      [["?"], "shortcuts.help"],
    ],
  },
];

function close() {
  shortcutHelpOpen.value = false;
}

watch(shortcutHelpOpen, async (open) => {
  if (!open) return;
  await nextTick();
  dialog.value?.focus();
});
</script>

<template>
  <div v-if="shortcutHelpOpen" class="modal-backdrop" @click.self="close">
    <div
      ref="dialog"
      class="modal shortcut-help"
      role="dialog"
      aria-modal="true"
      :aria-label="t('shortcuts.title')"
      tabindex="-1"
      @keydown.esc.stop.prevent="close"
    >
      <header>
        <h2>{{ t("shortcuts.title") }}</h2>
        <button type="button" class="icon-button" :aria-label="t('common.close')" @click="close">✕</button>
      </header>
      <section v-for="group in groups" :key="group.title">
        <h3>{{ t(group.title) }}</h3>
        <dl>
          <div v-for="([keys, label], index) in group.rows" :key="index">
            <dt><kbd v-for="key in keys" :key="key">{{ key }}</kbd></dt>
            <dd>{{ t(label) }}</dd>
          </div>
        </dl>
      </section>
    </div>
  </div>
</template>
