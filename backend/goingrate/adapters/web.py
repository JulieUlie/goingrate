"""Polite HTTP for the listing adapters: honest user agent, robots.txt, a delay between
requests to the same host. Pages are cached in memory for the run only; nothing about the
listings is written to disk."""
from __future__ import annotations

import codecs
import html as htmllib
import re
import time
import urllib.error
import urllib.parse
import urllib.request
import urllib.robotparser
from pathlib import Path
from typing import Optional


USER_AGENT = "GoingRate/1.0 (+https://goingrate.julietous.workers.dev; open-data research prototype)"
DELAY_S = 1.5
_mem: dict[str, tuple[float, str]] = {}
_last: dict[str, float] = {}
_robots: dict[str, urllib.robotparser.RobotFileParser] = {}


class Disallowed(RuntimeError):
    pass


def _robots_for(url: str) -> urllib.robotparser.RobotFileParser:
    p = urllib.parse.urlsplit(url)
    base = f"{p.scheme}://{p.netloc}"
    if base not in _robots:
        rp = urllib.robotparser.RobotFileParser(base + "/robots.txt")
        try:
            req = urllib.request.Request(base + "/robots.txt", headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=30) as r:
                rp.parse(r.read().decode("utf8", "replace").splitlines())
        except Exception:
            rp.parse([])                                   # no robots.txt: everything allowed
        _robots[base] = rp
    return _robots[base]


def fetch(url: str, max_age_s: Optional[float] = None) -> str:
    """GET a page (cached). max_age_s=None always refetches; a number reuses a fresh cache."""
    hit = _mem.get(url)
    if max_age_s is not None and hit and time.time() - hit[0] < max_age_s:
        return hit[1]
    if not _robots_for(url).can_fetch(USER_AGENT, url):
        raise Disallowed(f"robots.txt disallows {url}")
    host = urllib.parse.urlsplit(url).netloc
    wait = DELAY_S - (time.time() - _last.get(host, 0))
    if wait > 0:
        time.sleep(wait)
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept-Language": "nl-BE,nl;q=0.9"})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                text = decode(r.read(), r.headers.get_content_charset())
            break
        except urllib.error.HTTPError as e:
            if e.code in (404, 410) or attempt == 2:
                raise                                     # removed pages: no retry
        except Exception:
            if attempt == 2:
                raise
            time.sleep(3 * (attempt + 1))
    _last[host] = time.time()
    _mem[url] = (time.time(), text)
    return text


_META_CHARSET = re.compile(rb"""<meta[^>]+charset\s*=\s*["']?\s*([A-Za-z0-9_.:-]+)""", re.I)


def _cp1252_bytes(err: UnicodeDecodeError) -> tuple[str, int]:
    """Decode error handler: a stray non-UTF-8 byte in a UTF-8 page is read as windows-1252."""
    bad = err.object[err.start:err.end]
    return bad.decode("cp1252", "replace"), err.end


codecs.register_error("goingrate-cp1252", _cp1252_bytes)


def decode(body: bytes, header_charset: Optional[str] = None) -> str:
    """Bytes -> text with the charset the server declares: the HTTP Content-Type charset first,
    then a <meta charset> (or http-equiv) in the first 4 KB, then UTF-8. Pages in windows-1252 or
    ISO-8859-1 keep their euro sign and m2; a UTF-8 page with a few stray windows-1252 bytes (text
    pasted into a CMS) keeps both its valid UTF-8 and the stray characters, never U+FFFD."""
    candidates = [header_charset]
    m = _META_CHARSET.search(body[:4096])
    if m:
        candidates.append(m.group(1).decode("ascii", "ignore"))
    for cs in candidates:
        if not cs:
            continue
        cs = cs.strip().lower()
        if cs in ("iso-8859-1", "latin-1", "latin1", "us-ascii", "ascii"):
            cs = "cp1252"                             # what browsers do (WHATWG): the euro sign is 0x80 in cp1252
        try:
            codecs.lookup(cs)
        except LookupError:
            continue
        if codecs.lookup(cs).name == "utf-8":
            return body.decode("utf8", "goingrate-cp1252")
        try:
            return body.decode(cs)
        except UnicodeDecodeError:
            continue
    return body.decode("utf8", "goingrate-cp1252")


def text_lines(page: str) -> list[str]:
    """Visible text of an HTML page, one trimmed non-empty line per block."""
    s = re.sub(r"<(script|style|svg|noscript)\b.*?</\1>", " ", page, flags=re.S | re.I)
    s = re.sub(r"<br\s*/?>|</(p|div|li|h\d|tr|dd|dt|span|a|td|th|section|article)>", "\n", s, flags=re.I)
    s = htmllib.unescape(re.sub(r"<[^>]+>", " ", s))
    out = []
    for line in s.splitlines():
        line = re.sub(r"\s+", " ", line).strip()
        if line:
            out.append(line)
    return out


def after(lines: list[str], label: str, start: int = 0) -> Optional[str]:
    """The line following the first line equal to `label` (case-insensitive, ':' ignored)."""
    want = label.lower().rstrip(":").strip()
    for i in range(start, len(lines) - 1):
        if lines[i].lower().rstrip(":").strip() == want:
            return lines[i + 1]
    return None


def euro(text: Optional[str]) -> Optional[float]:
    """'€98 000', '€ 1.264.000', '195.000,- euro' -> 98000.0"""
    if not text:
        return None
    m = re.search(r"(\d{1,3}(?:[ .  ]\d{3})+|\d+)(?:,\d+)?", text.replace("€", " "))
    if not m:
        return None
    return float(re.sub(r"[ .  ]", "", m.group(1)))


def area_m2(text: Optional[str]) -> tuple[Optional[float], str]:
    """Parse '108 m²', '1.609 m²', '3980', '1 ha 13 a 80 ca', '05 a 51 ca', '3a02ca', '1 are 58'.

    Returns (m2, unit) where unit is 'm2' or 'are' (hectare/are/centiare notation = plot).
    """
    if not text:
        return None, ""
    t = text.lower().replace(",", ".")
    if re.search(r"\d\s*(ha|a\b|are|ca)", t) or re.search(r"\d\s*a\s*\d", t):
        ha = re.search(r"(\d+(?:\.\d+)?)\s*ha", t)
        a = re.search(r"(\d+(?:\.\d+)?)\s*a(?:re)?\b(?!\w)", t) or re.search(r"(\d+)\s*a(?=\s*\d)", t)
        ca = re.search(r"(\d+(?:\.\d+)?)\s*ca", t) or re.search(r"a(?:re)?\s*(\d+)\s*$", t)
        m2 = (float(ha.group(1)) * 10000 if ha else 0) + (float(a.group(1)) * 100 if a else 0) \
            + (float(ca.group(1)) if ca else 0)
        return (m2 or None), "are"
    m = re.search(r"(\d{1,3}(?:\.\d{3})+|\d+(?:\.\d+)?)", t)
    if not m:
        return None, ""
    raw = m.group(1)
    val = float(raw.replace(".", "")) if re.fullmatch(r"\d{1,3}(?:\.\d{3})+", raw) else float(raw)
    return val, "m2"
