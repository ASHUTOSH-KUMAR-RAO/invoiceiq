"""Pure-function tests: GST identifiers, parsers, rule extractor, validation, locator."""

from datetime import date
from decimal import Decimal as D

import pytest

from app.services.invoices import gst, locate
from app.services.invoices.confidence import Signals, combine
from app.services.invoices.parse import parse_amount, parse_date
from app.services.invoices.rules import extract
from app.services.invoices.validation import (
    Data,
    Duplicates,
    Issue,
    Line,
    needs_review,
    validate,
)
from tests.invoice_samples import all_samples, inr

TODAY = date(2026, 12, 5)
VENDOR_MH = "27AAPFU0939F1ZV"
BUYER_MH = "27AABCT3518Q1ZW"
VENDOR_KA = "29AAGCB7383J1Z4"


def codes(issues: list[Issue]) -> set[str]:
    return {i.code for i in issues}


def good(**kw: object) -> Data:
    base: dict[str, object] = {
        "vendor_name": "Sharma Hardware",
        "vendor_gstin": VENDOR_MH,
        "buyer_gstin": BUYER_MH,
        "invoice_number": "INV-1",
        "invoice_date": date(2026, 12, 1),
        "due_date": date(2026, 12, 31),
        "place_of_supply": "27-Maharashtra",
        "subtotal": D("1000"),
        "cgst": D("90"),
        "sgst": D("90"),
        "total": D("1180"),
        "lines": (Line("Bolts", D("10"), D("100"), D("18"), D("1000")),),
    }
    return Data(**{**base, **kw})  # type: ignore[arg-type]


# ───────────────────────── GSTIN ─────────────────────────
@pytest.mark.parametrize("g", [VENDOR_MH, VENDOR_KA, "27aapfu0939f1zv", " 27AAPFU0939F1ZV "])
def test_valid_gstins(g: str) -> None:
    assert gst.gstin_problem(g) is None


@pytest.mark.parametrize(
    ("g", "why"),
    [
        ("27AAPFU0939F1ZX", "checksum"),  # last char wrong
        ("27AAPFU0939F1ZV1", "format"),
        ("27AAPFU0939F1AV", "format"),  # 14th char must be Z
        ("", "format"),
        ("00AAPFU0939F1Z" + gst.checksum_char("00AAPFU0939F1Z"), "state"),
        ("27AAPFU0938F1ZV", "checksum"),  # one digit misread
    ],
)
def test_invalid_gstins(g: str, why: str) -> None:
    assert gst.gstin_problem(g) == why


def test_pan_and_state_helpers() -> None:
    assert gst.pan_of(VENDOR_MH) == "AAPFU0939F"
    assert gst.pan_of("garbage") is None
    assert gst.state_code("27-Maharashtra") == "27"
    assert gst.state_code("Karnataka") == "29"
    assert gst.state_code("New Delhi") == "07"
    assert gst.state_code("Narnia") is None


# ───────────────────────── parsers ─────────────────────────
@pytest.mark.parametrize(
    ("text", "want"),
    [
        ("05/12/2026", date(2026, 12, 5)),
        ("5-12-26", date(2026, 12, 5)),
        ("05.12.2026", date(2026, 12, 5)),
        ("2026-12-05", date(2026, 12, 5)),
        ("5 Dec 2026", date(2026, 12, 5)),
        ("5th December, 2026", date(2026, 12, 5)),
        ("Dec 5, 2026", date(2026, 12, 5)),
        ("31/02/2026", None),
        ("hello", None),
    ],
)
def test_parse_date_indian_formats(text: str, want: date | None) -> None:
    assert parse_date(text) == want


@pytest.mark.parametrize(
    ("text", "want"),
    [
        ("₹1,23,456.00", D("123456.00")),
        ("Rs. 12,500/-", D("12500")),
        ("1234.5", D("1234.5")),
        ("(40.00)", D("-40.00")),
        ("-0.40", D("-0.40")),
        ("abc", None),
        (None, None),
        (12.5, D("12.5")),
    ],
)
def test_parse_amount_indian_formats(text: str | float | None, want: D | None) -> None:
    assert parse_amount(text) == want


def test_inr_helper_matches_indian_grouping() -> None:
    assert (
        inr("123456") == "1,23,456.00"
        and inr("999.5") == "999.50"
        and inr("12345678") == "1,23,45,678.00"
    )


# ───────────────────────── rule extractor ─────────────────────────
@pytest.mark.parametrize("sample", all_samples(), ids=lambda s: s.name)
def test_rules_extract_known_values(sample: object) -> None:
    got = extract(sample.text).fields  # type: ignore[attr-defined]
    for name, want in sample.expected.items():  # type: ignore[attr-defined]
        if name in ("vendor_name", "buyer_name", "place_of_supply"):
            continue
        have = got.get(name)
        if isinstance(have, D):
            assert have == D(want), name
        elif isinstance(have, date):
            assert have.isoformat() == want, name
        else:
            assert have == want, name


def test_rules_extract_lines() -> None:
    s = all_samples()[0]
    items = extract(s.text).lines
    assert [(i["description"], i["quantity"], i["unit_price"], i["amount"]) for i in items] == [
        ("Steel bolts", D("100"), D("12.50"), D("1250.00")),
        ("Hex nuts", D("200"), D("4.00"), D("800.00")),
    ]
    assert items[0]["hsn_sac"] == "7318" and items[0]["tax_rate"] == D("18")


# ───────────────────────── validation: required, GSTIN ─────────────────────────
def test_clean_invoice_has_no_errors() -> None:
    issues = validate(good(), today=TODAY)
    assert not [i for i in issues if i.severity != "INFO"]
    assert not needs_review([(i, False) for i in issues])


def test_missing_required_fields() -> None:
    issues = validate(Data(), today=TODAY)
    assert {i.field for i in issues if i.code == "MISSING_FIELD"} == {
        "vendor_name",
        "invoice_number",
        "invoice_date",
        "total",
    }


def test_gstin_issues() -> None:
    assert "GSTIN_CHECKSUM" in codes(validate(good(vendor_gstin="27AAPFU0939F1ZX"), today=TODAY))
    assert "GSTIN_FORMAT" in codes(validate(good(buyer_gstin="12345"), today=TODAY))
    assert "MISSING_GSTIN" in codes(validate(good(vendor_gstin=None), today=TODAY))


# ───────────────────────── validation: tax type ─────────────────────────
def test_same_state_wants_cgst_sgst_not_igst() -> None:
    d = good(cgst=None, sgst=None, igst=D("180"))
    assert "TAX_TYPE_MISMATCH" in codes(validate(d, today=TODAY))


def test_inter_state_wants_igst_only() -> None:
    ok = good(vendor_gstin=VENDOR_KA, cgst=None, sgst=None, igst=D("180"))
    assert "TAX_TYPE_MISMATCH" not in codes(validate(ok, today=TODAY))
    bad = good(vendor_gstin=VENDOR_KA)  # place of supply is Maharashtra, CGST+SGST charged
    assert "TAX_TYPE_MISMATCH" in codes(validate(bad, today=TODAY))


def test_place_of_supply_falls_back_to_buyer_state() -> None:
    d = good(place_of_supply=None, vendor_gstin=VENDOR_KA, cgst=None, sgst=None, igst=D("180"))
    assert "TAX_TYPE_MISMATCH" not in codes(validate(d, today=TODAY))


def test_cgst_sgst_must_be_equal_halves() -> None:
    d = good(cgst=D("100"), sgst=D("80"), total=D("1180"))
    assert "TAX_SPLIT_UNEQUAL" in codes(validate(d, today=TODAY))
    assert "TAX_SPLIT_UNEQUAL" not in codes(
        validate(good(cgst=D("90.00"), sgst=D("90.01")), today=TODAY)
    )


# ───────────────────────── validation: math ─────────────────────────
def test_line_amount_is_qty_times_price() -> None:
    d = good(lines=(Line("x", D("10"), D("100"), D("18"), D("990")),), subtotal=D("990"))
    assert "LINE_AMOUNT" in codes(validate(d, today=TODAY))
    ok = good(
        lines=(Line("x", D("3"), D("33.33"), D("18"), D("99.99")),),
        subtotal=D("99.99"),
        cgst=D("9"),
        sgst=D("9"),
        total=D("117.99"),
    )
    assert "LINE_AMOUNT" not in codes(validate(ok, today=TODAY))


def test_lines_must_sum_to_subtotal() -> None:
    assert "LINES_SUBTOTAL" in codes(validate(good(subtotal=D("1100")), today=TODAY))
    assert "LINES_SUBTOTAL" not in codes(validate(good(subtotal=D("1000.50")), today=TODAY))


def test_tax_matches_line_rates() -> None:
    assert "TAX_RATE_MISMATCH" in codes(validate(good(cgst=D("50"), sgst=D("50")), today=TODAY))
    assert "TAX_RATE_MISMATCH" not in codes(validate(good(), today=TODAY))
    odd = good(lines=(Line("x", D("10"), D("100"), D("17"), D("1000")),))
    assert "TAX_RATE_SLAB" in codes(validate(odd, today=TODAY))


@pytest.mark.parametrize(
    ("kw", "bad"),
    [
        ({}, False),
        ({"total": D("1180.80")}, False),  # inside the Rs 1 tolerance
        ({"total": D("1182")}, True),
        ({"total": D("1179.20"), "round_off": D("-0.80")}, False),
        ({"total": D("1080"), "discount": D("100")}, False),
        ({"total": D("1200"), "cess": D("20")}, False),
        ({"total": D("1000")}, True),
    ],
)
def test_total_equation(kw: dict[str, D], bad: bool) -> None:
    assert ("TOTAL_MISMATCH" in codes(validate(good(**kw), today=TODAY))) is bad


# ───────────────────────── validation: dates ─────────────────────────
def test_date_rules() -> None:
    assert "DATE_FUTURE" in codes(validate(good(invoice_date=date(2026, 12, 6)), today=TODAY))
    assert "DATE_FUTURE" not in codes(validate(good(invoice_date=TODAY), today=TODAY))
    assert "DUE_BEFORE_INVOICE" in codes(validate(good(due_date=date(2026, 11, 1)), today=TODAY))
    assert "DUE_BEFORE_INVOICE" not in codes(validate(good(due_date=None), today=TODAY))


# ───────────────────────── validation: confidence, duplicates ─────────────────────────
def test_low_confidence_flags_and_forces_review() -> None:
    issues = validate(
        good(), today=TODAY, confidence={"total": 0.4, "due_date": 0.3, "invoice_number": 0.9}
    )
    low = {(i.field, i.severity) for i in issues if i.code == "LOW_CONFIDENCE"}
    assert low == {("total", "WARNING"), ("due_date", "INFO")}
    assert needs_review([(i, False) for i in issues])
    assert not needs_review([(i, True) for i in issues])  # resolved


def test_duplicates() -> None:
    same = validate(good(), today=TODAY, duplicates=Duplicates(same_number="abc"))
    dup = next(i for i in same if i.code == "DUPLICATE_INVOICE")
    assert dup.severity == "ERROR" and dup.related == "abc"
    maybe = validate(good(), today=TODAY, duplicates=Duplicates(same_total_and_date="xyz"))
    p = next(i for i in maybe if i.code == "POSSIBLE_DUPLICATE")
    assert p.severity == "WARNING" and p.related == "xyz"
    assert not needs_review([(i, False) for i in maybe])  # a warning alone does not block


# ───────────────────────── confidence, bounding boxes ─────────────────────────
def test_confidence_combines_signals() -> None:
    assert combine(Signals(0.9, 0.95, 1.0)) > 0.9
    assert combine(Signals(0.9, 0.95, 0.0)) < combine(Signals(0.9, 0.95, 1.0))
    assert combine(Signals(1.0, None, 1.0)) <= 0.55  # could not find it in the text


def _words() -> list[dict[str, object]]:
    return all_samples()[0].words()


def test_locate_text_money_and_date() -> None:
    pages = [(1, _words())]
    used: set[tuple[int, int, int]] = set()
    num = locate.locate("text", "INV-2026-0042", pages, used)
    assert (
        num and num.page == 1 and 0 < num.bbox[0] < num.bbox[2] <= 1 and num.ocr_confidence == 0.96
    )
    d = locate.locate("date", date(2026, 12, 5), pages, used)
    assert d and d.bbox[1] > num.bbox[1]  # the invoice date is printed below the number
    # CGST and SGST are equal: each gets its own occurrence
    a = locate.locate("money", D("184.50"), pages, used)
    b = locate.locate("money", D("184.50"), pages, used)
    assert a and b and a.key != b.key and a.bbox[1] < b.bbox[1]
    total = locate.locate("money", D("2419.00"), pages, used, prefer_last=True)
    assert total and total.bbox[1] > b.bbox[1]
    assert locate.locate("text", "Not on the page", pages, used) is None


def test_locate_multiword_and_fuzzy() -> None:
    pages = [(1, _words())]
    v = locate.locate("text", "Sharma Hardware Pvt Ltd", pages, set())
    assert v and v.bbox[2] > 0.3
    assert locate.locate("text", "Sharma Hardwere Pvt Ltd", pages, set()) is not None  # OCR slip
