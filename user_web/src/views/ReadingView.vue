<script setup lang="ts">
import { onMounted, ref } from "vue";
import DigestCard from "../components/DigestCard.vue";
import LoadMore from "../components/LoadMore.vue";
import PageState from "../components/PageState.vue";
import { useDigestFeed } from "../composables/useDigestFeed";
import { t } from "../i18n";
import { uploadPdf } from "../upload";

const feed = useDigestFeed("pdf");
const uploading = ref(false);
const uploadProgress = ref("");
const picker = ref<HTMLInputElement | null>(null);

async function upload(files: FileList | null) {
  if (!files?.length || uploading.value) return;
  uploading.value = true;
  let completed = 0;
  try {
    for (const file of Array.from(files)) {
      uploadProgress.value = t("reading.uploadingFile", { name: file.name, i: completed + 1, n: files.length });
      await uploadPdf(file);
      completed += 1;
    }
    feed.flash(t("reading.uploaded", { n: completed }));
    await feed.trigger();
  } catch (reason) {
    feed.error.value = reason instanceof Error ? reason.message : t("upload.failed");
  } finally {
    uploading.value = false;
    uploadProgress.value = "";
    if (picker.value) picker.value.value = "";
  }
}
onMounted(feed.start);
</script>

<template>
  <section class="page">
    <header class="page-header">
      <div><h1>{{ t("reading.title") }}</h1><p>{{ t("reading.subtitle", { n: feed.total.value ?? feed.timeline.value.length }) }}</p></div>
      <div class="header-actions">
        <input
          ref="picker"
          class="visually-hidden"
          type="file"
          tabindex="-1"
          aria-hidden="true"
          accept="application/pdf,.pdf"
          multiple
          @change="upload(($event.target as HTMLInputElement).files)"
        />
        <button type="button" :disabled="uploading" @click="picker?.click()">{{ t("reading.upload") }}</button>
        <button class="primary" type="button" :disabled="uploading" @click="feed.trigger">{{ t("reading.scan") }}</button>
      </div>
    </header>
    <div v-if="uploading" class="progress-card">
      <div><strong>{{ t("reading.uploadingTitle") }}</strong><span>{{ uploadProgress }}</span></div>
      <progress></progress>
    </div>
    <PageState
      :error="feed.error.value"
      :toast="feed.toast.value"
      :progress="feed.progress.value"
      :pending-count="feed.pending.value.length"
      :progress-label="t('feed.pdfProgress')"
      @apply-pending="feed.revealPending"
    />
    <div v-if="feed.loading.value" class="skeleton-list"><div v-for="i in 5" :key="i" class="skeleton-card"></div></div>
    <div v-else-if="!feed.timeline.value.length" class="empty-state"><strong>{{ t("reading.empty") }}</strong><span>{{ t("reading.emptyHint") }}</span></div>
    <template v-else>
      <div class="digest-list">
        <DigestCard
          v-for="digest in feed.timeline.value"
          :key="digest.filename"
          :digest="digest"
          @open="feed.open"
          @flags="feed.updateFlags"
          @remove="feed.remove"
        />
      </div>
      <LoadMore
        :loading="feed.loadingMore.value"
        :has-more="feed.hasMore.value"
        :shown="feed.timeline.value.length"
        :total="feed.total.value"
        @more="feed.loadMore"
      />
    </template>
  </section>
</template>
