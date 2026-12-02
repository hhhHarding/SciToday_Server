import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import tasks


class DislikeMigrationTests(unittest.TestCase):
    def test_legacy_read_later_digest_is_not_migrated_to_disliked(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            db_path = Path(temp_dir) / "digests.db"
            con = sqlite3.connect(db_path)
            con.execute("""CREATE TABLE digests(
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                filename TEXT UNIQUE NOT NULL,
                timestamp TEXT,
                title TEXT,
                cn_title TEXT,
                keywords TEXT,
                journal TEXT,
                source TEXT DEFAULT 'rss',
                preview TEXT,
                created_ts INTEGER NOT NULL,
                read_later INTEGER NOT NULL DEFAULT 0,
                interested INTEGER NOT NULL DEFAULT 0,
                is_read INTEGER NOT NULL DEFAULT 0
            )""")
            con.execute("""INSERT INTO digests(
                filename, title, created_ts, read_later
            ) VALUES('legacy.html', 'Legacy', 1, 1)""")
            con.commit()
            con.close()

            with patch.object(tasks, "DIGEST_DB", db_path):
                migrated = tasks._digest_db()
                row = migrated.execute(
                    "SELECT read_later, disliked FROM digests WHERE filename='legacy.html'"
                ).fetchone()
                migrated.close()

        self.assertEqual(row, (1, 0))

    def test_legacy_read_later_feedback_loses_positive_weight(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            db_path = Path(temp_dir) / "admin.db"
            con = sqlite3.connect(db_path)
            con.execute("""CREATE TABLE interest_feedback(
                filename TEXT PRIMARY KEY,
                title TEXT,
                journal TEXT,
                keywords TEXT,
                preview TEXT,
                active INTEGER NOT NULL DEFAULT 0,
                first_interested_ts INTEGER NOT NULL DEFAULT 0,
                counts_toward_trigger INTEGER NOT NULL DEFAULT 0,
                updated_ts INTEGER NOT NULL DEFAULT 1,
                read_later INTEGER NOT NULL DEFAULT 0,
                interested INTEGER NOT NULL DEFAULT 0,
                is_read INTEGER NOT NULL DEFAULT 0,
                pdf_matched INTEGER NOT NULL DEFAULT 0,
                preference_weight REAL NOT NULL DEFAULT 0,
                primary_signal TEXT NOT NULL DEFAULT '',
                first_seen_ts INTEGER NOT NULL DEFAULT 1,
                ever_interested INTEGER NOT NULL DEFAULT 0
            )""")
            con.execute("""INSERT INTO interest_feedback(
                filename, read_later, preference_weight, primary_signal
            ) VALUES('legacy.html', 1, 70, 'read_later')""")
            con.commit()
            con.close()

            with (
                patch.object(tasks, "ADMIN_DB", db_path),
                patch.object(
                    tasks,
                    "_preference_weights",
                    return_value=dict(tasks.DEFAULT_PREFERENCE_WEIGHTS),
                ),
            ):
                migrated = tasks._admin_db()
                row = migrated.execute("""SELECT read_later, disliked,
                    preference_weight, primary_signal
                    FROM interest_feedback WHERE filename='legacy.html'""").fetchone()
                profile = migrated.execute("""SELECT dislike_schema_version,
                    feedback_revision FROM interest_profile WHERE id=1""").fetchone()
                migrated.close()

        self.assertEqual(row, (1, 0, 0.0, ""))
        self.assertEqual(profile, (1, 1))

    def test_dislike_weight_is_negative_and_overrides_implicit_signals(self):
        with patch.object(
            tasks,
            "_preference_weights",
            return_value=dict(tasks.DEFAULT_PREFERENCE_WEIGHTS),
        ):
            weight, signal = tasks._preference_weight(
                pdf_matched=True,
                disliked=True,
                interested=False,
                is_read=True,
            )

        self.assertEqual(signal, "disliked")
        self.assertEqual(weight, -70)

    def test_weight_validation_accepts_new_shape_and_rejects_positive_dislike(self):
        valid = tasks.validate_preference_weights({
            "pdf_matched": 100,
            "interested": 40,
            "is_read": 10,
            "disliked": -80,
        })
        self.assertEqual(valid["disliked"], -80)
        with self.assertRaises(ValueError):
            tasks.validate_preference_weights({
                "pdf_matched": 100,
                "interested": 40,
                "is_read": 10,
                "disliked": 20,
            })

    def test_ai_scoring_marks_low_final_score_as_disliked(self):
        low = {"title": "Low relevance", "link": "https://example.test/low"}
        ok = {"title": "Usable", "link": "https://example.test/ok"}
        low_key = tasks._rss_item_key(low)
        ok_key = tasks._rss_item_key(ok)

        def fake_scores(candidates, profile):
            return {
                low_key: {"relevance_score": 5, "novelty_score": 5},
                ok_key: {"relevance_score": 45, "novelty_score": 25},
            }

        with (
            patch.object(tasks, "load_config", return_value={"rss": {"interest_score_threshold": 70}}),
            patch.object(tasks, "_interest_profile_state", return_value={
                "version": 1,
                "new_count": 0,
                "processed_new_count": 0,
                "feedback_revision": 0,
                "processed_feedback_revision": 0,
            }),
            patch.object(tasks, "get_interest_profile", return_value={
                "profile": {"summary": "test"},
                "version": 1,
            }),
            patch.object(tasks, "_score_candidate_chunk", side_effect=fake_scores),
            patch.object(tasks, "record_event"),
        ):
            scored = tasks.score_items_for_tenant([low, ok])

        self.assertTrue(scored[0]["disliked"])
        self.assertNotEqual(scored[1].get("disliked"), True)

    def test_scoring_summary_uses_only_verified_abstract_sources(self):
        rss_abstract = (
            "This RSS abstract contains enough scientific prose to qualify as a clean "
            "partial abstract for tenant scoring."
        )
        item = {
            "title": "Paper",
            "link": "https://example.test/paper",
            "original_abstract": "<p>Original <b>abstract</b></p>",
            "rss_summary": rss_abstract,
            "summary": "Publication date: 15 July 2026 Source: Journal Author(s): A. Author",
            "digest_text": "Digest text",
        }
        self.assertEqual(
            tasks._candidate_for_scoring(item)["summary"],
            "Original abstract",
        )
        item["original_abstract"] = ""
        self.assertEqual(tasks._candidate_for_scoring(item)["summary"], rss_abstract)
        item["rss_summary"] = ""
        self.assertEqual(tasks._candidate_for_scoring(item)["summary"], "Digest text")

    def test_version_zero_profile_scores_with_default_geology_profile(self):
        item = {"title": "Paper", "link": "https://example.test/paper", "summary": "Text"}
        item_key = tasks._rss_item_key(item)
        state = {
            "profile": None,
            "version": 0,
            "processed_new_count": 0,
            "generated_ts": 0,
            "status": "empty",
            "error": "",
            "new_count": 9,
            "active_count": 9,
            "feedback_revision": 0,
            "processed_feedback_revision": 0,
        }
        captured = {}

        def fake_scores(candidates, profile):
            captured.update(profile)
            return {item_key: {"relevance_score": 80, "novelty_score": 20}}

        with (
            patch.object(tasks, "_interest_profile_state", return_value=state),
            patch.object(tasks, "_score_candidate_chunk", side_effect=fake_scores),
            patch.object(tasks, "record_event"),
        ):
            scored = tasks.score_items_for_tenant([item])

        self.assertEqual(captured["version"], 0)
        self.assertEqual(captured["profile"]["summary"], "该用户为地质学研究生。")
        self.assertEqual(scored[0]["ai_filter_status"], tasks.AI_FILTER_STATUS_SCORED)
        self.assertEqual(scored[0]["ai_filter_warning"], "")

    def test_scoring_failure_and_missing_score_are_marked_unfiltered(self):
        first = {"title": "First", "link": "https://example.test/first", "summary": "One"}
        second = {"title": "Second", "link": "https://example.test/second", "summary": "Two"}
        first_key = tasks._rss_item_key(first)
        profile = {"profile": {"summary": "test"}, "version": 3}
        state = {
            "version": 3,
            "new_count": 0,
            "processed_new_count": 0,
            "feedback_revision": 0,
            "processed_feedback_revision": 0,
        }

        with (
            patch.object(tasks, "_interest_profile_state", return_value=state),
            patch.object(tasks, "get_interest_profile", return_value=profile),
            patch.object(tasks, "_score_candidate_chunk", side_effect=RuntimeError("401 expired")),
            patch.object(tasks, "record_event"),
        ):
            failed = tasks.score_items_for_tenant([first])
        self.assertEqual(failed[0]["ai_filter_status"], tasks.AI_FILTER_STATUS_UNFILTERED)
        self.assertEqual(failed[0]["ai_filter_warning"], tasks.AI_FILTER_WARNING)
        self.assertIsNone(failed[0]["final_score"])
        self.assertFalse(failed[0]["disliked"])

        with (
            patch.object(tasks, "_interest_profile_state", return_value=state),
            patch.object(tasks, "get_interest_profile", return_value=profile),
            patch.object(tasks, "_score_candidate_chunk", return_value={
                first_key: {"relevance_score": 90, "novelty_score": 10},
            }),
            patch.object(tasks, "record_event"),
        ):
            partial = tasks.score_items_for_tenant([first, second])
        self.assertEqual(partial[0]["ai_filter_status"], tasks.AI_FILTER_STATUS_SCORED)
        self.assertEqual(partial[1]["ai_filter_status"], tasks.AI_FILTER_STATUS_UNFILTERED)

    def test_tenth_interest_replaces_default_profile_with_version_one(self):
        generated = {
            "summary": "个性化地质画像",
            "topics": [{"name": "构造地质学", "weight": 90}],
            "journals": [],
            "keywords": [],
            "methods": [],
            "exploration_directions": [],
        }
        state = {
            "profile": None,
            "version": 0,
            "processed_new_count": 0,
            "generated_ts": 0,
            "status": "empty",
            "error": "",
            "new_count": 10,
            "active_count": 10,
            "feedback_revision": 0,
            "processed_feedback_revision": 0,
        }
        samples = [{
            "filename": "paper.html",
            "title": "Paper",
            "journal": "Journal",
            "keywords": "geology",
            "preview": "preview",
            "disliked": False,
            "interested": True,
            "is_read": True,
            "pdf_matched": False,
            "preference_weight": 40,
            "primary_signal": "interested",
        }]
        with tempfile.TemporaryDirectory() as temp_dir:
            db_path = Path(temp_dir) / "admin.db"
            tasks._reset_migration_cache_for_tests()
            with (
                patch.object(tasks, "ADMIN_DB", db_path),
                patch.object(tasks, "_preference_weights", return_value=dict(tasks.DEFAULT_PREFERENCE_WEIGHTS)),
                patch.object(tasks, "_interest_profile_state", return_value=state),
                patch.object(tasks, "_interest_samples", return_value=samples),
                patch.object(tasks, "_ai_call", return_value=json.dumps(generated, ensure_ascii=False)),
                patch.object(tasks, "record_event"),
            ):
                profile = tasks.refresh_interest_profile(force=False)
            con = sqlite3.connect(db_path)
            row = con.execute("SELECT profile_json, version FROM interest_profile WHERE id=1").fetchone()
            con.close()
            tasks._reset_migration_cache_for_tests()

        self.assertEqual(profile["version"], 1)
        self.assertEqual(json.loads(row[0])["summary"], "个性化地质画像")
        self.assertEqual(row[1], 1)

    def test_digest_queries_split_disliked_from_visible_journal_groups(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            db_path = Path(temp_dir) / "digests.db"
            with (
                patch.object(tasks, "DIGEST_DB", db_path),
                patch.object(tasks, "_sync_digest_index"),
            ):
                tasks._reset_migration_cache_for_tests()
                con = tasks._digest_db()
                tasks._upsert_digest(con, {
                    "filename": "visible.html",
                    "timestamp": "20260707_100000",
                    "title": "Visible",
                    "journal": "A Journal",
                    "source": "rss",
                    "preview": "",
                    "created_ts": 2,
                    "disliked": False,
                })
                tasks._upsert_digest(con, {
                    "filename": "hidden.html",
                    "timestamp": "20260707_100001",
                    "title": "Hidden",
                    "journal": "A Journal",
                    "source": "rss",
                    "preview": "",
                    "created_ts": 3,
                    "disliked": True,
                }, overwrite_flags=True)
                con.commit()
                con.close()

                visible = tasks.get_recent_digests(source="rss", exclude_disliked=True)
                disliked = tasks.get_recent_digests(source="rss", disliked_only=True)
                stats = tasks.get_journal_stats(source="rss")

        self.assertEqual([item["filename"] for item in visible], ["visible.html"])
        self.assertEqual([item["filename"] for item in disliked], ["hidden.html"])
        self.assertEqual(stats["journals"][0]["total"], 1)
        self.assertEqual(stats["disliked"]["total"], 1)


if __name__ == "__main__":
    unittest.main()
