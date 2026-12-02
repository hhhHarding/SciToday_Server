import json
import unittest
from unittest.mock import patch

import requests

import push
import tasks
from auth import UnsafeOutboundURLError


ABSTRACT = (
    "This study evaluates a reproducible method for extracting scientific "
    "article abstracts from publisher web pages."
)


class _Response:
    def __init__(self, html=b"", status=200, content_type="text/html; charset=utf-8"):
        self.status_code = status
        self.headers = {"Content-Type": content_type}
        self.url = "https://publisher.example/article/final"
        self.encoding = "utf-8"
        self._html = html
        self.closed = False

    def iter_content(self, chunk_size=65536):
        for offset in range(0, len(self._html), chunk_size):
            yield self._html[offset:offset + chunk_size]

    def close(self):
        self.closed = True


class _JsonResponse:
    def __init__(self, payload, status=200):
        self.status_code = status
        self._payload = payload
        self.closed = False

    def json(self):
        return self._payload

    def iter_content(self, chunk_size=65536):
        raw = json.dumps(self._payload).encode("utf-8")
        for offset in range(0, len(raw), chunk_size):
            yield raw[offset:offset + chunk_size]

    def close(self):
        self.closed = True


class ArticleAbstractParserTests(unittest.TestCase):
    def test_citation_abstract_has_priority(self):
        html = f"""
            <html><head>
            <meta name="description" content="A generic publisher landing page description that is deliberately long enough.">
            <meta name="citation_abstract" content="{ABSTRACT}">
            </head></html>
        """
        text, source = tasks._extract_original_abstract_from_html(html)
        self.assertEqual(text, ABSTRACT)
        self.assertEqual(source, "meta:citation_abstract")

    def test_json_ld_and_visible_abstract_fallbacks(self):
        json_ld = f"""
            <script type="application/ld+json">
            {{"@type":"ScholarlyArticle","abstract":"{ABSTRACT}"}}
            </script>
        """
        text, source = tasks._extract_original_abstract_from_html(json_ld)
        self.assertEqual(text, ABSTRACT)
        self.assertEqual(source, "jsonld:abstract")

        visible = f'<section class="article-abstract"><h2>Abstract</h2><p>{ABSTRACT}</p></section>'
        text, source = tasks._extract_original_abstract_from_html(visible)
        self.assertEqual(text, ABSTRACT)
        self.assertEqual(source, "element:abstract-container")

    def test_rss_metadata_only_description_is_not_an_abstract(self):
        ogr_description = """
            <p>Publication date: Available online 14 July 2026</p>
            <p><b>Source:</b> Ore Geology Reviews</p>
            <p>Author(s): Zheng Liu, Lin Sun, Wei Zhang, Qing-He Yan</p>
        """
        self.assertEqual(
            tasks._extract_rss_abstract(ogr_description, "Controls on REE enrichment"),
            "",
        )

    def test_rss_abstract_is_separated_from_metadata(self):
        rss_description = f"""
            <p>Publication date: 15 July 2026</p>
            <p><b>Source:</b> Example Journal</p>
            <p>Author(s): A. Author, B. Author</p>
            <p><b>Abstract:</b> {ABSTRACT}</p>
        """
        self.assertEqual(
            tasks._extract_rss_abstract(rss_description, "Paper"),
            ABSTRACT,
        )
        flattened = (
            "Publication date: 15 July 2026 Source: Example Journal "
            f"Author(s): A. Author, B. Author Abstract: {ABSTRACT}"
        )
        self.assertEqual(tasks._extract_rss_abstract(flattened, "Paper"), ABSTRACT)

    def test_reader_markdown_requires_explicit_abstract_and_stops_at_next_section(self):
        content = f"# Paper\n## Abstract\n{ABSTRACT}\n## Introduction\nNot part of abstract."
        text, source = tasks._extract_abstract_from_glm_reader_content(content)
        self.assertEqual(text, ABSTRACT)
        self.assertEqual(source, "markdown:abstract")

        text, source = tasks._extract_abstract_from_glm_reader_content(
            "# Paper\nPublisher page prose that is deliberately long enough but has no abstract heading."
        )
        self.assertEqual((text, source), ("", ""))


class ArticleAbstractFetchTests(unittest.TestCase):
    def test_fetch_is_streamed_bounded_and_closes_response(self):
        response = _Response(
            f'<meta name="citation_abstract" content="{ABSTRACT}">'.encode()
        )
        with patch.object(tasks, "http_get", return_value=response) as get:
            result = tasks.fetch_original_abstract("https://publisher.example/article")
        self.assertEqual(result["status"], "ok")
        self.assertEqual(result["text"], ABSTRACT)
        self.assertEqual(result["final_url"], response.url)
        self.assertTrue(response.closed)
        self.assertTrue(get.call_args.kwargs["stream"])
        self.assertEqual(get.call_args.kwargs["max_attempts"], 1)

    def test_unsafe_and_http_failures_are_non_fatal(self):
        with patch.object(
            tasks,
            "http_get",
            side_effect=UnsafeOutboundURLError("private address"),
        ):
            result = tasks.fetch_original_abstract("http://127.0.0.1/private")
        self.assertEqual(result["status"], "unsafe_url")
        self.assertEqual(result["text"], "")

        response = _Response(status=403)
        with patch.object(tasks, "http_get", return_value=response):
            result = tasks.fetch_original_abstract("https://publisher.example/blocked")
        self.assertEqual(result["status"], "http_403")
        self.assertTrue(response.closed)

    def test_reader_enrichment_failure_keeps_clean_rss_abstract(self):
        rss_abstract = (
            "This RSS abstract contains enough scientific prose to remain useful when "
            "the Reader cannot retrieve an explicit abstract section."
        )
        item = {
            "title": "Paper",
            "link": "https://publisher.example/article",
            "summary": rss_abstract,
        }
        with patch.object(
            tasks,
            "_ai_config",
            return_value=("key", "https://open.bigmodel.cn/api/paas/v4", "glm-5.1"),
        ), patch.object(
            tasks,
            "fetch_with_glm_reader",
            return_value={"status": "no_abstract", "abstract": ""},
        ):
            enriched = tasks.enrich_rss_item_with_original_abstract(
                item,
                config={
                    "rss": {
                        "fetch_original_abstract": True,
                        "glm_reader_enabled": True,
                    }
                },
            )
        self.assertEqual(enriched["rss_abstract"], rss_abstract)
        self.assertEqual(enriched["original_abstract_status"], "reader_no_abstract")
        self.assertEqual(enriched["glm_reader_status"], "page_error:no_abstract")

    def test_ai_prompt_and_notification_include_original_abstract(self):
        item = {
            "title": "Paper",
            "summary": "RSS summary",
            "original_abstract": ABSTRACT,
            "link": "https://publisher.example/article",
        }
        with patch.object(tasks, "_env_or_cfg", return_value="key"), patch.object(
            tasks, "_cfg", return_value="prompt"
        ), patch.object(tasks, "_ai_call", return_value="digest") as ai:
            digest = tasks.ai_digest_one(item)
        self.assertTrue(digest.startswith("digest"))
        self.assertIn("【原文摘要】", digest)
        self.assertIn(ABSTRACT, digest)
        self.assertIn("【原文页面提取摘要】", ai.call_args.args[0])
        self.assertIn(ABSTRACT, ai.call_args.args[0])

        with patch.object(push, "send_notification", return_value=True) as send:
            self.assertTrue(
                push.send_digest_notification(
                    "中文标题",
                    "关键词",
                    "digest.html",
                    original_abstract=ABSTRACT * 3,
                )
            )
        message = send.call_args.args[1]
        self.assertIn("摘要:", message)
        self.assertIn("…", send.call_args.args[1])
        self.assertLess(message.index("摘要:"), message.index("关键词:"))

        with patch.object(push, "send_notification", return_value=True) as send:
            push.send_digest_notification(
                "中文标题",
                "关键词",
                "digest.html",
                summary="摘要",
                warning=tasks.AI_FILTER_WARNING,
            )
        self.assertTrue(send.call_args.args[1].startswith(tasks.AI_FILTER_WARNING + "\n"))

    def test_notification_summary_fallback_priority(self):
        rss_abstract = (
            "This RSS abstract contains enough prose to be accepted as a real partial "
            "abstract for notification fallback testing."
        )
        translated = "这是一段经过忠实翻译的 RSS 摘要。"
        digest = f"【RSS 摘要翻译】\n{translated}\n\n【RSS 原始摘要】\n{rss_abstract}"
        item = {
            "original_abstract": "Python abstract",
            "rss_abstract": rss_abstract,
        }
        self.assertEqual(tasks.notification_summary_for_item(item, digest), translated)

        digest = ""
        item["original_abstract"] = ""
        self.assertEqual(
            tasks.notification_summary_for_item(item, digest),
            rss_abstract,
        )

        item["rss_abstract"] = ""
        self.assertEqual(
            tasks.notification_summary_for_item(item, digest),
            tasks.NO_ABSTRACT_MESSAGE,
        )

    def test_fetch_original_abstract_switch_disables_glm_reader(self):
        item = {
            "link": "https://publisher.example/paper",
            "summary": "",
        }
        with patch.object(tasks, "fetch_with_glm_reader") as reader:
            tasks.enrich_rss_item_with_original_abstract(
                item,
                config={
                    "rss": {
                        "fetch_original_abstract": False,
                        "glm_reader_enabled": True,
                    }
                },
            )
        reader.assert_not_called()
        self.assertEqual(item["original_abstract_status"], "disabled")
        self.assertEqual(item["glm_reader_status"], "disabled")

    def test_glm_reader_endpoint_only_accepts_official_general_api(self):
        self.assertEqual(
            tasks._glm_reader_endpoint("https://open.bigmodel.cn/api/paas/v4"),
            "https://open.bigmodel.cn/api/paas/v4/reader",
        )
        self.assertEqual(
            tasks._glm_reader_endpoint("https://open.bigmodel.cn/api/paas/v4/"),
            "https://open.bigmodel.cn/api/paas/v4/reader",
        )
        self.assertEqual(tasks._glm_reader_endpoint("https://proxy.example/v4"), "")
        self.assertEqual(
            tasks._glm_reader_endpoint("https://open.bigmodel.cn/api/coding/paas/v4"),
            "",
        )

    def test_glm_reader_uses_bounded_official_payload(self):
        response = _JsonResponse({
            "reader_result": {
                "title": "Paper",
                "description": "Publisher description",
                "content": "# Abstract\n" + ABSTRACT,
            }
        })
        with patch.object(tasks, "assert_safe_outbound_url"), patch.object(
            tasks.AI_SESSION, "post", return_value=response
        ) as post:
            result = tasks.fetch_with_glm_reader(
                "https://publisher.example/paper",
                "secret-key",
                "https://open.bigmodel.cn/api/paas/v4",
            )

        self.assertEqual(result["status"], "success")
        self.assertIn(ABSTRACT, result["content"])
        self.assertEqual(result["abstract"], ABSTRACT)
        self.assertEqual(result["abstract_source"], "markdown:abstract")
        self.assertEqual(
            post.call_args.args[0],
            "https://open.bigmodel.cn/api/paas/v4/reader",
        )
        payload = json.loads(post.call_args.kwargs["data"])
        self.assertEqual(payload["url"], "https://publisher.example/paper")
        self.assertEqual(payload["timeout"], 20)
        self.assertFalse(payload["retain_images"])
        self.assertFalse(payload["with_images_summary"])
        self.assertNotIn("secret-key", str(payload))
        self.assertTrue(post.call_args.kwargs["stream"])
        self.assertTrue(response.closed)

    def test_glm_reader_api_error_falls_back_without_page_content(self):
        response = _JsonResponse({
            "error": {"code": "reader.blocked", "message": "page blocked"}
        })
        with patch.object(tasks, "assert_safe_outbound_url"), patch.object(
            tasks.AI_SESSION, "post", return_value=response
        ):
            result = tasks.fetch_with_glm_reader(
                "https://publisher.example/paper",
                "secret-key",
                "https://open.bigmodel.cn/api/paas/v4",
            )
        self.assertEqual(result["status"], "api_error:reader.blocked")
        self.assertEqual(result["content"], "")

    def test_glm_reader_rejects_challenge_and_unlabelled_page_content(self):
        for payload, expected in (
            ({
                "reader_result": {
                    "title": "Just a moment...",
                    "description": "",
                    "content": "Enable JavaScript and cookies to continue",
                }
            }, "challenge_page"),
            ({
                "reader_result": {
                    "title": "Paper",
                    "description": ABSTRACT,
                    "content": "# Paper\n" + ABSTRACT,
                }
            }, "no_abstract"),
            ({
                "reader_result": {
                    "title": "Access error",
                    "description": "",
                    "content": "https://www.sciencedirect.com/user/error/ATN-20",
                }
            }, "challenge_page"),
        ):
            response = _JsonResponse(payload)
            with patch.object(tasks, "assert_safe_outbound_url"), patch.object(
                tasks.AI_SESSION, "post", return_value=response
            ):
                result = tasks.fetch_with_glm_reader(
                    "https://publisher.example/paper",
                    "secret-key",
                    "https://open.bigmodel.cn/api/paas/v4",
                )
            self.assertEqual(result["status"], expected)
            self.assertEqual(result["abstract"], "")

    def test_reader_abstract_is_the_only_reader_text_sent_to_digest_ai(self):
        item = {
            "title": "Paper",
            "summary": "Publication date: 15 July 2026 Source: Journal Author(s): A. Author",
            "link": "https://publisher.example/paper",
        }
        cfg = {
            "rss": {
                "fetch_original_abstract": True,
                "glm_reader_enabled": True,
            }
        }
        with (
            patch.object(tasks, "_env_or_cfg", return_value="key"),
            patch.object(tasks, "_cfg", return_value="prompt"),
            patch.object(tasks, "load_config", return_value=cfg),
            patch.object(
                tasks,
                "_ai_config",
                return_value=(
                    "key",
                    "https://open.bigmodel.cn/api/paas/v4",
                    "glm-5.1",
                ),
            ),
            patch.object(
                tasks,
                "fetch_with_glm_reader",
                return_value={
                    "status": "success",
                    "abstract": ABSTRACT,
                    "abstract_source": "markdown:abstract",
                    "content": "FULL READER PAGE MUST NOT ENTER THE AI PROMPT",
                },
            ) as reader,
            patch.object(tasks, "_ai_call", return_value="reader digest") as ai,
        ):
            tasks.enrich_rss_item_with_original_abstract(item, config=cfg)
            digest = tasks.ai_digest_one(item)

        self.assertTrue(digest.startswith("reader digest"))
        self.assertEqual(item["glm_reader_status"], "success")
        reader.assert_called_once()
        self.assertIn(ABSTRACT, ai.call_args.args[0])
        self.assertNotIn("FULL READER PAGE", ai.call_args.args[0])

    def test_reader_failure_translates_and_preserves_clean_rss_abstract(self):
        rss_abstract = (
            "This RSS abstract reports geological observations from several field sites "
            "and preserves the limited evidence supplied by the publisher feed."
        )
        item = {
            "title": "Paper",
            "summary": rss_abstract,
            "link": "https://publisher.example/paper",
        }
        cfg = {"rss": {"fetch_original_abstract": True, "glm_reader_enabled": True}}
        with (
            patch.object(
                tasks,
                "_ai_config",
                return_value=("key", "https://open.bigmodel.cn/api/paas/v4", "glm-5.1"),
            ),
            patch.object(
                tasks,
                "fetch_with_glm_reader",
                return_value={"status": "no_abstract", "abstract": ""},
            ),
            patch.object(tasks, "_env_or_cfg", return_value="key"),
            patch.object(tasks, "_ai_call", return_value="忠实翻译的 RSS 摘要。") as ai,
        ):
            tasks.enrich_rss_item_with_original_abstract(item, config=cfg)
            digest = tasks.ai_digest_one(item)

        self.assertEqual(item["glm_reader_status"], "page_error:no_abstract")
        self.assertTrue(item["glm_reader_attempted"])
        self.assertEqual(item["abstract_fallback_status"], "rss_translated")
        self.assertIn("【RSS 摘要翻译】\n忠实翻译的 RSS 摘要。", digest)
        self.assertIn(f"【RSS 原始摘要】\n{rss_abstract}", digest)
        self.assertIn("只翻译，不总结、不扩写", ai.call_args.args[0])

    def test_translation_failure_keeps_rss_original(self):
        rss_abstract = (
            "This partial RSS abstract contains enough prose to remain useful even when "
            "the configured translation API is unavailable."
        )
        item = {
            "title": "Paper",
            "rss_abstract": rss_abstract,
            "original_abstract_attempted": True,
        }
        with patch.object(tasks, "_env_or_cfg", return_value="key"), patch.object(
            tasks, "_ai_call", side_effect=RuntimeError("401 expired")
        ):
            digest = tasks.ai_digest_one(item)
        self.assertEqual(item["abstract_fallback_status"], "rss_original")
        self.assertIn(f"【RSS 原始摘要】\n{rss_abstract}", digest)
        self.assertNotIn("【RSS 摘要翻译】", digest)

    def test_no_reader_or_rss_abstract_uses_fixed_message_without_body_ai(self):
        item = {
            "title": "Paper",
            "summary": "Publication date: 15 July 2026 Source: Journal Author(s): A. Author",
            "original_abstract_attempted": True,
        }
        with patch.object(tasks, "_ai_call") as ai:
            digest = tasks.ai_digest_one(item)
        ai.assert_not_called()
        self.assertEqual(item["abstract_fallback_status"], "no_abstract")
        self.assertIn(f"【摘要】\n{tasks.NO_ABSTRACT_MESSAGE}", digest)
        self.assertEqual(
            tasks.notification_summary_for_item(item, digest),
            tasks.NO_ABSTRACT_MESSAGE,
        )


if __name__ == "__main__":
    unittest.main()
