"""Charset handling of the polite fetcher (no network)."""
from goingrate.adapters.web import decode

EURO, M2 = "€", "m²"
TEXT = f"Lot 3: 240 {M2}, prijs {EURO} 79.872"


def test_http_charset_wins():
    assert decode(TEXT.encode("cp1252"), "iso-8859-1") == TEXT       # latin-1 label read as windows-1252
    assert decode(TEXT.encode("utf8"), "utf-8") == TEXT


def test_meta_charset_when_the_header_has_none():
    page = b'<html><head><meta charset="windows-1252"></head><body>' + TEXT.encode("cp1252")
    assert decode(page, None).endswith(TEXT)
    page = b'<meta http-equiv="Content-Type" content="text/html; charset=ISO-8859-1">' + TEXT.encode("cp1252")
    assert decode(page, None).endswith(TEXT)


def test_utf8_fallback_and_no_replacement_characters():
    assert decode(TEXT.encode("utf8"), None) == TEXT
    assert decode(TEXT.encode("cp1252"), None) == TEXT                # undeclared, not UTF-8
    assert decode(TEXT.encode("cp1252"), "utf-8") == TEXT             # wrongly declared
    mixed = f"a {EURO} ".encode("utf8") + b"\x80 b"                  # UTF-8 page with one stray cp1252 byte
    assert decode(mixed, "utf-8") == f"a {EURO} {EURO} b"
    assert "�" not in decode(b"<meta charset=bogus>" + TEXT.encode("cp1252"), "nonsense")
