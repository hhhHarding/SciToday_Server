<script setup lang="ts">
import type { FeedToast } from "../composables/useDigestFeed";
import { t } from "../i18n";
import type { TaskProgress } from "../types";

defineProps<{
  error?: string;
  toast?: FeedToast | null;
  progress?: TaskProgress | null;
  progressLabel?: string;
  /** 增量检查到、尚未插入列表的新文章数。 */
  pendingCount?: number;
}>();
defineEmits<{ applyPending: [] }>();
</script>

<template>
  <div v-if="error" class="banner error-banner" role="alert">{{ error }}</div>
  <div v-if="progress" class="progress-card">
    <div>
      <strong>{{ progressLabel || t("state.taskRunning") }}</strong>
      <span>{{ progress.message }}</span>
    </div>
    <progress :max="Math.max(progress.total, 1)" :value="progress.current"></progress>
  </div>
  <!-- 吸顶提示：用户正在往下看时不直接插入新文章，避免内容跳动。 -->
  <button v-if="pendingCount" class="new-items-pill" type="button" @click="$emit('applyPending')">
    {{ t("state.newItems", { n: pendingCount }) }}
  </button>
  <!-- 固定在视口底部：列表滚到下方时也能看到提示和撤销按钮。 -->
  <div class="toast-region" aria-live="polite">
    <Transition name="toast">
      <div v-if="toast" class="toast" role="status">
        <span>{{ toast.message }}</span>
        <button v-if="toast.actionLabel" type="button" @click="toast.action?.()">
          {{ toast.actionLabel }}
        </button>
      </div>
    </Transition>
  </div>
</template>
