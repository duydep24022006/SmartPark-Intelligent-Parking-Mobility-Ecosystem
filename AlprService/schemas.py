"""HTTP request models for the local ALPR service."""
from pydantic import BaseModel


class RecognizeRequest(BaseModel):
    image: str
