"""Step 5: combine baseline, model, calibration and flags into one deal score.

    score = (expected - asking) / expected

where `expected` is on the asking-price scale (expected sold price x (1 + ask margin)).
Positive = asking below the going rate. The fair band widens when the data is thin, so a
noisy baseline does not paint a listing green or red.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime, timezone
from typing import Optional

from ..geo import region_of
from ..models import Baseline, Flag, Listing, ScoreResult
from .baseline import REF_AREA, StatsIndex, compute_baseline
from .costs import all_in, extra_costs, total_cost
from .flags import comparability, risk_flags, risk_level
from .hedonic import DEFAULT_ASK_MARGIN, DEFAULT_COEFS, REF_PLOT_BY_KEY, Coefficients, adjustment

FAIR_BAND = {"high": 0.08, "medium": 0.10, "low": 0.14}   # +- around 0 counts as fair
STRONG_MULTIPLIER = 2.0                                     # beyond 2x the band = "well" under/over


def classify(score: float, confidence: str) -> tuple[str, bool]:
    t = FAIR_BAND[confidence]
    if score >= t:
        return "under", score >= STRONG_MULTIPLIER * t
    if score <= -t:
        return "over", score <= -STRONG_MULTIPLIER * t
    return "fair", False


@dataclass
class Scorer:
    index: StatsIndex
    as_of: date
    coefs: Coefficients = field(default_factory=lambda: DEFAULT_COEFS)
    ask_margin: dict = field(default_factory=lambda: dict(DEFAULT_ASK_MARGIN))
    _cache: dict = field(default_factory=dict)

    def baseline(self, nis: str, key: str) -> Optional[Baseline]:
        if (nis, key) not in self._cache:
            self._cache[(nis, key)] = compute_baseline(self.index, nis, key, self.as_of)
        return self._cache[(nis, key)]

    def score(self, listing: Listing, now: Optional[datetime] = None) -> ScoreResult:
        key = listing.baseline_key
        plot_only = bool(listing.property_type == "house" and not listing.living_area and listing.plot_area)
        if plot_only:
            key = "house"                                    # facades and living area unknown: typical house
        base = None if listing.property_type == "other" else self.baseline(listing.nis, key)
        reason = comparability(listing)
        confidence = "low" if plot_only else (base.confidence if base else "low")
        fallback = base.fallback if base else "province"
        region = region_of(listing.nis)
        if region != "flanders" and confidence == "high":
            confidence = "medium"                            # the corrections were set for Flemish homes

        expected_sold = expected = score = None
        explanation: dict = {}
        area = REF_AREA[key] if plot_only else listing.area
        if base and area:
            adj = adjustment(listing.property_type, area, listing.epc, listing.build_year,
                             listing.plot_area, self.coefs, ref_area=REF_AREA[key], ref_plot=REF_PLOT_BY_KEY.get(key))
            expected_sold = base.price_m2 * area * adj.factor
            margin = self.ask_margin.get(listing.property_type, 0.0)
            expected = expected_sold * (1 + margin)
            score = (expected - listing.asking_price) / expected
            explanation = {
                "key": key, "source": base.source, "unit": base.unit,
                "median_price": base.median_price, "ref_area": REF_AREA[key],
                "baseline_m2": base.price_m2, "window_end": base.window_end, "periods": base.periods_used,
                "quarterly_trend": base.quarterly_trend, "n_local": base.n_local,
                "prior_weight": base.prior_weight, "fallback": base.fallback,
                "area": area, "area_kind": "typical living area (not published)" if plot_only
                else "plot" if listing.property_type == "land" else "living",
                "adjustments": adj.parts, "adjustment_factor": round(adj.factor, 4),
                "ask_margin": margin, "expected_sold": round(expected_sold),
                "asking_m2": None if plot_only else round(listing.asking_price / area),
                "expected_m2": None if plot_only else round(expected / area),
            }
        elif base is None:
            reason = reason or ("Statbel publishes no current building-land prices, so there is no going rate for land."
                                if listing.property_type == "land" else "No price data for this municipality and type.")

        flags = risk_flags(listing, score if reason is None else None, confidence, fallback, now)
        if reason is None and score is not None:
            band, strong = classify(score, confidence)
        else:
            band, strong = "not_comparable", False
        if band == "under" and not any(f.level in ("medium", "high") for f in flags):
            # Never a bare "bargain": say what was and was not checked.
            flags.append(Flag("checked", "info", "No issues found in the available data",
                              "Not checked: condition, permits, easements, liens and occupancy. Visit and ask the notary."))

        # A starting bid understates what you will pay; base the costs on the going rate then.
        # A regulated (social-housing) price is what the buyer pays: costs stay on the asking price.
        use_expected = band == "not_comparable" and expected is not None and expected > listing.asking_price \
            and listing.price_kind != "regulated" \
            and (listing.sale_type == "auction" or listing.price_kind in ("minimum_bid", "starting_bid"))
        cost_price = expected if use_expected else listing.asking_price
        today = (now or datetime.now(timezone.utc)).date()
        costs = total_cost(cost_price, listing.property_type, listing.sale_type, listing.cost_pct, today, region)
        costs["basis"] = "expected" if use_expected else "asking"
        extra = extra_costs(listing.property_type, cost_price, listing.living_area, listing.facades, listing.epc,
                            listing.epc_kwh_m2, listing.heating, listing.condition, region=region)
        extra["all_in"] = all_in(costs, extra, None if plot_only else listing.area)
        costs["extra"] = extra

        return ScoreResult(
            listing_id=listing.id,
            expected_sold=round(expected_sold) if expected_sold else None,
            expected_price=round(expected) if expected else None,
            score=round(score, 4) if score is not None else None,
            band=band, strong=strong, comparable_reason=reason, confidence=confidence,
            risk_level=risk_level(flags), flags=flags, costs=costs, explanation=explanation,
        )
