"""Total purchase cost: registration duties plus notary costs (Flanders, 2026).

Every rate lives in RULES with its source, so it can be re-verified in one place.
Two duty scenarios are always shown, because the reduced rate depends on the buyer.
Sources (checked 25 Nov 2026):
- 12 % general rate: https://www.vlaanderen.be/algemeen-tarief-in-het-verkooprecht
- 2 % only own home (not building land, full ownership, natural persons):
  https://www.vlaanderen.be/verlaagd-tarief-in-het-verkooprecht-voor-de-aankoop-van-de-enige-eigen-woning
- 3 % announced from 1 Jan 2027 (SP 26021, not yet a decree): https://www.vlaanderen.be/vlaamse-belastingdienst/sp26021
- Notary scales J / Jbis and admin costs, Royal Decree 16 Dec 1950, consolidated 9 Feb 2026:
  https://www.notaris.be/sites/default/files/files/2026-02/20260209%20-%20Tariefbesluit%20geconsolideerde%20versie%20NL_0.pdf
Check a real case with the notaries' calculator; disbursements are an estimate.
"""
from __future__ import annotations

from typing import Optional

_BREAKS = [7_500, 10_000, 12_500, 15_495, 18_595, 186_005, 249_905, None]
RULES = {
    "duties_standard": 0.12,
    "duties_own_home": 0.02,
    "duties_own_home_2027": 0.03,
    "notary_scale": {
        "J": {"fixed": 285.0, "rates": [0.025, 0.025, 0.0175, 0.0171, 0.0114, 0.0057, 0.0020, 0.0020]},
        "Jbis": {"fixed": 257.0, "rates": [0.025, 0.025, 0.020, 0.015, 0.005, 0.00485, 0.0030, 0.0020]},
    },
    "notary_admin_costs": 855.0,       # flat, per sale deed, excl. VAT
    "vat": 0.21,
    "disbursements_estimate": 350.0,   # searches, mortgage office, "recht op geschrift" (estimate)
    "public_sale_extra": 0.15,         # buyer costs on top of the price at an auction, at 12 % duties (approx.)
    "verified": "2026-11-25",
}


def notary_fee(price: float, scale: str = "J") -> float:
    sc = RULES["notary_scale"][scale]
    fee, lower = sc["fixed"], 0.0
    for upper, rate in zip(_BREAKS, sc["rates"]):
        top = price if upper is None else min(price, upper)
        if top > lower:
            fee += (top - lower) * rate
        if upper is None or price <= upper:
            break
        lower = upper
    return fee


def notary_costs(price: float, scale: str = "J") -> dict:
    fee = notary_fee(price, scale)
    admin = RULES["notary_admin_costs"]
    vat = (fee + admin) * RULES["vat"]
    disb = RULES["disbursements_estimate"]
    parts = {"fee": round(fee), "admin": round(admin), "vat": round(vat), "disbursements": round(disb)}
    return {"scale": scale, **parts, "total": sum(parts.values())}   # the shown parts add up


def total_cost(price: float, property_type: str, sale_type: str = "private",
               stated_pct: Optional[float] = None) -> dict:
    """Costs on top of the price, for the standard and the only-own-home scenario.

    stated_pct: the cost provision the seller publishes (e.g. 0.14 at government sales).
    """
    scenarios = []
    if stated_pct:
        scenarios.append({"key": "stated", "label": f"Cost provision stated by the seller ({stated_pct * 100:.0f} %)",
                          "rate": stated_pct, "duties": None, "notary": None,
                          "total": round(price * (1 + stated_pct)), "extra_pct": stated_pct})
    if sale_type in ("auction", "forced_sale") and not stated_pct:
        extra = round(price * RULES["public_sale_extra"])
        scenarios.append({"key": "public_sale", "label": "Public sale, standard rate", "rate": RULES["duties_standard"],
                          "duties": None, "notary": None, "total": round(price + extra),
                          "extra_pct": RULES["public_sale_extra"]})
        note = ("Public sales cost more than private ones: roughly 15 % on top at the 12 % rate. "
                "The sale conditions give the exact percentage.")
        return {"price": round(price), "scenarios": scenarios, "note": note, "verified": RULES["verified"]}

    for key, label, scale in (("duties_standard", "Standard rate (12 %)", "J"),
                              ("duties_own_home", "Only own home (2 %)", "Jbis")):
        if key == "duties_own_home" and property_type == "land":
            continue                                   # building land never gets the reduced rate
        notary = notary_costs(price, scale)
        duties = round(price * RULES[key])
        scenarios.append({"key": key, "label": label, "rate": RULES[key], "duties": duties,
                          "notary": notary, "total": round(price + duties + notary["total"]),
                          "extra_pct": round((duties + notary["total"]) / price, 4)})
    note = ("Estimate. The 2 % rate needs conditions (only home, full ownership, live there) and is "
            "announced to become 3 % for agreements from 1 Jan 2027. New builds pay VAT instead.")
    if property_type == "land":
        note = "Estimate. Building land always pays 12 %; the reduced rate does not apply."
    return {"price": round(price), "scenarios": scenarios, "note": note, "verified": RULES["verified"]}
