"""Vietnamese terms of the database course and the English words its slides use for them.

The translation of a refused question (study/requery.py) is one small model call, and terms with a near neighbour came back as
the neighbour: "thực thể kết hợp" (associative entity) was searched as "entity-relationship model" and answered as "weak entity".
Only the terms found in the question are sent along. Matched without accents, longest first. No model here.
"""

from __future__ import annotations

import re
import unicodedata
from typing import Iterable, List, Tuple

COURSE = "csdl"

# English term ← the Vietnamese names students use, without accents.
_TERMS: Tuple[Tuple[str, str], ...] = (
    # keys
    ("candidate key", "khoa du tuyen|khoa ung vien|khoa du bi"),
    ("alternate key", "khoa thay the|khoa phu"),
    ("composite key", "khoa phuc hop|khoa to hop|khoa ghep|khoa kep"),
    ("surrogate key", "khoa nhan tao|khoa dai dien"),
    ("superkey", "sieu khoa"),
    ("primary key", "khoa chinh"),
    ("foreign key", "khoa ngoai"),
    ("entity integrity", "toan ven thuc the"),
    ("referential integrity", "toan ven tham chieu"),
    ("integrity constraint", "rang buoc toan ven"),
    # ER and EER model
    ("associative entity", "thuc the (?:ket hop|lien ket)"),
    ("weak entity", "thuc the yeu"),
    ("strong (regular) entity", "thuc the (?:manh|thong thuong)"),
    ("entity instance", "the hien (?:cua )?(?:mot |loai )?thuc the|the hien thuc the"),
    ("entity type", "(?:loai|kieu) thuc the"),
    ("entity cluster", "cum thuc the|nhom thuc the"),
    ("identifying relationship", "(?:moi )?(?:quan he|lien ket) (?:dinh danh|xac dinh)"),
    ("composite attribute", "thuoc tinh (?:phuc hop|ket hop|ghep)"),
    ("multivalued attribute", "thuoc tinh da tri"),
    ("derived attribute", "thuoc tinh (?:dan xuat|suy dien|suy ra)"),
    ("simple attribute", "thuoc tinh don"),
    ("identifier attribute", "thuoc tinh (?:dinh danh|khoa)"),
    ("cardinality constraint", "ban so|luc luong"),
    ("participation constraint (mandatory or optional)", "(?:rang buoc )?tham gia"),
    ("unary (recursive) relationship", "(?:moi )?(?:quan he|lien ket) (?:mot ngoi|de quy|bac mot)"),
    ("binary relationship", "(?:moi )?(?:quan he|lien ket) (?:hai ngoi|nhi phan|bac hai)"),
    ("ternary relationship", "(?:moi )?(?:quan he|lien ket) (?:ba ngoi|tam phan|bac ba)"),
    ("supertype", "(?:kieu|lop|loai|thuc the) cha"),
    ("subtype", "(?:kieu|lop|loai|thuc the) con"),
    ("generalization", "tong quat hoa|khai quat hoa"),
    ("specialization", "chuyen biet hoa"),
    ("completeness constraint (total or partial specialization)", "rang buoc day du"),
    ("disjointness constraint (disjoint or overlap)", "rang buoc (?:tach roi|roi nhau|phan ly|chong lan)"),
    ("subtype discriminator", "(?:thuoc tinh )?phan biet (?:kieu|lop|loai) con"),
    # relational algebra
    ("selection (σ)", "phep chon"),
    ("projection (π)", "phep chieu"),
    ("rename (ρ)", "phep doi ten"),
    ("Cartesian product (×)", "tich (?:descartes|de ?cac|de ?cat)"),
    ("union (∪)", "phep hop"),
    ("intersection (∩)", "phep giao"),
    ("set difference (−)", "phep (?:tru|hieu)"),
    ("division (÷)", "phep chia"),
    ("natural join (⋈)", "(?:phep )?(?:ket noi|noi|ket) tu nhien"),
    # normalization
    ("full functional dependency", "phu thuoc (?:ham )?day du"),
    ("partial functional dependency", "phu thuoc (?:ham )?(?:bo phan|mot phan|rieng phan)"),
    ("transitive dependency", "phu thuoc (?:ham )?bac cau"),
    ("multivalued dependency", "phu thuoc da tri"),
    ("trivial functional dependency", "phu thuoc (?:ham )?(?:tam thuong|hien nhien)"),
    ("functional dependency", "phu thuoc ham"),
    ("determinant", "(?:ve trai|dinh thuc) (?:cua )?phu thuoc ham|yeu to quyet dinh"),
    ("closure", "bao dong"),
    ("minimal (canonical) cover", "phu toi thieu|phu chinh tac"),
    ("lossless-join decomposition", "(?:phan ra|tach) (?:bao toan thong tin|khong mat (?:mat )?(?:thong tin|du lieu))"),
    ("dependency preservation", "bao toan phu thuoc(?: ham)?"),
    ("normal form", "dang chuan"),
    ("normalization", "chuan hoa"),
    ("anomaly", "bat thuong|di thuong"),
    ("redundancy", "du thua(?: du lieu)?"),
    ("prime attribute", "thuoc tinh (?:co so|nguyen to)"),
    # SQL
    ("self join", "tu (?:ket )?noi"),
    ("outer join", "(?:phep )?(?:ket noi|noi|ket) ngoai"),
    ("inner join", "(?:phep )?(?:ket noi|noi|ket) trong"),
    ("correlated subquery", "truy van con tuong quan|truy van long tuong quan"),
    ("subquery", "truy van con|truy van long(?: nhau)?"),
    ("aggregate function", "ham (?:tong hop|gop|ket tap|thong ke)"),
    ("undo changes with ROLLBACK", "(?:huy|hoan tac|quay lui|khoi phuc) (?:bo )?(?:cac )?(?:thay doi|giao dich|giao tac|lenh vua)"),
    ("save changes permanently with COMMIT", "(?:luu|xac nhan|ghi) (?:vinh vien|cac thay doi|thay doi|giao dich|giao tac)"),
    ("transaction", "giao dich|giao tac"),
    ("view", "khung nhin|bang ao"),
    ("stored procedure", "thu tuc(?: luu tru)?"),
    ("user-defined function", "ham (?:do )?nguoi dung(?: tu)?(?: dinh nghia)?"),
    ("output parameter (OUTPUT)", "tham so (?:dau ra|xuat|output)"),
    ("input parameter", "tham so (?:dau vao|nhap)"),
    ("local variable", "bien cuc bo"),
    ("inserted and deleted tables (magic tables)", "bang (?:tam )?inserted|bang (?:tam )?deleted"),
    ("error handling with TRY...CATCH", "(?:bat|xu ly) loi"),
    ("DEFAULT constraint", "gia tri mac dinh"),
    ("wildcard", "ky tu dai dien"),
    # introduction
    ("data abstraction", "truu tuong(?: hoa)? du lieu|muc truu tuong"),
    ("physical data independence", "doc lap du lieu (?:muc )?vat ly"),
    ("logical data independence", "doc lap du lieu (?:muc )?(?:logic|luan ly)"),
    ("schema", "luoc do"),
    ("database management system (DBMS)", "he quan tri"),
    ("data definition language (DDL)", "ngon ngu dinh nghia du lieu"),
    ("data manipulation language (DML)", "ngon ngu thao tac du lieu"),
)
# Concepts next to what a first course teaches. The passages found for them are about a neighbour (closure for "minimal cover"), and
# with the English name in the question the model explained them from its own knowledge with the slides as source.
_MUST_BE_NAMED = {
    "surrogate key": "surrogate",
    "division (÷)": "division|÷",
    "natural join (⋈)": "natural[ -]join|⋈",
    "multivalued dependency": "multi-?valued dependenc|mvd|4nf|fourth normal form",
    "trivial functional dependency": "trivial",
    "minimal (canonical) cover": "(?:minimal|canonical|minimum) cover|irreducible",
    "lossless-join decomposition": "lossless|non-?loss",
    "dependency preservation": r"dependenc\w+[ -]preserv|preserv\w+ (?:of )?(?:all )?(?:the )?(?:functional )?dependenc",
    "physical data independence": "independence",
    "logical data independence": "independence",
}
_COMPILED = sorted(((en, re.compile(rf"\b(?:{vi})\b"), max(len(x) for x in vi.split("|"))) for en, vi in _TERMS), key=lambda t: -t[2])


def _plain(text: str) -> str:
    """Lower case without accents, same length rules as the patterns: single spaces, letters and digits only."""
    s = unicodedata.normalize("NFD", text.lower().replace("đ", "d"))
    return " ".join(re.sub(r"[^a-z0-9 ]+", " ", "".join(c for c in s if unicodedata.category(c) != "Mn")).split())


def is_database_course(course: str, course_name: str) -> bool:
    name = _plain(course_name)
    return course == COURSE or "co so du lieu" in name or bool(re.search(r"\b(csdl|databases?)\b", name))


def terms_in(question: str) -> List[Tuple[str, str]]:
    """(words of the question without accents, English term), in the order of the question. A word belongs to one term only."""
    text = _plain(question)
    spans: List[Tuple[int, int, str]] = []
    found = [(m.start(), m.end(), en) for en, pattern, _ in _COMPILED for m in pattern.finditer(text)]
    for a, b, en in sorted(found, key=lambda f: f[0] - f[1]):  # the longest match wins
        if all(b <= x or a >= y for x, y, _ in spans):
            spans.append((a, b, en))
    return [(text[a:b], en) for a, b, en in sorted(spans)]


# Names written the same in both languages: NF levels, SQL keywords, acronyms (3NF, GROUP BY, LEFT JOIN, ERD).
NAMES = re.compile(r"\b(?:\d?[A-Z]{2,}\d?|[1-9]NF)\b")


def english_terms(text: str) -> str:
    """What a Vietnamese text is about, in English, to search English slides with: its glossary terms and its SQL names. "" when it has none."""
    return " ".join(dict.fromkeys([*(en for _, en in terms_in(text)), *NAMES.findall(text)]))


def unnamed_terms(question: str, passages: Iterable[str]) -> List[str]:
    """Terms of the question that no passage mentions, in English or Vietnamese: the documents cannot answer about those."""
    asked = [(vi, en) for vi, en in terms_in(question) if en in _MUST_BE_NAMED]
    if not asked:
        return []
    text = " ".join(passages)
    plain = _plain(text)
    return [en for vi, en in asked if vi not in plain and not re.search(_MUST_BE_NAMED[en], text, re.I)]
