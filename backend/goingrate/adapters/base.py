"""Source adapters: one per source, all producing the normalized `Listing` / `PriceStat`.

Every source declares how we may access it. Only 'open', 'licensed' and 'sample' sources
are ever fetched; 'blocked' sources raise `SourceBlocked` until access is clarified.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Iterable, Literal, Protocol

from ..models import Listing

Access = Literal["open", "licensed", "sample", "blocked"]


@dataclass(frozen=True)
class SourceInfo:
    id: str
    name: str
    kind: str            # portal | auction | government | register | statistics | map | sample
    access: Access
    terms: str           # licence, or why it is blocked


class SourceBlocked(RuntimeError):
    pass


class ListingSource(Protocol):
    info: SourceInfo

    def fetch(self) -> Iterable[Listing]: ...


class BlockedSource:
    """Placeholder adapter for a source we may not ingest yet."""

    def __init__(self, info: SourceInfo):
        self.info = info

    def fetch(self) -> Iterable[Listing]:
        raise SourceBlocked(f"{self.info.name}: {self.info.terms}")
