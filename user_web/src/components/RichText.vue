<script lang="ts">
import { computed, defineComponent, h, type VNodeChild } from "vue";
import { parseBlocks, type Block, type Inline } from "../richText";

/** 把 richText.ts 的节点渲染成 DOM（不用 v-html，内容中的 HTML 一律按文本显示）。 */
function renderInline(nodes: Inline[]): VNodeChild[] {
  return nodes.map((node) => {
    switch (node.type) {
      case "text":
        return node.text;
      case "strong":
        return h("strong", renderInline(node.children));
      case "em":
        return h("em", renderInline(node.children));
      case "code":
        return h("code", node.text);
      case "link":
        return h(
          "a",
          { href: node.href, target: "_blank", rel: "noopener noreferrer" },
          renderInline(node.children),
        );
    }
  });
}

function renderLines(lines: Inline[][]): VNodeChild[] {
  const out: VNodeChild[] = [];
  lines.forEach((line, index) => {
    if (index) out.push(h("br"));
    out.push(...renderInline(line));
  });
  return out;
}

function renderBlock(block: Block): VNodeChild {
  switch (block.type) {
    case "heading":
      // 正文里的标题统一降到 h3–h6，避免和页面标题层级冲突。
      return h(`h${Math.min(6, Math.max(3, block.level + 2))}`, renderInline(block.children));
    case "paragraph":
      return h("p", renderLines(block.lines));
    case "list":
      return h(
        block.ordered ? "ol" : "ul",
        block.ordered && block.start !== 1 ? { start: block.start } : {},
        block.items.map((item) => h("li", renderInline(item))),
      );
    case "quote":
      return h("blockquote", renderLines(block.lines));
    case "code":
      return h("pre", h("code", block.text));
    case "rule":
      return h("hr");
  }
}

export default defineComponent({
  name: "RichText",
  props: {
    text: { type: String, required: true },
    tag: { type: String, default: "div" },
  },
  setup(props) {
    const blocks = computed(() => parseBlocks(props.text));
    return () => h(props.tag, { class: "rich-text" }, blocks.value.map(renderBlock));
  },
});
</script>
