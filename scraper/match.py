"""Recognise supermarket products in Dutch product names and group them.

Covers fruit, vegetables, meat, fish, dairy & eggs, cereals, coffee and frozen food. Each
store names products differently ("QUALITÉ SUISSE Jonagold appels" vs
"AH Elstar appels 1 kg"). We map every name to a canonical product using a
vocabulary of Dutch words, matched on whole words so that e.g. "appelsap"
or "appeltaart" are *not* treated as apples.

Frozen food is recognised from the store's own label (its frozen aisle or seal, see
``Offer.is_frozen``), because names rarely say so ("Aviko", "Magnum"); such offers are grouped
with ``FROZEN_PRODUCTS`` so frozen spinach is never compared with fresh spinach.
"""
from __future__ import annotations

import re
import unicodedata
from typing import Optional

# canonical name -> (category, [words/phrases as they appear in names])
# Longer phrases are matched first, so "zoete aardappel" wins over "aardappel".
PRODUCTS: dict[str, tuple[str, list[str]]] = {
    # --- fruit ---
    "Appels": ("fruit", ["appel", "appels", "elstar", "jonagold", "jonagored", "goudrenet",
                          "appeltjes", "pink lady", "granny smith", "kanzi", "junami", "braeburn", "gala", "fuji",
                          "evelina", "tasty red", "red prince", "rode boskoop"]),
    "Peren": ("fruit", ["peer", "peren", "conference", "doyenne", "gieser wildeman", "stoofperen"]),
    "Bananen": ("fruit", ["banaan", "bananen"]),
    "Sinaasappels": ("fruit", ["sinaasappel", "sinaasappels", "sinaasappelen", "handsinaasappels",
                                "handsinaasappelen", "perssinaasappels", "perssinaasappelen"]),
    "Mandarijnen": ("fruit", ["mandarijn", "mandarijnen", "clementine", "clementines", "nectarijn mandarijn"]),
    "Citroenen": ("fruit", ["citroen", "citroenen"]),
    "Limoenen": ("fruit", ["limoen", "limoenen"]),
    "Grapefruit": ("fruit", ["grapefruit", "grapefruits"]),
    "Druiven": ("fruit", ["druif", "druiven"]),
    "Aardbeien": ("fruit", ["aardbei", "aardbeien"]),
    "Blauwe bessen": ("fruit", ["blauwe bessen", "blauwebessen", "bosbessen"]),
    "Rode bessen": ("fruit", ["rode bessen", "rode aalbessen", "aalbessen"]),
    "Frambozen": ("fruit", ["framboos", "frambozen"]),
    "Bramen": ("fruit", ["braam", "bramen"]),
    "Kiwi's": ("fruit", ["kiwi", "kiwis", "kiwi's", "kiwi gold"]),
    "Mango": ("fruit", ["mango", "mango's", "mangos"]),
    "Ananas": ("fruit", ["ananas"]),
    "Meloen": ("fruit", ["meloen", "meloenen", "watermeloen", "galiameloen", "cantaloupe"]),
    "Avocado": ("fruit", ["avocado", "avocado's", "avocados"]),
    "Granaatappel": ("fruit", ["granaatappel", "granaatappels", "granaatappelpitjes"]),
    "Perziken & nectarines": ("fruit", ["perzik", "perziken", "nectarine", "nectarines", "nectarijn", "nectarijnen"]),
    "Pruimen": ("fruit", ["pruim", "pruimen"]),
    "Kersen": ("fruit", ["kers", "kersen"]),
    "Passievrucht": ("fruit", ["passievrucht", "passievruchten"]),
    "Kaki": ("fruit", ["kaki", "kakifruit", "sharonfruit", "persimmon"]),
    # --- groente ---
    "Zoete aardappels": ("groente", ["zoete aardappel", "zoete aardappels", "zoete aardappelen", "bataat"]),
    "Aardappels": ("groente", ["aardappel", "aardappels", "aardappelen", "krieltjes", "kruimige aardappelen"]),
    "Tomaten": ("groente", ["tomaat", "tomaten", "cherrytomaten", "snoeptomaten", "trostomaten", "romatomaten",
                           "snacktomaten", "tomaatjes", "tomatenmix"]),
    "Komkommer": ("groente", ["komkommer", "komkommers", "minikomkommers"]),
    "Paprika": ("groente", ["paprika", "paprika's", "paprikas", "puntpaprika", "puntpaprika's", "paprikamix"]),
    "Uien": ("groente", ["ui", "uien", "rode uien", "sjalot", "sjalotten", "bosui"]),
    "Knoflook": ("groente", ["knoflook"]),
    "Wortels": ("groente", ["wortel", "wortels", "wortelen", "winterpeen", "peen", "bospeen", "worteltjes"]),
    "Broccoli": ("groente", ["broccoli", "broccolini"]),
    "Bloemkool": ("groente", ["bloemkool", "bloemkoolroosjes"]),
    "Spruiten": ("groente", ["spruiten", "spruitjes"]),
    "Boerenkool": ("groente", ["boerenkool"]),
    "Rode kool": ("groente", ["rode kool", "rodekool"]),
    "Witte kool": ("groente", ["witte kool", "wittekool", "spitskool", "savooiekool", "chinese kool"]),
    "Witlof": ("groente", ["witlof"]),
    "Prei": ("groente", ["prei"]),
    "Courgette": ("groente", ["courgette", "courgettes"]),
    "Aubergine": ("groente", ["aubergine", "aubergines"]),
    "Champignons": ("groente", ["champignon", "champignons", "kastanjechampignons", "paddenstoelen",
                                    "oesterzwammen"]),
    "Pompoen": ("groente", ["pompoen", "flespompoen", "butternut", "hokkaido"]),
    "Sla": ("groente", ["sla", "ijsbergsla", "kropsla", "rucola", "veldsla", "romaine", "little gem", "slamix"]),
    "Spinazie": ("groente", ["spinazie"]),
    "Andijvie": ("groente", ["andijvie"]),
    "Sperziebonen": ("groente", ["sperziebonen", "boontjes", "snijbonen", "haricots verts"]),
    "Asperges": ("groente", ["asperge", "asperges"]),
    "Mais": ("groente", ["maiskolf", "maiskolven", "suikermais"]),
    "Bieten": ("groente", ["biet", "bieten", "rode bieten"]),
    "Selderij": ("groente", ["selderij", "bleekselderij", "knolselderij"]),
    "Venkel": ("groente", ["venkel"]),
    "Radijs": ("groente", ["radijs", "radijsjes"]),
    "Pastinaak": ("groente", ["pastinaak"]),
    "Peultjes": ("groente", ["peultjes", "sugar snaps"]),
    # --- vlees ---
    "Gehakt": ("vlees", ["gehakt", "rundergehakt", "varkensgehakt", "half om half gehakt",
                         "kipgehakt", "gehaktballen", "slavink", "slavinken"]),
    "Kipfilet": ("vlees", ["kipfilet", "kipfilets", "kippenfilet", "kipfiletreepjes", "kipreepjes",
                           "kipschnitzel", "kipschnitzels", "kipfilethaasjes", "kipfiletblokjes"]),
    "Kippendijen": ("vlees", ["kipdij", "kipdijen", "kipdijfilet", "kippendijen", "dijfilet"]),
    "Kippenpoten": ("vlees", ["kippenpoten", "kippenbouten", "drumsticks", "kipdrumsticks",
                              "kipkluifjes", "scharrelkipkluifjes", "kippenvleugels", "kipvleugels"]),
    "Hele kip": ("vlees", ["hele kip", "braadkip"]),
    "Rundvlees": ("vlees", ["rundvlees", "biefstuk", "biefstukken", "entrecote", "ribeye",
                            "ossenhaas", "sukade", "riblappen", "runderlappen", "stoofvlees",
                            "rosbief", "tartaar", "tartaartjes",
                             "kogelbiefstuk", "sukadelappen", "stoofvleesblokjes"]),
    "Varkensvlees": ("vlees", ["varkensvlees", "varkenshaas", "varkensfilet", "karbonade",
                               "karbonades", "speklappen", "hamlappen", "procureur",
                               "varkenshaasjes", "schnitzel", "schnitzels", "spareribs",
                                  "varkensfiletlapjes", "schouderkarbonade"]),
    "Spek": ("vlees", ["spek", "spekjes", "spekblokjes", "spekreepjes", "ontbijtspek", "bacon", "katenspek"]),
    "Worst": ("vlees", ["worst", "worstjes", "rookworst", "braadworst", "braadworstjes",
                        "knakworst", "knakworstjes", "chipolata", "saucijzen",
                        "worsten", "knakworsten", "braadworsten", "kiprookworst"]),
    "Vleeswaren": ("vlees", ["vleeswaren", "ham", "achterham", "beenham", "schouderham", "salami",
                             "filet americain", "cervelaat", "boterhamworst", "leverworst",
                             "fricandeau", "rookvlees", "pastrami", "yorkham", "serranoham", "serrano",
                             "ossenworst", "grillworst", "goudsalami"]),
    "Hamburgers": ("vlees", ["hamburger", "hamburgers", "runderburger", "runderburgers"]),
    "Shoarma": ("vlees", ["shoarma", "kip shoarma", "kipshoarma", "scharrelkipshoarma"]),
    "Lamsvlees": ("vlees", ["lamsvlees", "lamsrack", "lamsrackjes", "lamskoteletten", "lamsbout"]),
    # --- vis ---
    "Zalm": ("vis", ["zalm", "zalmfilet", "zalmfilets", "zalmmoten", "gerookte zalm", "zalmsnippers"]),
    "Kabeljauw": ("vis", ["kabeljauw", "kabeljauwfilet", "kabeljauwfilets", "kabeljauwburgers",
                          "skrei"]),
    "Witvis": ("vis", ["witvis", "witvisfilet", "koolvis", "koolvisfilet", "pangasius", "tilapia",
                       "schol", "scholfilet", "wijting", "heek", "pollak", "tongfilet",
                       "pangasiusfilet", "pangasiusfilets"]),
    "Garnalen": ("vis", ["garnalen", "garnaal", "noordzeegarnalen", "gamba", "gambas", "gamba's",
                         "scampi", "scampi's", "tijgergarnalen"]),
    "Tonijn": ("vis", ["tonijn", "tonijnsteak", "tonijnsteaks", "tonijnstukken", "tonijnfilet"]),
    "Haring & makreel": ("vis", ["haring", "haringen", "maatjes", "maatjesharing", "zure haring",
                                 "rolmops", "makreel", "makreelfilet"]),
    "Vissticks": ("vis", ["vissticks", "visstick", "lekkerbekje", "lekkerbekjes", "kibbeling",
                          "visburgers"]),
    "Mosselen": ("vis", ["mosselen", "mossel"]),
    # --- zuivel & eieren ---
    "Melk": ("zuivel", ["melk", "halfvolle melk", "volle melk", "magere melk", "karnemelk",
                        "lactosevrije melk", "houdbare melk"]),
    "Yoghurt": ("zuivel", ["yoghurt", "griekse yoghurt", "turkse yoghurt", "skyr", "yoghurtdrank"]),
    "Kwark": ("zuivel", ["kwark", "magere kwark", "volle kwark"]),
    "Vla & pudding": ("zuivel", ["vla", "vanillevla", "pudding", "griesmeelpudding", "toetje",
                                 "toetjes"]),
    "Kaas": ("zuivel", ["kaas", "goudse kaas", "goudse", "jong belegen", "belegen", "extra belegen",
                        "oude kaas", "gouda", "kaasplakken", "geraspte kaas", "mozzarella",
                        "burrata", "brie", "camembert", "feta", "parmezaan", "parmigiano", "mascarpone", "cheddar",
                        "geitenkaas", "leerdammer", "old amsterdam", "roomkaas", "smeerkaas",
                        "roombrie", "ovencamembert", "gruyere", "milner", "philadelphia"]),
    "Boter": ("zuivel", ["boter", "roomboter", "grasboter", "halvarine", "margarine"]),
    "Room": ("zuivel", ["room", "slagroom", "kookroom", "zure room", "creme fraiche"]),
    "Eieren": ("zuivel", ["ei", "eieren", "scharreleieren", "vrije uitloop eieren", "kippeneieren",
                          "biologische eieren"]),
    # --- ontbijtgranen ---
    "Havermout": ("granen", ["havermout", "havervlokken", "brinta", "porridge"]),
    "Muesli & granola": ("granen", ["muesli", "granola", "cruesli", "crunchy muesli"]),
    "Cornflakes & cereals": ("granen", ["cornflakes", "ontbijtgranen", "cereals", "special k",
                                        "cheerios", "chocapic", "frosties", "rice krispies",
                                        "coco pops", "smacks"]),
    # --- koffie ---
    "Koffie": ("koffie", ["koffie", "filterkoffie", "snelfilterkoffie", "gemalen koffie",
                          "oploskoffie", "instant koffie"]),
    "Koffiebonen": ("koffie", ["koffiebonen", "espressobonen", "hele bonen"]),
    "Koffiecups & pads": ("koffie", ["koffiecups", "koffiecapsules", "koffiepads", "capsules",
                                     "cups", "pads", "nespresso", "dolce gusto", "senseo"]),
}

FROZEN = "diepvries"
CATEGORIES = ("fruit", "groente", "vlees", "vis", "zuivel", "granen", "koffie", FROZEN)

# Frozen products by their own words, checked first ("rundvlees bitterballen" are snacks, not
# beef). Words of 4+ letters also match inside compounds ("crunchfriet", "champignonschnitzels").
FROZEN_PRODUCTS: dict[str, list[str]] = {
    "Diepvries friet & aardappel": ["friet", "frites", "patat", "aviko", "rosti", "wedges",
                                    "aardappelkroketjes", "aardappelpartjes"],
    "Diepvries snacks": ["kroket", "kroketten", "kroketjes", "croquetten", "bitterbal", "bitterballen",
                         "frikandel", "frikandellen", "loempia", "loempia's", "kipcorn", "kaassouffle",
                         "hapjes", "bites", "gyoza", "spring rolls", "springrolls", "mexicano",
                         "bamischijf", "nasischijf", "chicken wings", "nuggets", "snacks"],
    "IJs": ["ijs", "roomijs", "ijsjes", "magnum", "cornetto", "ben & jerry's", "sorbet", "waterijs"],
    "Diepvriespizza": ["pizza", "pizza's", "big americans", "ristorante"],
    "Diepvriesmaaltijden": ["maaltijd", "maaltijden", "meals", "ovenschotel", "lasagne", "stamppot"],
    "Diepvries vlees & kip": ["kip", "schnitzel", "kipburger", "kipburgers", "chicken"],
}
# Otherwise the fresh vocabulary decides: frozen "snijbonen" are frozen vegetables.
FROZEN_BY_FRESH_CATEGORY = {
    "groente": "Diepvriesgroenten", "fruit": "Diepvriesfruit",
    "vlees": "Diepvries vlees & kip", "vis": "Diepvries vis",
}
# A promotion in the frozen aisle that isn't food, e.g. AH's "korting op bezorging".
_EXCLUDE_FROZEN = {"bezorging", "hondenvoer", "kattenvoer"}

# Words that mean the product is something else (a pastry, a meal, a non-food
# item), whatever category it would otherwise match.
EXCLUDE_ALWAYS = {
    "taart", "taartje", "gebak", "cake", "vlaai", "vlaaitje", "koek", "koeken", "donut",
    "chips", "snoep", "chocolade", "pizza", "soep", "saus", "croissant", "tosti", "wrap",
    "wraps", "broodje", "broodjes", "maaltijd", "shampoo", "zeep", "kaars", "geur", "plant",
    "conifeer", "zaad", "zaden", "pencee", "hondenvoer", "kattenvoer", "hond", "honden",
    "kat", "katten", "spray", "reiniger", "bowl", "staaf", "bollen",
}
# Produce whose name contains an exclusion word without being that thing: snack tomatoes and
# snack vegetables are "snoep" (sweets) only in name.
_NOT_EXCLUSIONS = {"snoeptomaten", "snoeptomaatjes", "snoepgroente", "snoepgroenten"}
_EXCLUDE_PRODUCE = {
    "sap", "jam", "smoothie", "siroop", "moes", "compote", "yoghurt", "kwark", "ijs", "drank",
    "limonade", "thee", "bier", "wijn", "gedroogd", "gedroogde", "chutney", "kaas", "frites",
    "patat", "puree", "olie", "azijn", "stroop", "mix voor", "bakmix", "diepvries",
    "perensap", "olijven", "fruitcocktail", "piccalilly", "drink",
}
_EXCLUDE_NOT_ANIMAL = {
    "vega", "vegan", "vegetarisch", "vegetarische", "plantaardig", "plantaardige", "salade",
}
# Ready-made meat products: cold cuts, filled schnitzels, potato dishes, filled pitas
_EXCLUDE_PREPARED_MEAT = {"gebraden", "cordon", "aardappel", "pita"}
# Extra exclusions per category, on top of EXCLUDE_ALWAYS.
EXCLUDE_BY_CATEGORY: dict[str, set[str]] = {
    "fruit": _EXCLUDE_PRODUCE,
    "groente": _EXCLUDE_PRODUCE,
    "vlees": _EXCLUDE_NOT_ANIMAL | _EXCLUDE_PREPARED_MEAT,
    "vis": _EXCLUDE_NOT_ANIMAL,
    "zuivel": _EXCLUDE_NOT_ANIMAL | {"ijs", "choco"},
    "granen": {"reep", "repen", "yoghurt"},
    "koffie": {"ijs", "likeur", "apparaat", "machine", "mok", "beker", "filters"},
}


def _norm(text: str) -> str:
    text = unicodedata.normalize("NFKD", text.lower())
    text = "".join(c for c in text if not unicodedata.combining(c))
    text = text.replace("’", "'")
    return " " + re.sub(r"[^a-z0-9']+", " ", text).strip() + " "


_PHRASES: list[tuple[str, str]] = sorted(
    ((f" {_norm(p).strip()} ", canon) for canon, (_, ps) in PRODUCTS.items() for p in ps),
    key=lambda x: -len(x[0]),
)


def _mentions(normalized_name: str, words) -> bool:
    """True if the name contains one of the words, also inside compounds
    such as "kruimelvlaaitje", "appeltaart" or "tomatensoep"."""
    if any(f" {_norm(w).strip()} " in normalized_name for w in words):
        return True
    long_words = [_norm(w).strip() for w in words if " " not in w and len(w) >= 4]
    return any(w in token for token in normalized_name.split() for w in long_words)


def _without_safe_compounds(normalized_name: str) -> str:
    kept = [token for token in normalized_name.split() if token not in _NOT_EXCLUSIONS]
    return " " + " ".join(kept) + " "


def _fresh_product(normalized_name: str) -> Optional[str]:
    return next((canon for phrase, canon in _PHRASES if phrase in normalized_name), None)


def _classify_fresh(n: str) -> Optional[tuple[str, str]]:
    product = _fresh_product(n)
    if product is None:
        return None
    category = PRODUCTS[product][0]
    if _mentions(_without_safe_compounds(n), EXCLUDE_ALWAYS | EXCLUDE_BY_CATEGORY[category]):
        return None
    return product, category


def _classify_frozen(n: str) -> Optional[tuple[str, str]]:
    if _mentions(n, _EXCLUDE_FROZEN):
        return None
    product = next((canon for canon, words in FROZEN_PRODUCTS.items() if _mentions(n, words)), None)
    if product is None:
        fresh = _fresh_product(n)
        category = PRODUCTS[fresh][0] if fresh else None
        is_vegetarian_meat = category in ("vlees", "vis") and _mentions(n, _EXCLUDE_NOT_ANIMAL)
        product = None if is_vegetarian_meat else FROZEN_BY_FRESH_CATEGORY.get(category)
    return (product, FROZEN) if product else None


def classify(name: str, is_frozen: bool = False) -> Optional[tuple[str, str]]:
    """Return (canonical_product, category), or None if it isn't a product we compare.

    ``is_frozen``: the store files the offer as frozen food, so it goes in the frozen category.
    """
    n = _norm(name)
    return _classify_frozen(n) if is_frozen or _mentions(n, {FROZEN}) else _classify_fresh(n)


def drop_reason(name: str, is_frozen: bool = False) -> Optional[str]:
    """Why classify() leaves a name out: None when it is kept, "excluded" when a product word is
    overruled by a word saying it's something else ("aardbeien jam"), "unrecognised" when no product
    word is found at all (bread, or a product name missing from PRODUCTS)."""
    if classify(name, is_frozen):
        return None
    return "excluded" if _fresh_product(_norm(name)) else "unrecognised"


def variety(name: str, product: str) -> Optional[str]:
    """Best-effort variety/brand hint (e.g. "Jonagold") for display."""
    if product not in PRODUCTS:  # frozen groups have no varieties
        return None
    n = _norm(name)
    for p in PRODUCTS[product][1]:
        p_n = f" {_norm(p).strip()} "
        if p_n in n and p_n.strip() not in (product.lower(), product.lower().rstrip("s")):
            if p_n.strip() not in {"appel", "appels", "peer", "peren", "banaan", "bananen"}:
                return p.title()
    return None
