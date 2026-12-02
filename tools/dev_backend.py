"""本地开发后端：独立数据目录 + 示例数据 + waitress，供 user_web 联调。

用法（仓库根目录）：
    python tools/dev_backend.py            # 初始化/补种示例数据并启动 127.0.0.1:5299
    python tools/dev_backend.py --reset    # 清空开发数据目录后重新初始化
    python tools/dev_backend.py --seed-only

- 数据目录默认 `<repo>/.dev-data`（已 gitignore），绝不触碰真实的 ~/RssAiPushServerData。
- 首次初始化会为 owner 租户签发一个全权限 token，写入 `.dev-data/dev_token.txt`。
- 示例摘要只在 owner 收件箱为空时写入，可重复运行。
"""

from __future__ import annotations

import argparse
import os
import shutil
import sys
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import patch

REPO_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DATA_DIR = REPO_ROOT / ".dev-data"
DEFAULT_PORT = 5299


def _parse_args(argv=None):
    parser = argparse.ArgumentParser(description="SciToday user_web 本地开发后端")
    parser.add_argument("--data-dir", type=Path, default=DEFAULT_DATA_DIR)
    parser.add_argument("--port", type=int, default=int(os.environ.get("SCITODAY_DEV_API_PORT") or DEFAULT_PORT))
    parser.add_argument("--reset", action="store_true", help="删除开发数据目录后重建")
    parser.add_argument("--seed-only", action="store_true", help="只初始化和写示例数据，不启动服务")
    return parser.parse_args(argv)


JOURNALS = [
    "Nature Geoscience",
    "Earth and Planetary Science Letters",
    "Geology",
    "Journal of Geophysical Research: Solid Earth",
    "Science",
]

TOPICS = [
    ("Slab rollback drives episodic arc magmatism", "板片后撤驱动幕式岛弧岩浆作用", "俯冲带, 岛弧岩浆, 板片后撤"),
    ("Zircon Hf isotopes trace Archean crustal growth", "锆石 Hf 同位素示踪太古宙地壳生长", "锆石, Hf 同位素, 太古宙"),
    ("Deep-learning detection of tectonic tremor", "深度学习识别构造震颤", "构造震颤, 深度学习, 慢滑移"),
    ("Mantle plume–ridge interaction beneath Iceland", "冰岛下方地幔柱与洋中脊相互作用", "地幔柱, 洋中脊, 地震层析"),
    ("Carbonate weathering feedback during the PETM", "PETM 期间碳酸盐风化反馈", "PETM, 风化, 碳循环"),
    ("Fault-zone fluid pressure and earthquake nucleation", "断层带流体压力与地震成核", "断层, 孔隙压力, 地震成核"),
    ("Paleomagnetic constraints on Rodinia assembly", "古地磁对罗迪尼亚超大陆拼合的约束", "古地磁, 罗迪尼亚, 超大陆"),
    ("Machine-learned interatomic potentials for bridgmanite", "布里奇曼石的机器学习原子间势", "布里奇曼石, 下地幔, 机器学习势"),
]

PDF_TOPICS = [
    ("Thermal evolution of the lunar mantle", "月幔热演化", "月球, 热演化, 岩浆洋"),
    ("Sediment routing in the Himalayan foreland", "喜马拉雅前陆盆地沉积物路由", "前陆盆地, 物源, 喜马拉雅"),
    ("Seismic anisotropy of the Tibetan crust", "青藏高原地壳地震各向异性", "各向异性, 青藏高原, 地壳流"),
]


DEV_PROFILE = {
    "summary": "示例画像：关注俯冲带与岛弧岩浆、地壳生长和地震物理，偏好地球化学与数值模拟方法。",
    "topics": [
        {"name": "俯冲带动力学", "weight": 92},
        {"name": "地壳生长", "weight": 78},
        {"name": "地震成核", "weight": 64},
        {"name": "古气候", "weight": 35},
    ],
    "journals": [{"name": "Geology", "weight": 80}, {"name": "Nature Geoscience", "weight": 70}],
    "keywords": [
        {"name": "锆石", "weight": 85},
        {"name": "Hf 同位素", "weight": 72},
        {"name": "慢滑移", "weight": 50},
    ],
    "methods": [{"name": "数值模拟", "weight": 75}, {"name": "地球化学分析", "weight": 68}],
    "exploration_directions": ["机器学习地震学", "行星地质与月球演化"],
}


def _digest_content(title, cn_title, keywords, journal, idx):
    return (
        f"中文题目：{cn_title}\n"
        f"中文关键词：{keywords}\n"
        f"来源：{journal}\n\n"
        f"研究背景：这是用于前端联调的第 {idx} 条示例摘要，内容为虚构文本。"
        f"该研究关注 {keywords.split(',')[0].strip()} 相关问题。\n\n"
        "主要方法：\n1. 野外采样与地球化学分析；\n2. 数值模拟；\n3. 与已有数据对比。\n\n"
        "主要结论：示例结论一；示例结论二，长句用于检查换行与排版是否美观，"
        "包括较长的中英文混排 (e.g. U–Pb geochronology, 3.2 ± 0.1 Ga)。\n\n"
        "创新点：未提供。\n\n"
        f"原文链接：https://doi.org/10.0000/scitoday-dev.{idx:03d}\n"
    )


def _fake_datetime(moment):
    class _Fixed(datetime):
        @classmethod
        def now(cls, tz=None):
            return moment if tz is None else moment.astimezone(tz)

    return _Fixed


def _ensure_initialized(data_dir: Path) -> None:
    import manage

    if not (data_dir / "control" / "control.db").exists():
        manage.main(["--data-dir", str(data_dir), "init"])


def _ensure_token(data_dir: Path) -> None:
    token_file = data_dir / "dev_token.txt"
    if token_file.exists():
        return
    from server_config import ServerPaths
    from tenancy.registry import TenantRegistry

    registry = TenantRegistry(ServerPaths(data_dir))
    issued = registry.create_token("owner", scopes=("app", "ai_config_write", "tenant_admin"))
    token_file.write_text(issued.token + "\n", encoding="utf-8")
    print(f"dev token 已写入 {token_file}")


def _seed(data_dir: Path) -> None:
    import tasks
    from tenancy.context import tenant_context

    with tenant_context("owner"):
        inbox = Path(os.fspath(tasks.INBOX_DIR))
        if inbox.exists() and any(p.name != "index.html" for p in inbox.glob("*.html")):
            print("owner 收件箱已有摘要，跳过示例数据")
            return
        now = datetime.now().replace(microsecond=0)
        created = []
        entries = []
        # 64 篇 RSS：超过一页（40 篇），可以验证分页、期刊分组的"再加载"和计数。
        for i, (title, cn, kw) in enumerate(TOPICS * 8):
            journal = JOURNALS[i % len(JOURNALS)]
            rec = None
            if i % 5 == 0:
                rec = {"recommendation_type": "ai", "relevance_score": 88 - i, "novelty_score": 70, "final_score": 84 - i, "interest_profile_version": 1, "scored_at": int(now.timestamp())}
            elif i % 7 == 3:
                rec = {"recommendation_type": "explore", "relevance_score": 55, "novelty_score": 91, "final_score": 72, "interest_profile_version": 1, "scored_at": int(now.timestamp())}
            entries.append(("rss", f"{title} ({i + 1})", cn, kw, journal, rec, None))
        for title, cn, kw in PDF_TOPICS:
            entries.append(("pdf", title, cn, kw, "", None, f"dev-sample-{len(entries)}.pdf"))

        for idx, (source, title, cn, kw, journal, rec, pdf) in enumerate(entries, start=1):
            moment = now - timedelta(hours=idx * 5, minutes=idx * 7)
            with patch.object(tasks, "datetime", _fake_datetime(moment)):
                filename, _ = tasks.save_html(
                    title,
                    _digest_content(title, cn, kw, journal or "用户上传 PDF", idx),
                    source=source,
                    pdf_path=pdf,
                    journal=journal,
                    recommendation=rec,
                )
            created.append(filename)

        tasks._sync_digest_index(force=True)
        for i, filename in enumerate(created):
            flags = {}
            if i % 3 == 1:
                flags["is_read"] = True
            if i % 6 == 2:
                flags["interested"] = True
            if i % 8 == 5:
                flags["disliked"] = True
            if i % 9 == 4:
                flags["favorite"] = True
            if flags:
                tasks.update_digest_flags(filename, **flags)
        tasks.set_interest_profile(DEV_PROFILE)
        print(f"已写入 {len(created)} 条示例摘要和一份兴趣画像")


def main(argv=None) -> int:
    args = _parse_args(argv)
    data_dir = args.data_dir.resolve()
    if args.reset and data_dir.exists():
        if data_dir == Path.home() / "RssAiPushServerData":
            raise SystemExit("拒绝删除真实数据目录")
        shutil.rmtree(data_dir)
    data_dir.mkdir(parents=True, exist_ok=True)

    # tasks/app 在 import 时读取数据目录，必须先设置环境变量。
    os.environ["RSSAI_SERVER_DATA_DIR"] = str(data_dir)
    os.environ.setdefault("RSSAI_SERVER_HOST", "127.0.0.1")
    os.environ["RSSAI_SERVER_PORT"] = str(args.port)
    sys.path.insert(0, str(REPO_ROOT))
    os.chdir(REPO_ROOT)

    _ensure_initialized(data_dir)
    _ensure_token(data_dir)
    _seed(data_dir)
    if args.seed_only:
        return 0

    from serve import run

    print(f"开发后端: http://127.0.0.1:{args.port}  （Vite 通过 /api 代理到这里）")
    run()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
