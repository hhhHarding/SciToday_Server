import calendar
import json
import os
import time
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import requests

import tasks


FAKE_KEY = "0123456789abcdef0123456789abcdef"
FEED = {
    "title": "Contrib. Mineral. Petrol.",
    "url": (
        "https://link.springer.com/search.rss?facet-content-type=Article"
        "&facet-journal-id=410&channel-name=Contributions%20to%20Mineralogy%20and%20Petrology"
    ),
}
ABSTRACT = (
    "Internally produced radiogenic heat plays a fundamental role in the differentiation "
    "and stabilisation of the continental crust, and its distribution is examined here."
)


def _record(doi, online_date, title="Paper title", abstract=ABSTRACT, **extra):
    return {
        "doi": doi,
        "title": title,
        "creators": [{"creator": "Doe, Jane"}, {"creator": "Roe, Richard"}],
        "publicationName": "Contributions to Mineralogy and Petrology",
        "volume": "181",
        "number": "12",
        "onlineDate": online_date,
        "publicationDate": "2026-12-01",
        "abstract": abstract,
        "contentType": "Article",
        **extra,
    }


class _Response:
    def __init__(self, payload=None, status=200, headers=None):
        self.status_code = status
        self.headers = headers or {}
        self.content = json.dumps(payload or {}).encode("utf-8")
        self.closed = False

    def close(self):
        self.closed = True


def _ts(day):
    return calendar.timegm(time.strptime(day, "%Y-%m-%d"))


class SpringerFeedUrlTests(unittest.TestCase):
    def test_journal_id_only_for_legacy_search_rss(self):
        self.assertEqual(tasks._springer_journal_id(FEED["url"]), "410")
        for url in (
            "https://link.springer.com/journal/410",
            "https://link.springer.com/search.rss?facet-journal-id=abc",
            "https://link.springer.com/search.rss?facet-content-type=Article",
            "https://evil.example/search.rss?facet-journal-id=410",
            "https://www.nature.com/ngeo.rss",
            "",
        ):
            self.assertEqual(tasks._springer_journal_id(url), "", url)


class SpringerMetaFetchTests(unittest.TestCase):
    def setUp(self):
        patcher = patch.dict(os.environ, {tasks.SPRINGER_API_KEY_ENV: FAKE_KEY})
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_fetch_uses_meta_api_and_returns_newest_online_first(self):
        payload = {"records": [
            _record("10.1007/s00410-026-00001-1", "2026-11-20"),
            _record("10.1007/s00410-026-00003-3", "2026-12-01"),
            _record("10.1007/s00410-026-00002-2", "2026-11-28"),
            _record("10.1007/s00410-026-00000-0", "2026-10-01"),  # older than since_ts
            {"title": "missing doi"},
        ]}
        response = _Response(payload)
        since_ts = _ts("2026-11-15")
        with patch.object(tasks, "http_get", return_value=response) as get:
            result = tasks._fetch_single_feed(FEED, 2, since_ts, session=object())

        self.assertEqual(result.category, "ok")
        self.assertEqual(
            [entry.id for entry in result.entries],
            ["doi:10.1007/s00410-026-00003-3", "doi:10.1007/s00410-026-00002-2"],
        )
        self.assertEqual(result.cache_hint_seconds, tasks.SPRINGER_META_MIN_INTERVAL_SECONDS)
        self.assertEqual(result.final_url, "")
        self.assertTrue(response.closed)

        url = get.call_args.args[0]
        self.assertTrue(url.startswith(tasks.SPRINGER_META_API_URL + "?"))
        query = parse_qs(urlsplit(url).query)
        self.assertEqual(query["q"], ["journalid:410 onlinedatefrom:2026-11-15"])
        self.assertEqual(query["p"], [str(tasks.SPRINGER_META_PAGE_SIZE)])
        self.assertEqual(query["api_key"], [FAKE_KEY])
        # The feed host's pinned session must not be reused for the API host.
        self.assertNotIn("session", get.call_args.kwargs)

    def test_entry_becomes_item_with_original_abstract(self):
        response = _Response({"records": [_record("10.1007/s00410-026-00003-3", "2026-12-01")]})
        with patch.object(tasks, "http_get", return_value=response):
            result = tasks._fetch_single_feed(FEED, 3, 0)
        item = tasks._shared_item_from_entry(FEED, result.entries[0])

        self.assertEqual(item["doi"], "10.1007/s00410-026-00003-3")
        self.assertEqual(item["link"], "https://link.springer.com/article/10.1007/s00410-026-00003-3")
        self.assertEqual(item["authors"], ["Doe, Jane", "Roe, Richard"])
        self.assertEqual(item["publication_date"], "2026-12-01")
        self.assertEqual(item["publication_ts"], _ts("2026-12-01"))
        self.assertEqual(
            item["source_info"],
            "Contributions to Mineralogy and Petrology, Volume 181, Issue 12",
        )
        self.assertEqual(item["rss_abstract"], "")
        self.assertEqual(item["original_abstract"], ABSTRACT)
        self.assertEqual(item["original_abstract_source"], tasks.SPRINGER_META_ABSTRACT_SOURCE)

        with patch.object(tasks, "fetch_with_glm_reader") as reader:
            tasks.enrich_rss_item_with_original_abstract(
                item,
                config={"rss": {"fetch_original_abstract": True, "glm_reader_enabled": True}},
            )
        reader.assert_not_called()
        self.assertEqual(item["original_abstract"], ABSTRACT)

    def test_record_without_abstract_falls_back_to_normal_enrichment(self):
        response = _Response({"records": [
            _record("10.1007/s00410-026-00004-4", "2026-12-01", abstract=""),
        ]})
        with patch.object(tasks, "http_get", return_value=response):
            result = tasks._fetch_single_feed(FEED, 3, 0)
        item = tasks._shared_item_from_entry(FEED, result.entries[0])
        self.assertNotIn("original_abstract", item)

    def test_no_data_404_is_an_empty_successful_fetch(self):
        with patch.object(tasks, "http_get", return_value=_Response(status=404)):
            result = tasks._fetch_single_feed(FEED, 3, _ts("2026-11-15"))
        self.assertEqual(result.category, "ok")
        self.assertEqual(result.entries, [])
        self.assertEqual(result.cache_hint_seconds, tasks.SPRINGER_META_MIN_INTERVAL_SECONDS)

    def test_http_errors_are_classified_without_leaking_the_key(self):
        for status, category in ((403, "access_denied"), (429, "rate_limited"), (500, "server_error")):
            with patch.object(tasks, "http_get", return_value=_Response(status=status)):
                result = tasks._fetch_single_feed(FEED, 3, 0)
            self.assertEqual(result.category, category)
            self.assertNotIn(FAKE_KEY, result.error)

        error = requests.ConnectionError(
            f"Max retries exceeded with url: /meta/v2/json?q=x&api_key={FAKE_KEY}"
        )
        with patch.object(tasks, "http_get", side_effect=error):
            result = tasks._fetch_single_feed(FEED, 3, 0)
        self.assertEqual(result.category, "network_error")
        self.assertNotIn(FAKE_KEY, result.error)

    def test_invalid_payload_is_reported(self):
        with patch.object(tasks, "http_get", return_value=_Response({"unexpected": True})):
            result = tasks._fetch_single_feed(FEED, 3, 0)
        self.assertEqual(result.category, "invalid_feed")


class SpringerWithoutKeyTests(unittest.TestCase):
    def test_without_key_the_rss_url_is_fetched_and_failure_explains_the_fix(self):
        with patch.dict(os.environ, {tasks.SPRINGER_API_KEY_ENV: ""}), patch.object(
            tasks,
            "_fetch_rss_feed",
            return_value=tasks.FeedFetchResult(
                feed=FEED, category="invalid_feed", error="RSS 无法解析"
            ),
        ) as rss:
            result = tasks._fetch_single_feed(FEED, 3, 0)
        rss.assert_called_once()
        self.assertEqual(rss.call_args.args[0], FEED)
        self.assertIn(tasks.SPRINGER_API_KEY_ENV, result.error)

    def test_other_feeds_never_use_the_meta_api(self):
        feed = {"title": "Nature Geoscience", "url": "https://www.nature.com/ngeo.rss"}
        with patch.dict(os.environ, {tasks.SPRINGER_API_KEY_ENV: FAKE_KEY}), patch.object(
            tasks,
            "_fetch_rss_feed",
            return_value=tasks.FeedFetchResult(feed=feed),
        ) as rss, patch.object(tasks, "_fetch_springer_meta_feed") as meta:
            tasks._fetch_single_feed(feed, 3, 0)
        rss.assert_called_once()
        meta.assert_not_called()


if __name__ == "__main__":
    unittest.main()
