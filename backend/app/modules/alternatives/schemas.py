"""Pydantic request and response models of the `alternatives` module. Owner: Liwa."""

from typing import Literal
from uuid import UUID

from pydantic import StrictBool

from app.modules.generation.schemas import ConfigurationSummaryOut
from app.modules.profiles.schemas import CamelModel


class AlternativeSummary(CamelModel):
    configuration_id: UUID
    kind: Literal["draft", "alternative"]
    summary: ConfigurationSummaryOut


class Alternatives(CamelModel):
    draft: AlternativeSummary
    alternatives: list[AlternativeSummary]


class SelectRequest(CamelModel):
    confirm_replace: StrictBool
