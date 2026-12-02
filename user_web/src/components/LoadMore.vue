<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { t } from "../i18n";

const props = defineProps<{
  loading: boolean;
  hasMore: boolean;
  shown: number;
  total?: number | null;
}>();
const emit = defineEmits<{ more: [] }>();
const root = ref<HTMLElement | null>(null);
let observer: IntersectionObserver | null = null;
let visible = false;

function maybeLoad() {
  if (visible && props.hasMore && !props.loading) emit("more");
}

// 滚动到接近底部时自动加载；按钮保留给不支持 IntersectionObserver 的环境和键盘用户。
onMounted(() => {
  if (typeof IntersectionObserver === "undefined" || !root.value) return;
  observer = new IntersectionObserver(
    (entries) => {
      visible = entries.some((entry) => entry.isIntersecting);
      maybeLoad();
    },
    { rootMargin: "0px 0px 600px 0px" },
  );
  observer.observe(root.value);
});
// 一页加载完后底部仍在视口内（内容较短）时继续加载。
watch(
  () => props.loading,
  (loading) => {
    if (!loading) maybeLoad();
  },
);
onBeforeUnmount(() => observer?.disconnect());
</script>

<template>
  <div ref="root" class="load-more">
    <button v-if="hasMore" type="button" :disabled="loading" @click="emit('more')">
      {{ loading ? t("more.loading") : t("more.button") }}
    </button>
    <!-- 短列表一眼就能看完，不需要"已全部加载"的提示。 -->
    <span v-else-if="shown > 10">{{ t("more.done") }}</span>
    <small v-if="total != null && hasMore">{{ t("more.shown", { shown, total }) }}</small>
  </div>
</template>
