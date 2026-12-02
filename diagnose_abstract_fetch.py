#!/usr/bin/env python3
"""Diagnose publisher abstract fetching with SciToday’s production code path.

This script is read-only. It uses the same pinned-DNS HTTP client, browser
headers, abstract parser, and optional GLM Reader adapter as ``tasks.py``.
Raw publisher HTML and a redacted JSON report are written under /tmp by default.
"""

from __future__ import annotations

import argparse
import hashlib
import html as html_module
import json
import os
import re
import sys
import time
from pathlib import Path
from urllib.parse import urlsplit

import requests

import tasks


CAPTURE_LIMIT = 8 * 1024 * 1024
BACKEND_LIMIT = tasks.ARTICLE_MAX_RESPONSE_BYTES
ABSTRACT_META_KEYS = (
    "citation_abstract",
    "citation_description",
    "dc.description",
    "dcterms.abstract",
    "prism.abstract",
    "eprints.abstract",
    "og:description",
    "twitter:description",
    "description",
)
BLOCK_PATTERNS = {
    "cloudflare_challenge": r"cf-chl-|challenge-platform|cf-turnstile",
    "captcha": r"captcha|verify you are human|human verification",
    "access_denied": r"access denied|request blocked|temporarily blocked",
    "javascript_gate": r"enable javascript|javascript is required",
    "perimeterx": r"perimeterx|px-captcha|_pxhd",
    "incapsula": r"incapsula|imperva|_incap_",
    "akamai": r"akamai|reference\s*#\s*\d+\.",
}


def _preview(value: object, limit: int = 240) -> str:
    text = html_module.unescape(str(value or ""))
    text = re.sub(r"<[^>]+>", " ", text)
    text = " ".join(text.split())
    return text[:limit]


def _safe_name(index: int, url: str) -> str:
    host = re.sub(r"[^a-z0-9.-]+", "_", (urlsplit(url).hostname or "unknown").lower())
    digest = hashlib.sha256(url.encode("utf-8")).hexdigest()[:10]
    return f"{index:02d}_{host}_{digest}"


def _read_response(response: requests.Response, limit: int) -> tuple[bytes, bool]:
    chunks: list[bytes] = []
    size = 0
    truncated = False
    for chunk in response.iter_content(chunk_size=64 * 1024):
        if not chunk:
            continue
        remaining = limit - size
        if remaining <= 0:
            truncated = True
            break
        chunks.append(chunk[:remaining])
        size += min(len(chunk), remaining)
        if len(chunk) > remaining or size >= limit:
            truncated = True
            break
    return b"".join(chunks), truncated


def _decode(payload: bytes, encoding: str) -> str:
    try:
        return payload.decode(encoding or "utf-8", errors="replace")
    except LookupError:
        return payload.decode("utf-8", errors="replace")


def _inspect_parser(page: str) -> dict:
    parser = tasks._ArticleAbstractHTMLParser()
    parse_error = ""
    try:
        parser.feed(page)
        parser.close()
    except Exception as exc:  # diagnostic output only
        parse_error = f"{type(exc).__name__}: {_preview(exc)}"

    metadata = {}
    for key in ABSTRACT_META_KEYS:
        value = parser.metadata.get(key, "")
        if value:
            cleaned = tasks._clean_original_abstract(value)
            metadata[key] = {
                "raw_chars": len(str(value)),
                "clean_chars": len(cleaned),
                "preview": _preview(cleaned),
            }

    candidates = []
    for raw, source in parser.abstract_candidates[:10]:
        cleaned = tasks._clean_original_abstract(raw)
        candidates.append({
            "source": source,
            "chars": len(cleaned),
            "preview": _preview(cleaned),
        })

    return {
        "parse_error": parse_error,
        "metadata": metadata,
        "json_ld_blocks": len(parser.json_ld),
        "abstract_containers": candidates,
    }


def _page_signals(page: str) -> dict:
    lowered = page.lower()
    title_match = re.search(r"<title[^>]*>(.*?)</title>", page, re.I | re.S)
    return {
        "html_title": _preview(title_match.group(1) if title_match else ""),
        "abstract_word_count": len(re.findall(r"\babstract\b", lowered)),
        "citation_abstract_present": "citation_abstract" in lowered,
        "json_ld_present": "application/ld+json" in lowered,
        "block_signals": [
            name for name, pattern in BLOCK_PATTERNS.items()
            if re.search(pattern, lowered, re.I)
        ],
    }


def _diagnosis(report: dict) -> str:
    if report.get("request_error"):
        return "backend_transport_or_dns_failure"
    status = int(report.get("http_status") or 0)
    if status >= 400:
        return "publisher_http_block_or_error"
    content_type = str(report.get("content_type") or "").lower()
    if content_type and "html" not in content_type:
        return "publisher_returned_non_html"
    if report["backend_parse"]["abstract_chars"]:
        return "backend_fetch_and_parser_ok"
    if report["page_signals"]["block_signals"]:
        return "publisher_antibot_or_challenge_page"
    if report["extended_parse"]["abstract_chars"]:
        return "abstract_after_backend_2mib_limit"
    parser = report["parser_inspection"]
    if parser["abstract_containers"] or parser["metadata"]:
        return "candidate_found_but_too_short_or_generic"
    if report["page_signals"]["abstract_word_count"]:
        return "static_html_contains_abstract_but_parser_missed_dom_shape"
    if report.get("capture_truncated"):
        return "abstract_not_found_in_first_8mib"
    return "abstract_absent_from_static_html_or_loaded_by_javascript"


def _glm_reader_config() -> tuple[str, str, str, str]:
    env_key = (os.environ.get("SCITODAY_DIAG_AI_API_KEY") or "").strip()
    env_base = (os.environ.get("SCITODAY_DIAG_AI_BASE_URL") or "").strip()
    configured_key, configured_base, configured_model = tasks._ai_config()
    key = env_key or configured_key
    base = env_base or configured_base
    source = "diagnostic environment" if env_key else "current owner configuration"
    return key, base, configured_model, source


def _run_glm_reader(url: str) -> dict:
    api_key, base_url, model, source = _glm_reader_config()
    endpoint = tasks._glm_reader_endpoint(base_url)
    info = {
        "enabled": True,
        "credential_source": source,
        "api_key_present": bool(api_key),
        "base_url": base_url,
        "model": model,
        "endpoint_supported": bool(endpoint),
    }
    if not api_key:
        info["status"] = "missing_api_key"
        return info
    if not endpoint:
        info["status"] = "unsupported_base_url"
        return info
    result = tasks.fetch_with_glm_reader(url, api_key, base_url)
    content = str(result.get("content") or "")
    description = str(result.get("description") or "")
    info.update({
        "status": result.get("status"),
        "content_chars": len(content),
        "description_chars": len(description),
        "title": _preview(result.get("title")),
        "content_preview": _preview(content, 400),
        "description_preview": _preview(description, 400),
    })
    return info


def diagnose_url(index: int, url: str, output_dir: Path, use_glm_reader: bool) -> dict:
    report = {
        "url": url,
        "backend_limit_bytes": BACKEND_LIMIT,
        "capture_limit_bytes": CAPTURE_LIMIT,
    }
    response = None
    try:
        response = tasks.http_get(
            url,
            timeout=tasks.ARTICLE_FETCH_TIMEOUT,
            max_attempts=1,
            max_redirects=5,
            headers=tasks.ARTICLE_HEADERS,
            stream=True,
        )
        report.update({
            "http_status": int(response.status_code or 0),
            "final_url": str(response.url or url),
            "content_type": str(response.headers.get("Content-Type") or ""),
            "content_encoding": str(response.headers.get("Content-Encoding") or ""),
            "server": str(response.headers.get("Server") or ""),
            "cf_ray_present": bool(response.headers.get("CF-Ray")),
        })
        payload, capture_truncated = _read_response(response, CAPTURE_LIMIT)
        report["captured_bytes"] = len(payload)
        report["capture_truncated"] = capture_truncated
        page = _decode(payload, str(response.encoding or "utf-8"))
        backend_page = _decode(payload[:BACKEND_LIMIT], str(response.encoding or "utf-8"))

        raw_path = output_dir / f"{_safe_name(index, url)}.html"
        raw_path.write_bytes(payload)
        report["saved_html"] = str(raw_path)
        report["page_signals"] = _page_signals(page)
        report["parser_inspection"] = _inspect_parser(backend_page)

        backend_abstract, backend_source = tasks._extract_original_abstract_from_html(
            backend_page
        )
        extended_abstract, extended_source = tasks._extract_original_abstract_from_html(page)
        report["backend_parse"] = {
            "status": "ok" if backend_abstract else (
                "not_found_truncated" if len(payload) > BACKEND_LIMIT else "not_found"
            ),
            "source": backend_source,
            "abstract_chars": len(backend_abstract),
            "preview": _preview(backend_abstract, 500),
        }
        report["extended_parse"] = {
            "source": extended_source,
            "abstract_chars": len(extended_abstract),
            "preview": _preview(extended_abstract, 500),
        }
    except Exception as exc:
        report["request_error"] = f"{type(exc).__name__}: {_preview(exc, 500)}"
        report.setdefault("page_signals", {"block_signals": [], "abstract_word_count": 0})
        report.setdefault("parser_inspection", {"metadata": {}, "abstract_containers": []})
        report.setdefault("backend_parse", {"abstract_chars": 0})
        report.setdefault("extended_parse", {"abstract_chars": 0})
    finally:
        if response is not None:
            response.close()

    report["diagnosis"] = _diagnosis(report)
    if use_glm_reader:
        report["glm_reader"] = _run_glm_reader(url)
    return report


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Use SciToday’s real fetch/parser path to diagnose article abstracts."
    )
    parser.add_argument("urls", nargs="+", help="Real publisher article URLs to test")
    parser.add_argument(
        "--glm-reader",
        action="store_true",
        help="Also call the configured official GLM Reader API (may consume quota)",
    )
    parser.add_argument(
        "--output-dir",
        default="/tmp/scitoday-abstract-debug",
        help="Directory for raw HTML and report.json",
    )
    parser.add_argument(
        "--delay",
        type=float,
        default=1.5,
        help="Delay between publisher requests in seconds",
    )
    args = parser.parse_args()

    output_dir = Path(args.output_dir).expanduser().resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    reports = []
    for index, url in enumerate(args.urls, 1):
        print(f"\n[{index}/{len(args.urls)}] {url}", flush=True)
        report = diagnose_url(index, url, output_dir, args.glm_reader)
        reports.append(report)
        print(json.dumps(report, ensure_ascii=False, indent=2), flush=True)
        if index < len(args.urls) and args.delay > 0:
            time.sleep(args.delay)

    report_path = output_dir / "report.json"
    report_path.write_text(
        json.dumps(reports, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(f"\nCombined report: {report_path}")
    print("Raw HTML may be publisher copyrighted content; keep it local and do not share it.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
