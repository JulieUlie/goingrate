"""Total purchase cost: registration duties plus notary costs (Belgium, 2026).

Every rate lives in RULES with its source, so it can be re-verified in one place.
Two duty scenarios are always shown, because the reduced rate depends on the buyer.
Sources (checked 25 Nov 2026):
- 12 % general rate: https://www.vlaanderen.be/algemeen-tarief-in-het-verkooprecht
- 3 % only own home for sales agreements from 1 Jan 2027, 2 % before (not building land, full ownership, natural
  persons); the page says the Flemish Parliament decided this on 17 December (checked 1 Jan 2027):
  https://www.vlaanderen.be/verlaagd-tarief-in-het-verkooprecht-voor-de-aankoop-van-de-enige-eigen-woning
- The agreement date decides which rate applies (SP 26021): https://www.vlaanderen.be/vlaamse-belastingdienst/sp26021
- Wallonia 12.5 %, 3 % for the only own home (also building land for it), since 1 Jan 2025 (checked 26 Dec 2026):
  https://www.notaire.be/actualites/reduction-des-droits-denregistrement-en-wallonie-3-approuve-au-parlement
- Brussels 12.5 %, first EUR 200,000 free for the own home up to EUR 600,000; for building land EUR 100,000 up to
  EUR 300,000 (checked 26 Dec 2026): https://be.brussels/fr/impots-financement/immobilier-comment-fonctionne-le-nouvel-abattement
- Notary scales J / Jbis and admin costs, Royal Decree 16 Dec 1950, consolidated 9 Feb 2026:
  https://www.notaris.be/sites/default/files/files/2026-02/20260209%20-%20Tariefbesluit%20geconsolideerde%20versie%20NL_0.pdf
Check a real case with the notaries' calculator; disbursements are an estimate.

Extra costs (v17, verified 16 Dec 2026), scaled by the property's own facts (living area, EPC, heating):
- Mortgage establishment duty 1 % of the secured sum (loan + accessories, banks add 5-10 %):
  https://www.vlaanderen.be/belastingen-en-begroting/vlaamse-belastingen/registratiebelasting/recht-op-hypotheekvestiging
- 3 % own-home rate for sales agreements from 1 Jan 2027 (agreement date counts): https://www.vlaanderen.be/vlaamse-belastingdienst/sp26021
- Renovation to label D: CFP Green Buildings cost per model home (F -> D, excl. VAT, 6 % VAT assumed),
  ING Belgie / Realo / CFP study, March 2024: terraced 145 m2 EUR 7,000; detached 175 m2 EUR 8,000;
  apartment 95 m2 EUR 20,000. Here per m2 of living area.
- Energy: EPC primary energy (kWh/m2/year) x living area; Flemish residential label bands of 100 kWh/m2
  (A 0-100 ... F > 500) when the listing gives no figure; primary-energy factor 2.5 for electricity;
  VREG average yearly bills (gas EUR 1,242 for 23,260 kWh, Jan 2026; electricity EUR 1,255 for 3,500 kWh,
  Apr 2026) as an all-in price per kWh.

Mortgage deed (v20, verified 17 Dec 2026):
- Notary fee scale G, or G bis for the only own home, on the loan; admin costs 855 EUR excl. VAT
  (Royal Decree 16 Dec 1950, art. 2 par. 2 and item 53, consolidated 9 Feb 2026, same PDF as above).
- Mortgage fee (hypotheekrecht) 0.3 % of the inscribed sum (principal + accessories), third-party
  disbursements 40 EUR: https://www.notaris.be/wonen/aan-en-verkoop-van-een-woning/de-koop-en-kredietkosten/de-kredietkosten
"""
from __future__ import annotations

from datetime import date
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
    "own_home_2027_from": "2027-01-01",   # agreements signed from this date: 3 % (SP 26021)
    "verified": "2026-12-16",
    "regions": {
        "wallonia": {"duties_standard": 0.125, "duties_own_home": 0.03},
        "brussels": {"duties_standard": 0.125, "abatement": {"home": [200_000, 600_000], "land": [100_000, 300_000]}},
    },
    "regions_verified": "2026-12-26",
}

EXTRA = {
    "mortgage_ltv": 0.80,                 # assumption: a loan of 80 % of the price
    "mortgage_accessories": 0.10,         # banks register 5-10 % on top of the loan
    "mortgage_duty": 0.01,                # Flemish mortgage establishment duty
    "renovation_m2": {"house_23": 48.28, "house_4": 45.71, "apartment": 210.53},   # EUR/m2 F -> D, excl. VAT
    "renovation_vat": 0.06,
    "renovation_labels": ["E", "F", "G"],
    "epc_kwh_m2": {"A++": 0, "A+": 0, "A": 50, "B": 150, "C": 250, "D": 350, "E": 450, "F": 550, "G": 550},
    # Middle of each label band; the top band is open, so its lower edge + half a band. The three regions use different scales:
    # Wallonia A+ 0-45, A -85, B -170, C -255, D -340, E -425, F -510; Brussels A -45, B -95, C -150, D -210, E -275, F -345.
    "epc_kwh_m2_regions": {
        "wallonia": {"A++": 0, "A+": 23, "A": 65, "B": 128, "C": 213, "D": 298, "E": 383, "F": 468, "G": 553},
        "brussels": {"A++": 0, "A+": 0, "A": 23, "B": 70, "C": 123, "D": 180, "E": 243, "F": 310, "G": 380},
    },
    "energy_price": {"gas": 0.0534, "electricity": 0.3586},   # EUR per kWh, VREG average bills 2026
    "primary_factor": {"gas": 1.0, "electricity": 2.5},
    "renovation_source": "ING Belgium / Realo / CFP Green Buildings, March 2024",
    "energy_source": "VREG average household bills, 2026",
    # mortgage deed (credit opening): notary scale G / G bis on the loan + admin + VAT, 0.3 % mortgage fee
    "credit_scale": {
        "G": {"fixed": 285.0, "rates": [0.0075, 0.0065, 0.005, 0.004, 0.004, 0.00228, 0.00046, 0.00046]},
        "Gbis": {"fixed": 0.0, "rates": [0.01368, 0.01094, 0.0073, 0.00547, 0.00365, 0.00182, 0.00036, 0.00036]},
    },
    "credit_breaks": _BREAKS,
    "credit_admin": 855.0,
    "mortgage_fee": 0.003,
    "credit_disbursements": 40.0,
    "vat": 0.21,
}


def notary_fee(price: float, scale: str = "J", scales: Optional[dict] = None, breaks: Optional[list] = None) -> float:
    sc = (scales or RULES["notary_scale"])[scale]
    fee, lower = sc["fixed"], 0.0
    for upper, rate in zip(breaks or _BREAKS, sc["rates"]):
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


def own_home_rate(today: Optional[date] = None) -> float:
    """2 % for sales agreements before 1 Jan 2027, 3 % from then on (SP 26021)."""
    if today is not None and today.isoformat() >= RULES["own_home_2027_from"]:
        return RULES["duties_own_home_2027"]
    return RULES["duties_own_home"]


def _pct(rate: float) -> str:
    return f"{rate * 100:g} %"


def regional_scenarios(price: float, property_type: str, region: str) -> tuple[list[tuple], str]:
    """Wallonia and Brussels: [(key, label, notary scale, rate, duty-free part)] and the note under them."""
    r = RULES["regions"][region]
    std = r["duties_standard"]
    out = [("duties_standard", f"Standard rate ({_pct(std)})", "J", std, 0)]
    if region == "wallonia":
        own = r["duties_own_home"]
        out.append(("duties_own_home", f"Only own home ({_pct(own)})", "Jbis", own, 0))
        return out, ("Estimate. The 3 % rate needs conditions (only home, full ownership, live there for 3 years); it also "
                     "covers building land for that home. New builds pay VAT instead.")
    free, limit = r["abatement"]["land" if property_type == "land" else "home"]
    if price <= limit:
        out.append(("duties_own_home", f"Own home ({_pct(std)}, first €{free:,} free)", "Jbis", std, free))
    return out, (f"Estimate. In Brussels the first €{free:,} is free of duty for your own home, up to a price of €{limit:,} "
                 "and with conditions (only home, live there). New builds pay VAT instead.")


def total_cost(price: float, property_type: str, sale_type: str = "private",
               stated_pct: Optional[float] = None, today: Optional[date] = None, region: str = "flanders") -> dict:
    """Costs on top of the price, for the standard and the only-own-home scenario.

    stated_pct: the cost provision the seller publishes (e.g. 0.14 at government sales).
    """
    scenarios = []
    if stated_pct:
        scenarios.append({"key": "stated", "label": f"Cost provision stated by the seller ({stated_pct * 100:.0f} %)",
                          "rate": stated_pct, "duties": None, "notary": None,
                          "total": round(price * (1 + stated_pct)), "extra_pct": stated_pct})
    regional = RULES["regions"].get(region)
    verified = RULES["regions_verified"] if regional else RULES["verified"]
    standard = regional["duties_standard"] if regional else RULES["duties_standard"]
    if sale_type in ("auction", "forced_sale") and not stated_pct:
        extra = round(price * RULES["public_sale_extra"])
        scenarios.append({"key": "public_sale", "label": "Public sale, standard rate", "rate": standard,
                          "duties": None, "notary": None, "total": round(price + extra),
                          "extra_pct": RULES["public_sale_extra"]})
        note = (f"Public sales cost more than private ones: roughly 15 % on top at the {_pct(standard)} rate. "
                "The sale conditions give the exact percentage.")
        return {"price": round(price), "scenarios": scenarios, "note": note, "verified": verified}

    if regional:
        rows, note = regional_scenarios(price, property_type, region)
        for key, label, scale, rate, free in rows:
            notary = notary_costs(price, scale)
            duties = round(max(0, price - free) * rate)
            scenarios.append({"key": key, "label": label, "rate": rate, "duties": duties,
                              "notary": notary, "total": round(price + duties + notary["total"]),
                              "extra_pct": round((duties + notary["total"]) / price, 4)})
        return {"price": round(price), "scenarios": scenarios, "note": note, "verified": verified}

    own = own_home_rate(today)
    for key, label, scale, rate in (("duties_standard", "Standard rate (12 %)", "J", RULES["duties_standard"]),
                                    ("duties_own_home", f"Only own home ({own * 100:.0f} %)", "Jbis", own)):
        if key == "duties_own_home" and property_type == "land":
            continue                                   # building land never gets the reduced rate
        notary = notary_costs(price, scale)
        duties = round(price * rate)
        scenarios.append({"key": key, "label": label, "rate": rate, "duties": duties,
                          "notary": notary, "total": round(price + duties + notary["total"]),
                          "extra_pct": round((duties + notary["total"]) / price, 4)})
    if own == RULES["duties_own_home"]:
        note = ("Estimate. The 2 % rate needs conditions (only home, full ownership, live there). Sales agreements "
                "signed from 1 Jan 2027 pay 3 %. New builds pay VAT instead.")
    else:
        note = ("Estimate. The own-home rate is 3 % for sales agreements from 1 Jan 2027 (2 % if signed before) and "
                "needs conditions (only home, full ownership, live there). New builds pay VAT instead.")
    if property_type == "land":
        note = "Estimate. Building land always pays 12 %; the reduced rate does not apply."
    return {"price": round(price), "scenarios": scenarios, "note": note, "verified": RULES["verified"]}


HEATING_FUEL = {None: "gas", "gas": "gas", "electric": "electricity", "heat_pump": "electricity"}
RENOVATE_CONDITIONS = ("to_renovate", "to_restore")


def extra_costs(property_type: str, price: float, living_area: Optional[float] = None, facades: Optional[int] = None,
                epc: Optional[str] = None, epc_kwh_m2: Optional[float] = None, heating: Optional[str] = None,
                condition: Optional[str] = None, rules: dict = EXTRA, region: str = "flanders") -> dict:
    """Costs beyond duties and notary, scaled by the property's own facts.

    once: mortgage duty (on an assumed 80 % loan) and the renovation the EPC obligation requires;
    per year: energy from the EPC figure x living area. Every item says what it was based on.
    """
    items = []
    loan = price * rules["mortgage_ltv"]
    secured = loan * (1 + rules["mortgage_accessories"])
    items.append({"key": "mortgage_duty", "period": "once", "amount": round(secured * rules["mortgage_duty"]),
                  "loan": round(loan), "ltv": rules["mortgage_ltv"], "rate": rules["mortgage_duty"],
                  "label": "Mortgage registration duty (1 %)",
                  "basis": f"On a loan of {rules['mortgage_ltv'] * 100:.0f} % of the price plus "
                           f"{rules['mortgage_accessories'] * 100:.0f} % accessories. Skip it if you pay cash."})
    scale = "G" if property_type == "land" else "Gbis"
    fee = notary_fee(loan, scale, rules["credit_scale"], rules["credit_breaks"])
    admin = rules["credit_admin"]
    vat = (fee + admin) * rules["vat"]
    mfee = secured * rules["mortgage_fee"]
    parts = {"fee": round(fee), "admin": round(admin), "vat": round(vat), "mortgage_fee": round(mfee),
             "disbursements": round(rules["credit_disbursements"])}
    items.append({"key": "mortgage_deed", "period": "once", "amount": sum(parts.values()), "scale": scale, **parts,
                  "label": "Mortgage deed: notary, mortgage fee (0.3 %) and VAT",
                  "basis": f"Notary scale {scale.replace('bis', ' bis')} on the loan, admin EUR {admin:.0f}, 21 % VAT, "
                           f"0.3 % mortgage fee on the inscribed sum, EUR {rules['credit_disbursements']:.0f} third parties."})
    area = living_area if property_type in ("house", "apartment") and living_area and living_area > 0 else None
    if area and region == "flanders" and epc in rules["renovation_labels"]:   # a Flemish duty
        k = "apartment" if property_type == "apartment" else ("house_23" if facades == 2 else "house_4")
        per_m2 = round(rules["renovation_m2"][k] * (1 + rules["renovation_vat"]), 2)
        items.append({"key": "renovation", "period": "within_6_years", "amount": round(per_m2 * area),
                      "per_m2": per_m2, "area": area, "epc": epc, "model": k,
                      "label": f"Renovation to EPC D (required within 6 years, from {epc})",
                      "basis": f"EUR {per_m2:.0f}/m2 x {area:.0f} m2 living area, incl. 6 % VAT "
                               f"({rules['renovation_source']}, figures for label F)."})
    fuel = HEATING_FUEL.get(heating)
    kwh_m2, kwh_source = None, None
    if epc_kwh_m2 is not None:
        kwh_m2, kwh_source = max(0.0, float(epc_kwh_m2)), "listing"
    else:
        bands = rules["epc_kwh_m2_regions"].get(region, rules["epc_kwh_m2"])
        if epc in bands:
            kwh_m2, kwh_source = float(bands[epc]), "label"
    if area and fuel and kwh_m2 is not None:
        final_kwh = kwh_m2 * area / rules["primary_factor"][fuel]
        price_kwh = rules["energy_price"][fuel]
        items.append({"key": "energy", "period": "year", "amount": round(final_kwh * price_kwh),
                      "kwh_m2": round(kwh_m2), "kwh_source": kwh_source, "epc": epc, "area": area, "fuel": fuel,
                      "fuel_assumed": heating is None, "price_kwh": price_kwh,
                      "label": "Energy for heating and hot water (per year)",
                      "basis": f"{kwh_m2:.0f} kWh/m2 ({'EPC figure' if kwh_source == 'listing' else 'middle of label ' + epc})"
                               f" x {area:.0f} m2, {fuel}{' (assumed)' if heating is None else ''} at "
                               f"EUR {price_kwh:.3f}/kWh ({rules['energy_source']}). Theoretical EPC use."})
    once = sum(i["amount"] for i in items if i["period"] != "year")
    yearly = sum(i["amount"] for i in items if i["period"] == "year")
    not_included = ["property_tax", "upkeep", "insurance"]
    if condition in RENOVATE_CONDITIONS:
        not_included.insert(0, "general_renovation")
    return {"items": items, "once_total": once, "yearly_total": yearly, "not_included": not_included}


def all_in(costs: dict, extra: dict, area: Optional[float]) -> Optional[dict]:
    """Price + duties/notary (own-home scenario if there is one) + one-off extra costs."""
    if not costs["scenarios"]:
        return None
    sc = next((s for s in costs["scenarios"] if s["key"] == "duties_own_home"), costs["scenarios"][0])
    total = sc["total"] + extra["once_total"]
    loan = next((i["loan"] for i in extra["items"] if i["key"] == "mortgage_duty"), 0)
    deed = sum(i["amount"] for i in extra["items"] if i["period"] == "once")
    cash = sc["total"] - loan + deed           # own money at signing: price not borrowed + all costs
    return {"scenario": sc["key"], "total": total, "per_m2": round(total / area) if area else None,
            "loan": loan, "cash_needed": cash}
