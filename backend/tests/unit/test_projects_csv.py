"""Class-list CSV reading (REQ-31, Create Project step 4 and flow 4a). Owner: Sara."""

import pytest

from app.core.errors import AppError
from app.modules.projects.service import MAX_CSV_BYTES, read_csv_emails


def test_first_column_without_a_header():
    data = b"ali@std.medipol.edu.tr,Ali\r\nece@std.medipol.edu.tr,Ece\r\n"
    assert read_csv_emails(data) == ["ali@std.medipol.edu.tr", "ece@std.medipol.edu.tr"]


def test_column_named_email_with_semicolons_and_bom():
    """Excel with Turkish settings saves ';' and a UTF-8 BOM."""
    data = (
        "﻿Ad;E-posta yok;Email\r\nAli;x;ali@std.medipol.edu.tr\r\nEce;y;ece@std.medipol.edu.tr\r\n"
    )
    assert read_csv_emails(data.encode("utf-8")) == [
        "ali@std.medipol.edu.tr",
        "ece@std.medipol.edu.tr",
    ]


def test_one_column_and_blank_lines():
    data = b"EMAIL\n\nali@std.medipol.edu.tr\n  \nhoca@medipol.edu.tr\n"
    assert read_csv_emails(data) == ["ali@std.medipol.edu.tr", "hoca@medipol.edu.tr"]


def test_short_rows_give_an_empty_cell():
    data = b"name,email\nAli,ali@std.medipol.edu.tr\nOnly a name\n"
    assert read_csv_emails(data) == ["ali@std.medipol.edu.tr", ""]


@pytest.mark.parametrize(
    "data",
    [
        b"",
        b"\n \n",
        "Öğrenci".encode("cp1254"),  # not UTF-8
        b"PK\x03\x04\x00\x00binary",  # an .xlsx renamed to .csv
        b"a" * (MAX_CSV_BYTES + 1),
        # a valid row, then a quote that is never closed (Liwa's review of #60)
        b'email,name\nali@std.medipol.edu.tr,Ali\nece@std.medipol.edu.tr,"Ece\n',
        b'ali@std.medipol.edu.tr\n"ece@std.medipol.edu.tr\n',
    ],
)
def test_unreadable_files(data):
    """Flow 4a: the file has the wrong format -> CSV_UNREADABLE, nothing is added."""
    with pytest.raises(AppError) as err:
        read_csv_emails(data)
    assert (err.value.code, err.value.status) == ("CSV_UNREADABLE", 422)
