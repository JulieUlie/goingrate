"""Normalized data model shared by every adapter, the scorer and the API."""
from __future__ import annotations

from dataclasses import dataclass, field, asdict
from datetime import date, datetime
from typing import Literal, Optional

PropertyType = Literal["house", "apartment", "land", "other"]   # other = offices, shops, special property
# Baseline keys follow Statbel's types; houses split by number of facades when known.
BaselineKey = Literal["house_23", "house_4", "house", "apartment", "land"]
SaleType = Literal["private", "auction", "public_sale", "forced_sale"]
Ownership = Literal["full", "bare", "leasehold"]
PROPERTY_TYPES: tuple[PropertyType, ...] = ("house", "apartment", "land")


@dataclass(frozen=True)
class Municipality:
    nis: str
    name: str
    province: str            # province name, e.g. "Antwerpen"
    province_nis: str        # Statbel code of the province, e.g. "10000"
    lat: float               # a point inside the municipality
    lon: float


@dataclass(frozen=True)
class PriceStat:
    """One Statbel-style cell: area (municipality or province) x type x period.

    period: '2026Q2' (quarter), '2026S1' (half year) or '2025Y' (year).
    median: total sale price in EUR (unit 'total'), or EUR per m2 (unit 'm2', building land).
    Statbel leaves the median empty when fewer than 16 sales had a valid price.
    """
    nis: str
    key: BaselineKey
    period: str
    n: int
    median: Optional[float]
    unit: Literal["total", "m2"] = "total"
    source: str = "statbel"


@dataclass
class Listing:
    id: str
    source: str
    source_url: str
    title: str
    property_type: PropertyType
    asking_price: float
    nis: str
    lat: float
    lon: float
    currency: str = "EUR"
    living_area: Optional[float] = None      # m2, houses and apartments
    plot_area: Optional[float] = None        # m2, houses and land
    facades: Optional[int] = None            # houses: 2, 3 or 4 (open)
    build_year: Optional[int] = None
    epc: Optional[str] = None                # A++, A+, A..G (Immoweb/PEB scale)
    epc_kwh_m2: Optional[float] = None       # EPC primary energy use, kWh/m2/year, as published
    heating: Optional[str] = None            # gas | electric | heat_pump | fuel_oil | wood | pellet | other
    condition: Optional[str] = None          # new | good | to_be_done_up | to_renovate | to_restore
    zoning: Optional[str] = None             # residential, agricultural, forest, nature, ...
    zoning_name: Optional[str] = None        # name of the zone as published
    zoning_source: Optional[str] = None      # e.g. "gewestplan", "gemRUP"
    flood_zone: Optional[str] = None         # VMM flood map that covers the point: river, rain, sea
    flood_p: Optional[str] = None            # watertoets parcel score A..D, as stated by the seller
    flood_g: Optional[str] = None            # watertoets building score A..D
    sale_type: SaleType = "private"
    auction_phase: Optional[str] = None      # announced | bidding | closed
    deadline: Optional[datetime] = None
    ownership: Ownership = "full"
    on_vacancy_register: bool = False
    location_precision: str = "address"      # address | street | municipality
    description: str = ""
    is_sample: bool = False                  # always False: the app holds no invented listings
    source_name: str = ""                    # e.g. "Finimmoweb (FOD Financiën)"
    status: str = "for_sale"                 # for_sale | option | sold
    price_kind: str = "asking"               # asking | minimum_bid | starting_bid | regulated (social housing)
    address: str = ""
    kind_label: str = ""                     # property type as published, e.g. "Te renoveren woning"
    cost_pct: Optional[float] = None         # buyer costs stated by the seller (e.g. 0.14)
    living_area_known: bool = True           # False when only the plot is published
    fetched_at: Optional[str] = None
    also_on: list = field(default_factory=list)   # same property on another source: [{source_name, source_url}]

    @property
    def area(self) -> Optional[float]:
        """The area the price per m2 refers to: plot for land, living area otherwise."""
        return self.plot_area if self.property_type == "land" else self.living_area

    @property
    def baseline_key(self) -> BaselineKey:
        if self.property_type == "house" and self.facades:
            return "house_4" if self.facades >= 4 else "house_23"
        return self.property_type                       # "other" has no baseline

    def to_dict(self) -> dict:
        d = asdict(self)
        d["deadline"] = self.deadline.isoformat() if self.deadline else None
        return d


@dataclass
class Flag:
    code: str
    level: Literal["info", "low", "medium", "high"]
    title: str
    detail: str


@dataclass
class Baseline:
    nis: str
    key: BaselineKey
    as_of: date
    price_m2: float          # implied EUR/m2, rolled forward to as_of
    median_price: Optional[float]  # typical total price (unit 'total' sources), rolled forward
    raw_level: float         # pooled level at the end of the data window, in the source unit
    unit: str
    quarterly_trend: float
    window_end: str          # last quarter with data, "2026Q2"
    periods_used: list[str]
    n_local: int
    prior_weight: float      # share of the estimate that comes from the fallback
    fallback: Literal["none", "neighbours", "province"]
    confidence: Literal["high", "medium", "low"]
    source: str


@dataclass
class ScoreResult:
    listing_id: str
    expected_sold: Optional[float]
    expected_price: Optional[float]          # on the asking-price scale (calibrated)
    score: Optional[float]                   # (expected - asking) / expected
    band: Literal["under", "fair", "over", "not_comparable"]
    strong: bool                             # far outside the fair band
    comparable_reason: Optional[str]
    confidence: str
    risk_level: Literal["low", "medium", "high"]
    flags: list[Flag] = field(default_factory=list)
    costs: dict = field(default_factory=dict)
    explanation: dict = field(default_factory=dict)

    def to_dict(self) -> dict:
        return asdict(self)
