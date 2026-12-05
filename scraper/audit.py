"""Weekly offer check: does every store's scraper still work, and which offers didn't make it?

Usage:  python -m scraper.audit [--stores lidl,aldi,dirk,jumbo,ah] [--json]

Scrapes each store (nothing is saved) and reports, per store, any failure and every offer the
matcher left out, split into "excluded" (a product word overruled by another word, e.g. "aardbeien jam":
usually right) and "unrecognised" (no product word at all: either something the site doesn't
compare, like bread, or a product name missing from match.PRODUCTS, like "kakifruit").
Exits with status 1 when a store's scraper failed or found nothing.
"""
from __future__ import annotations

import argparse
import json
import sys

from .match import drop_reason
from .models import Offer
from .publish import DEFAULT_STORES
from .run import STORES, Scraper, scrape_store


def audit_offers(offers: list[Offer]) -> dict:
    """How many offers were scraped and kept, and the names left out, by reason (each name once)."""
    dropped: dict[str, list[str]] = {"excluded": [], "unrecognised": []}
    kept = 0
    for offer in offers:
        reason = drop_reason(offer.name, offer.is_frozen)
        if reason is None:
            kept += 1
        elif offer.name not in dropped[reason]:
            dropped[reason].append(offer.name)
    return {"scraped": len(offers), "kept": kept, **dropped}


def check_stores(scrapers: dict[str, tuple[str, Scraper]]) -> dict:
    """Each store's report: its failure, or what audit_offers says about its offers."""
    report = {}
    for key, (label, scrape) in scrapers.items():
        offers, failure = scrape_store(key, label, scrape)
        report[key] = failure or {"name": label, "ok": True, **audit_offers(offers)}
    return report


def problems(report: dict) -> list[str]:
    """Stores whose scraper needs fixing: it failed, or it found no offers at all."""
    found = []
    for key, store in report.items():
        if not store["ok"]:
            found.append(f"{key}: {store['error']}")
        elif store["scraped"] == 0:
            found.append(f"{key}: scraped 0 offers (has the page changed?)")
    return found


def _print_text(report: dict) -> None:
    for key, store in report.items():
        if not store["ok"]:
            print(f"\n== {store['name']}: FAILED: {store['error']}")
            continue
        print(f"\n== {store['name']}: {store['scraped']} scraped, {store['kept']} on the site")
        for reason in ("unrecognised", "excluded"):
            print(f"  {reason} ({len(store[reason])}):")
            for name in store[reason]:
                print(f"    - {name}")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--stores", default=DEFAULT_STORES, help="comma-separated store keys")
    ap.add_argument("--json", action="store_true", help="print the report as JSON")
    args = ap.parse_args(argv)
    keys = [k.strip() for k in args.stores.split(",") if k.strip()]
    unknown = [k for k in keys if k not in STORES]
    if unknown:
        ap.error(f"unknown store(s): {', '.join(unknown)}; choose from {', '.join(STORES)}")
    # Store names have accents ("Qualité"); Windows would otherwise write redirected output in its code page.
    sys.stdout.reconfigure(encoding="utf-8")
    report = check_stores({k: STORES[k] for k in keys})
    if args.json:
        print(json.dumps({"stores": report, "problems": problems(report)}, ensure_ascii=False, indent=2))
    else:
        _print_text(report)
        for problem in problems(report):
            print(f"\nPROBLEM: {problem}")
    return 1 if problems(report) else 0


if __name__ == "__main__":
    sys.exit(main())
