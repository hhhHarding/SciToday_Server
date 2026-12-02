<script setup lang="ts">
import { computed } from "vue";
import { t } from "../i18n";
import type { Digest } from "../types";
import { displayTime, displayTitle, secondaryTitle } from "../utils";

const props = defineProps<{
  digest: Digest;
  /** 推荐页显示相关度/新颖度，说明推荐理由。 */
  showScores?: boolean;
}>();
const emit = defineEmits<{
  open: [digest: Digest];
  flags: [digest: Digest, patch: Partial<Digest>];
  remove: [digest: Digest];
}>();
const round = (value: number | null) => (value == null ? "" : Math.round(value));
const score = computed(() => round(props.digest.final_score));
const relevance = computed(() => round(props.digest.relevance_score));
const novelty = computed(() => round(props.digest.novelty_score));
const subtitle = computed(() => secondaryTitle(props.digest));
</script>

<template>
  <article class="digest-card" :class="{ unread: !digest.is_read }">
    <button class="card-main" type="button" @click="emit('open', digest)">
      <div class="card-heading">
        <span v-if="!digest.is_read" class="unread-dot" :aria-label="t('card.unread')"></span>
        <h3>{{ displayTitle(digest) }}</h3>
      </div>
      <p v-if="subtitle" class="card-subtitle">{{ subtitle }}</p>
      <div class="card-meta">
        <span>{{ displayTime(digest.timestamp) }}</span>
        <span v-if="digest.journal" class="card-journal">{{ digest.journal }}</span>
        <span v-if="digest.recommendation_type === 'ai'" class="badge blue">{{ t("card.aiPick") }}</span>
        <span v-if="digest.recommendation_type === 'explore'" class="badge green">{{ t("card.explore") }}</span>
        <span v-if="score !== ''" class="badge">{{ t("card.score", { n: score }) }}</span>
        <template v-if="showScores">
          <span v-if="relevance !== ''" class="badge" :title="t('card.relevanceHint')">{{ t("card.relevance", { n: relevance }) }}</span>
          <span v-if="novelty !== ''" class="badge" :title="t('card.noveltyHint')">{{ t("card.novelty", { n: novelty }) }}</span>
        </template>
      </div>
      <p class="card-preview">{{ digest.preview || digest.keywords || t("card.noPreview") }}</p>
    </button>
    <div class="card-actions">
      <button
        type="button"
        data-action="interested"
        :class="{ active: digest.interested }"
        :aria-pressed="digest.interested"
        @click="emit('flags', digest, { interested: !digest.interested })"
      >{{ t("card.interested") }}</button>
      <button
        type="button"
        data-action="favorite"
        :class="{ active: digest.favorite }"
        :aria-pressed="Boolean(digest.favorite)"
        @click="emit('flags', digest, { favorite: !digest.favorite })"
      >{{ digest.favorite ? t("card.favorited") : t("card.favorite") }}</button>
      <button
        type="button"
        data-action="disliked"
        :class="{ active: digest.disliked }"
        :aria-pressed="digest.disliked"
        @click="emit('flags', digest, { disliked: !digest.disliked })"
      >{{ t("card.dislike") }}</button>
      <button
        type="button"
        data-action="read"
        @click="emit('flags', digest, { is_read: !digest.is_read })"
      >{{ digest.is_read ? t("card.markUnread") : t("card.markRead") }}</button>
      <button class="danger-text card-delete" type="button" data-action="remove" @click="emit('remove', digest)">
        {{ t("common.delete") }}
      </button>
    </div>
  </article>
</template>
