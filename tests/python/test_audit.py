"""Tests for the weekly offer check (scraper/audit.py) and the matcher's drop reasons."""
import pytest

from scraper import audit
from scraper.match import drop_reason
from scraper.models import Offer


@pytest.mark.parametrize("name,is_frozen,reason", [
    ("AH Elstar appels", False, None),             # kept
    ("Appelsap", False, "unrecognised"),           # one word: no whole product word in it
    ("Aardbeien jam", False, "excluded"),
    ("Volkoren brood", False, "unrecognised"),     # no product word at all
    ("Iglo spinazie", True, None),                 # frozen vegetables
])
def test_drop_reason(name, is_frozen, reason):
    assert drop_reason(name, is_frozen) == reason


def _offer(name, **fields):
    return Offer(store="dirk", id=name, name=name, **fields)


def test_audit_sorts_dropped_offers_by_reason():
    report = audit.audit_offers([_offer("Hollandse spruiten"), _offer("Aardbeien jam"), _offer("Volkoren brood")])
    assert report == {"scraped": 3, "kept": 1, "excluded": ["Aardbeien jam"], "unrecognised": ["Volkoren brood"]}


def test_audit_lists_each_name_once_in_order():
    report = audit.audit_offers([_offer("Brood"), _offer("Brood"), _offer("Aardbeien jam")])
    assert report["unrecognised"] == ["Brood"]


def test_check_stores_reports_a_broken_scraper_without_stopping():
    def broken():
        raise RuntimeError("page changed")
    report = audit.check_stores({"dirk": ("Dirk", broken), "lidl": ("Lidl", lambda: [_offer("Bananen")])})
    assert report["dirk"]["ok"] is False and "page changed" in report["dirk"]["error"]
    assert report["lidl"] == {"name": "Lidl", "ok": True, "scraped": 1, "kept": 1, "excluded": [], "unrecognised": []}


def test_a_store_that_finds_nothing_counts_as_a_problem():
    report = audit.check_stores({"jumbo": ("Jumbo", lambda: [])})
    assert audit.problems(report) == ["jumbo: scraped 0 offers (has the page changed?)"]


def test_problems_name_failed_stores():
    report = {"dirk": {"name": "Dirk", "ok": False, "error": "DirkPageChanged: x"},
              "lidl": {"name": "Lidl", "ok": True, "scraped": 5, "kept": 2, "excluded": [], "unrecognised": []}}
    assert audit.problems(report) == ["dirk: DirkPageChanged: x"]
