"""Risk flags shown next to every score, and the rules that make a price non-comparable.

Rule of the product: a low price is never shown as "under the going rate" without its
flags. `comparability` decides when the baseline simply does not apply (bare ownership,
a starting bid, a regulated social-housing price, land that is not building land); `risk_flags` lists everything a buyer
should check, whatever the score.
"""
from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Optional

from ..geo import region_of
from ..models import Flag, Listing

UNBUILDABLE_ZONES = {
    "agricultural": "agricultural area",
    "forest": "forest area",
    "nature": "nature area",
    "park": "park area",
    "recreation": "recreation area",
    "industrial": "business or industrial area",
    "community": "area for public facilities",
    "infrastructure": "infrastructure area",
}
ZONING_NOTE = "From the gewestplan/RUP map of Departement Omgeving; informative, not legally binding."
PRIORITY = ["scam", "zoning", "ownership", "regulated", "forced_sale", "flood", "flood_score", "renovation", "auction",
            "low_price", "public_sale", "deadline", "vacancy", "epc"]
LEVEL_ORDER = {"info": 0, "low": 1, "medium": 2, "high": 3}
# Wallonia and Brussels have no renovation duty for buyers like the Flemish one (checked 26 Dec 2026).
EPC_PLANS = {
    "wallonia": "Wallonia has no renovation duty for buyers yet, but plans one for homes bought from 2028. Budget for the works.",
    "brussels": "Brussels wants every home at label E or better by 2033. Budget for the works.",
}
BIDDIT_PHASES = ("announced", "bidding", "closed")   # phases of a notarial online auction (Biddit)
SCAM_WORDS = re.compile(r"whats\s?app|western union|moneygram|deposit before|voorschot|crypto|abroad|buitenland", re.I)


def comparability(listing: Listing) -> Optional[str]:
    """Reason why the asking price cannot be compared with sold prices, or None."""
    if listing.property_type == "other":
        return "No going rate for this type (offices, shops, schools or other special property)."
    if listing.price_kind == "regulated":
        return "Social or affordable-housing sale with buyer conditions and a regulated price: not comparable with market sales."
    plot_only = listing.property_type == "house" and not listing.living_area and listing.plot_area
    if (listing.area is None or listing.area <= 0) and not plot_only:
        return "Area unknown, so there is no price per m2 to compare."
    if listing.ownership == "bare":
        return "Bare ownership only (naakte eigendom): someone else keeps the use, so the price is not a full-ownership price."
    if listing.ownership == "leasehold":
        return "Leasehold or building right (erfpacht/opstal): not comparable with full ownership."
    if listing.property_type == "land" and listing.zoning in UNBUILDABLE_ZONES:
        return f"Zoned as {UNBUILDABLE_ZONES[listing.zoning]}: building-land prices do not apply."
    # A starting price is never a selling price, whatever the sale type (Immoweb interactive sales
    # are listed as private sales with a starting price).
    if listing.price_kind == "starting_bid" or (
            listing.sale_type == "auction" and listing.auction_phase in ("announced", "bidding", None)):
        return "Starting price of a public sale or auction, not a selling price: bidding usually ends higher."
    if listing.price_kind == "minimum_bid":
        return "Minimum bid of a government sale, not a selling price: bidding starts here and usually ends well above it."
    return None


def risk_flags(listing: Listing, score: Optional[float], confidence: str,
               fallback: str, now: Optional[datetime] = None) -> list[Flag]:
    now = now or datetime.now(timezone.utc)
    region = region_of(listing.nis)
    flags: list[Flag] = []
    add = lambda *a: flags.append(Flag(*a))

    # --- zoning
    zone_label = f" ({listing.zoning_name})" if listing.zoning_name else ""
    if listing.zoning in UNBUILDABLE_ZONES:
        zone = UNBUILDABLE_ZONES[listing.zoning]
        if listing.property_type == "land":
            add("zoning", "high", "Not building land",
                f"The plot lies in {zone}{zone_label}. You cannot build a home on it. {ZONING_NOTE}")
        else:
            add("zoning", "medium", f"Home outside a residential zone",
                f"The building lies in {zone}{zone_label}, so it is 'zonevreemd': extensions and rebuilding "
                f"are restricted. {ZONING_NOTE}")
    elif listing.zoning == "other":
        add("zoning", "medium", "Special zoning", f"Zone: {listing.zoning_name or 'unknown'}. Read the plan's rules. {ZONING_NOTE}")
    elif listing.zoning is None:
        add("zoning", "medium", "Zoning not checked", "Look up the zoning plan before relying on building rights.")

    # --- flood: VMM map at the location, and the seller's watertoets scores (A lowest, D highest)
    kinds = {"river": "rivers", "rain": "heavy rain", "sea": "the sea"}
    if listing.flood_zone:
        hits = [kinds.get(k, k) for k in listing.flood_zone.split(",")]
        add("flood", "high" if "sea" in listing.flood_zone or len(hits) > 1 else "medium",
            "In a flood-prone area",
            f"The VMM flood map marks this spot as flood-prone from {', '.join(hits)}. "
            "Ask for the flood report (P- and G-score), check insurance and past floods.")
    worst = max((s for s in (listing.flood_p, listing.flood_g) if s), default=None)
    if worst in ("C", "D"):
        add("flood_score", "high" if worst == "D" else "medium", f"Flood score {worst}",
            f"Parcel score {listing.flood_p or '-'}, building score {listing.flood_g or '-'}.")
    elif worst is None and not listing.flood_zone:
        if region == "flanders":
            add("flood", "low", "Flood scores not given", "Every listing must state the P-score (and G-score); ask for them.")
        else:
            add("flood", "low", "Flood risk not checked", "Look up the address on the regional flood map and ask about past floods.")

    # --- EPC and renovation obligation (residential only)
    if listing.property_type != "land":
        if listing.epc is None:
            add("epc", "medium", "No EPC label", "Every listing must show the EPC label. Ask for it before you bid.")
        elif region != "flanders" and listing.epc in ("E", "F", "G"):
            add("epc", "low" if listing.epc == "E" else "medium", f"Poor energy label (EPC {listing.epc})", EPC_PLANS[region])
        elif listing.epc in ("E", "F", "G"):
            add("renovation", "high", f"Renovation obligation (EPC {listing.epc})",
                "A buyer of a home with label E or F must renovate it to label D or better within 6 years of the deed (fines of €500–5,000).")
        elif listing.epc == "D" and region == "flanders":
            add("epc", "low", "EPC D", "No renovation obligation, but energy costs are above average.")
        if listing.build_year and listing.build_year < 1946 and listing.epc in (None, "E", "F", "G"):
            add("age", "low", f"Built in {listing.build_year}", "Budget for roof, wiring and asbestos checks.")

    # --- sale type and deadline
    if listing.sale_type == "auction":
        when = ""
        if listing.deadline:
            days = (listing.deadline - now).total_seconds() / 86400
            when = f" Bidding ends {listing.deadline:%d %b %Y %H:%M}" + (f" (in {days:.0f} days)." if days >= 0 else " (closed).")
        if listing.auction_phase in BIDDIT_PHASES:
            add("auction", "medium", f"Online auction ({listing.auction_phase})",
                "Notarial online auction: the price shown is the starting bid. Bidding runs 8 days, a late bid "
                "extends it by 5 minutes, bids are binding, there is no loan condition and the price is due "
                "within about 6 weeks." + when)
        else:
            # Phase unknown: could be a notary's room sale or any online auction, so no Biddit rules.
            add("auction", "medium", "Public sale",
                "Sold at a public sale (notary or online auction). The price shown is a starting price; the "
                "final price is usually higher. Read the sale conditions: bids are binding and costs are "
                "higher than for a private sale." + when)
    elif listing.sale_type == "public_sale":
        detail = ("Sold by a public body to the highest bidder under its own procedure. "
                  + ("The price shown is the minimum bid; the final price is usually higher. " if listing.price_kind == "minimum_bid" else "")
                  + "Bids are written and binding; read the sale conditions.")
        if listing.deadline:
            days = (listing.deadline - now).total_seconds() / 86400
            detail += f" Bids close {listing.deadline:%d %b %Y}" + (f" (in {days:.0f} days)." if days >= 0 else " (closed).")
        add("public_sale", "medium", "Government sale, minimum bid" if listing.price_kind == "minimum_bid" else "Government sale", detail)
    elif listing.sale_type == "forced_sale":
        add("forced_sale", "high", "Forced sale after seizure",
            "Check the mortgage certificate for liens and whether occupants must leave.")
    if listing.deadline and listing.sale_type != "auction":
        days = (listing.deadline - now).total_seconds() / 86400
        if 0 <= days <= 14:
            add("deadline", "medium", "Offer deadline soon", f"Offers close on {listing.deadline:%d %b %Y}.")

    if listing.status == "option":
        add("option", "medium", "Under option", "Someone holds an option on this property; it may be sold already.")
    if listing.property_type == "house" and not listing.living_area and listing.plot_area:
        add("living_area", "low", "Living area not published",
            "The going rate assumes a typical house in this municipality, adjusted for plot size only. Treat the score as rough.")

    # --- title and ownership
    if listing.ownership == "bare":
        add("ownership", "high", "Bare ownership only", "You buy the property without the right to use it until the usufruct ends.")
    elif listing.ownership == "leasehold":
        add("ownership", "high", "Leasehold or building right", "Ownership is limited in time; check the remaining term.")
    if listing.price_kind == "regulated":
        add("regulated", "medium", "Buyer conditions apply",
            "Sold under social or affordable-housing rules (income, ownership or local-ties conditions). "
            "The price is regulated and not a market price.")

    # --- vacancy / neglect register
    if listing.on_vacancy_register:
        add("vacancy", "medium", "On a vacancy or neglect register",
            "Municipal levy until the building is renovated and in use; check the exemption rules for new owners.")

    # --- price signals
    if score is not None and score >= 0.35 and (listing.location_precision == "municipality" or SCAM_WORDS.search(listing.description)):
        add("scam", "high", "Possible scam listing",
            "Far below the going rate and no exact address or unusual payment wording. Never pay before a visit and a notary.")
    elif score is not None and score >= 0.20:
        add("low_price", "medium", "Unusually low price",
            "Find out why before you visit: condition, rights of way, occupation, zoning or a typo in the price.")

    # --- data quality
    if confidence == "low" or fallback != "none":
        where = "nearby municipalities" if fallback == "neighbours" else "the province"
        add("thin_data", "low", "Thin price data",
            f"Few recent sales here; the going rate leans on {where}." if fallback != "none"
            else "Few recent sales here; treat the score as indicative.")
    if region != "flanders" and score is not None:
        add("region", "low", "Rougher estimate outside Flanders",
            "Prices come from local sales, but the corrections for size, energy label and age were set for Flemish homes.")
    if listing.location_precision != "address":
        add("location", "low", "Approximate location", "The pin shows the street or municipality, not the exact address.")

    flags.sort(key=lambda f: (-LEVEL_ORDER[f.level], PRIORITY.index(f.code) if f.code in PRIORITY else len(PRIORITY)))
    return flags


def risk_level(flags: list[Flag]) -> str:
    top = max((LEVEL_ORDER[f.level] for f in flags), default=0)
    return "high" if top == 3 else "medium" if top == 2 else "low"
