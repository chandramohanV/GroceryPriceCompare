"""Dirk NL offers scraper.

dirk.nl is a Nuxt site: the offers page embeds its offers in ``__NUXT_DATA__``
(decoded by ``devalue.py``), so one plain HTTP request is enough. An offer can
cover several products ("Kesbeke tafelzuren": three jars), which Dirk calls
articles; the pack size and picture come from those. Dirk's offer week runs
Wednesday to Tuesday.
"""
from __future__ import annotations

import re
from typing import Optional

from ..devalue import payload_from_html
from ..models import Offer
from ..web import fetch_page

LABEL = "Dirk"
BASE = "https://www.dirk.nl"
OFFERS_URL = f"{BASE}/aanbiedingen"
IMAGE_BASE = "https://web-fileserver.dirk.nl/"
OFFERS_KEY = "offers-currentOffers"


class DirkPageChanged(RuntimeError):
    """The page no longer has the embedded offers data this scraper reads."""


def raw_offers(page: str) -> list[dict]:
    """The offer objects in the page, each once (an offer can be shown in several sections)."""
    try:
        sections = payload_from_html(page)["data"][OFFERS_KEY]
        offers = [offer for section in sections for offer in section["offers"]]
    except (KeyError, TypeError, ValueError) as e:
        raise DirkPageChanged(f"Dirk offers data has an unexpected shape ({e!r}); "
                              "update scraper/stores/dirk.py") from e
    unique = {}
    for offer in offers:
        unique.setdefault(offer.get("offerId"), offer)
    return list(unique.values())


def product_links(page: str) -> dict[int, str]:
    """Product id -> product page, from the links on the offers page."""
    return {int(product_id): BASE + path
            for path, product_id in re.findall(r'href="(/boodschappen/[^"]*/(\d+))"', page)}


FROZEN_DEPARTMENT = "Diepvries"


def _articles(offer: dict) -> list[dict]:
    """The offer's articles that carry product information (some offers list none)."""
    return [a for a in offer.get("articles") or [] if a and a.get("productInformation")]


def _shared_packaging(products: list[dict]) -> Optional[str]:
    """The pack size when every product in the offer has the same one."""
    sizes = {p.get("packaging") for p in products}
    return sizes.pop() if len(sizes) == 1 else None


def _date(timestamp: Optional[str]) -> Optional[str]:
    return timestamp[:10] if timestamp else None


def _prices(offer: dict, only: Optional[dict]) -> tuple[Optional[float], Optional[float]]:
    """Offer and regular price (0 means "not shown").

    With a single article, its own prices are used: they belong to its pack size,
    while the offer's headline price can be for a different pack (witlof: €0.99
    on the offer, €1.98 for the 1 kg product). An offer covering several articles
    gives its regular price as a range; the lowest end is used.
    """
    if only and only.get("offerPrice"):
        return only["offerPrice"], only.get("normalPrice") or None
    return offer.get("actionPrice") or None, offer.get("minPrice") or None


def parse_offer(offer: dict, links: dict[int, str]) -> Offer:
    articles = _articles(offer)
    products = [a["productInformation"] for a in articles]
    only = articles[0] if len(articles) == 1 else None
    image = only["productInformation"].get("image") if only else None
    price, normal = _prices(offer, only)
    return Offer(
        store="dirk",
        id=str(offer.get("offerId")),
        name=(offer.get("description") or "").strip(),
        image=IMAGE_BASE + image if image else None,
        url=(links.get(only.get("productId")) if only else None) or OFFERS_URL,
        price=price,
        old_price=normal if normal and price and normal > price else None,
        quantity_text=_shared_packaging(products),
        valid_from=_date(offer.get("disclaimerStartDate")),
        valid_to=_date(offer.get("disclaimerEndDate")),
        is_frozen=any(p.get("department") == FROZEN_DEPARTMENT for p in products),
    )


def parse_html(page: str) -> list[Offer]:
    links = product_links(page)
    return [parse_offer(offer, links) for offer in raw_offers(page)]


def scrape() -> list[Offer]:
    return parse_html(fetch_page(OFFERS_URL))
