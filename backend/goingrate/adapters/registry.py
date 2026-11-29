"""Every source Going Rate knows about, with its access status (checked 25 Nov 2026)."""
from __future__ import annotations

from .base import BlockedSource, SourceInfo
from . import agvespa, government, igean, regie, sogent, woonhaven

SOURCES: list[SourceInfo] = [
    SourceInfo("statbel", "Statbel – sales of real estate (notarial deeds)", "statistics", "open",
               "CC BY 4.0. Source: Statbel (Directorate-General Statistics – Statistics Belgium); filtered and pooled."),
    SourceInfo("vrbg", "Digitaal Vlaanderen – municipality boundaries (VRBG 2025)", "map", "open",
               "Modellicentie gratis hergebruik v1.0."),
    SourceInfo("omgeving", "Departement Omgeving – gewestplan, RUP, BPA (Mercator)", "map", "open",
               "Gratis open data licentie Vlaanderen v1.2. Informative, not legally binding."),
    SourceInfo("vmm", "VMM – flood-prone areas (informatieplicht maps)", "map", "open",
               "Modellicentie gratis hergebruik. Bron: VMM."),
    SourceInfo("grb", "Digitaal Vlaanderen – cadastral parcels (Adpf)", "map", "open",
               "Modellicentie gratis hergebruik v1.0. Bron: GRB, Digitaal Vlaanderen."),
    SourceInfo("biddit", "Biddit – notarial online auctions", "auction", "blocked",
               "Terms (7 May 2024) forbid reproducing or exploiting the listings (art. I.3, I.9)."),
    SourceInfo("notaris", "immo.notaris.be – notaries' listings", "portal", "blocked",
               "Terms allow personal use only; reuse of the database is forbidden."),
    government.FINIMMOWEB,
    government.VASTGOED,
    regie.INFO,
    agvespa.INFO,
    sogent.INFO,
    igean.INFO,
    woonhaven.INFO,
    SourceInfo("geolocation", "Digitaal Vlaanderen – geolocation service", "map", "open",
               "Geocodes the addresses of government sales. Modellicentie gratis hergebruik."),
    SourceInfo("immoweb", "Immoweb", "portal", "blocked",
               "robots.txt disallows search and map pages; no API or data licence. Do not scrape."),
    SourceInfo("zimmo", "Zimmo", "portal", "blocked", "robots.txt disallows search pages; terms unreachable. Do not scrape."),
    SourceInfo("immovlan", "Immovlan", "portal", "blocked", "Blocks automated access. Do not scrape."),
    SourceInfo("vacancy", "Municipal vacancy and neglect registers", "register", "blocked",
               "Kept per municipality, not public as open data."),
]

LISTING_SOURCES = {s.id: BlockedSource(s) for s in SOURCES if s.access == "blocked"}
