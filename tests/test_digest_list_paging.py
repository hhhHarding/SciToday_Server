import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import app as backend
import tasks


def _digest(filename, created_ts, journal="Geology", **extra):
    return {
        "filename": filename,
        "timestamp": "20261201_120000",
        "title": filename,
        "journal": journal,
        "source": "rss",
        "preview": "",
        "created_ts": created_ts,
        "disliked": False,
        **extra,
    }


class DigestListPagingTests(unittest.TestCase):
    """用户端网页分页、期刊分组和增量 cursor 所依赖的接口字段。"""

    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        db_path = Path(self.temp_dir.name) / "digests.db"
        self.patches = [
            patch.object(tasks, "DIGEST_DB", db_path),
            patch.object(tasks, "_sync_digest_index"),
        ]
        for item in self.patches:
            item.start()
        tasks._reset_migration_cache_for_tests()
        con = tasks._digest_db()
        tasks._upsert_digest(con, _digest("a.html", 1, journal="Geology"))
        tasks._upsert_digest(con, _digest("b.html", 2, journal="GEOLOGY."))
        tasks._upsert_digest(con, _digest("c.html", 3, journal="Nature Geoscience"))
        tasks._upsert_digest(con, _digest("d.html", 4, journal="Geology"))
        tasks._upsert_digest(con, _digest("e.html", 5, journal="", disliked=True), overwrite_flags=True)
        con.commit()
        con.close()

    def tearDown(self):
        for item in reversed(self.patches):
            item.stop()
        self.temp_dir.cleanup()

    def test_offset_pages_are_contiguous_and_respect_filters(self):
        first = tasks.get_recent_digests(2, source="rss", exclude_disliked=True)
        second = tasks.get_recent_digests(2, source="rss", exclude_disliked=True, offset=2)
        rest = tasks.get_recent_digests(source="rss", exclude_disliked=True, offset=3)

        self.assertEqual([item["filename"] for item in first], ["d.html", "c.html"])
        self.assertEqual([item["filename"] for item in second], ["b.html", "a.html"])
        self.assertEqual([item["filename"] for item in rest], ["a.html"])

    def test_items_carry_the_same_group_key_as_journal_stats(self):
        items = tasks.get_recent_digests(source="rss")
        stats = tasks.get_journal_stats(source="rss")
        keys = {item["filename"]: item["journal_group_key"] for item in items}

        self.assertEqual(keys["a.html"], keys["b.html"])
        geology = next(group for group in stats["journals"] if group["key"] == keys["a.html"])
        self.assertEqual(geology["total"], 3)
        group_page = tasks.get_recent_digests(
            source="rss", journal_group_key=keys["a.html"], limit=1, offset=1,
        )
        self.assertEqual([item["filename"] for item in group_page], ["b.html"])

    def test_journal_stats_are_ordered_by_latest_article(self):
        stats = tasks.get_journal_stats(source="rss")

        self.assertEqual([group["latest_ts"] for group in stats["journals"]], [4, 3])

    def test_stats_cursor_starts_incremental_updates_after_existing_rows(self):
        stats = tasks.get_digest_stats(source="rss")
        self.assertEqual(tasks.get_digest_updates(after=stats["cursor"])["items"], [])

        con = tasks._digest_db()
        tasks._upsert_digest(con, _digest("f.html", 6, journal="Science"))
        con.commit()
        con.close()
        update = tasks.get_digest_updates(after=stats["cursor"], source="rss")

        self.assertEqual([item["filename"] for item in update["items"]], ["f.html"])
        self.assertEqual(update["items"][0]["journal_group_key"], "science")
        self.assertGreater(update["cursor"], stats["cursor"])


class DigestListRouteTests(unittest.TestCase):
    def setUp(self):
        backend.app.config.update(TESTING=True)
        self.client = backend.app.test_client()

    def test_offset_is_forwarded_and_negative_offset_rejected(self):
        # 只测参数解析：去掉鉴权/租户等 before_request 钩子，业务函数用 mock 代替。
        with (
            patch.dict(backend.app.before_request_funcs, {None: []}),
            patch.object(tasks, "get_recent_digests", return_value=[]) as recent,
        ):
            ok = self.client.get("/api/digests?source=rss&limit=20&offset=40")
            bad = self.client.get("/api/digests?offset=-1")

        self.assertEqual(ok.status_code, 200)
        self.assertEqual(recent.call_args.kwargs["offset"], 40)
        self.assertEqual(recent.call_args.args[0], 20)
        self.assertEqual(bad.status_code, 400)


if __name__ == "__main__":
    unittest.main()
