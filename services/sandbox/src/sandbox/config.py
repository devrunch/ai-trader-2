from pathlib import Path
from typing import Annotated, Literal, Self

import yaml
from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

from sandbox.errors import SandboxError

Limit = Literal["timeout_s", "memory_mb", "max_processes", "tmp_mb", "max_output_kb"]

# Both land in a Dockerfile, so anything but a plain version or an exact pin is refused.
PythonVersion = Annotated[str, Field(pattern=r"^3\.[0-9]+(\.[0-9]+)?$")]
PinnedLibrary = Annotated[
    str, Field(pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]*(\[[A-Za-z0-9,._-]+\])?==[A-Za-z0-9][A-Za-z0-9.+!_-]*$")
]
PositiveInt = Annotated[int, Field(gt=0)]
PositiveFloat = Annotated[float, Field(gt=0, allow_inf_nan=False)]


class SandboxConfig(BaseModel):
    """What a run may use (`sandbox.yaml`, or JSON with the same keys)."""

    model_config = ConfigDict(frozen=True, extra="forbid", strict=True)

    python: PythonVersion = "3.13"
    libraries: list[PinnedLibrary] = []
    timeout_s: PositiveFloat = 10
    memory_mb: PositiveInt = 256
    cpus: PositiveFloat = 1
    max_processes: PositiveInt = 64
    tmp_mb: PositiveInt = 64
    max_output_kb: PositiveInt = 256
    max_concurrent_runs: PositiveInt = 2
    max_request_mb: PositiveInt = 8

    @model_validator(mode="after")
    def _tmp_fits_in_memory(self) -> Self:
        if self.tmp_mb >= self.memory_mb:
            raise ValueError("tmp_mb must be below memory_mb: /tmp is held in memory")
        return self

    @classmethod
    def load(cls, path: Path) -> Self:
        try:
            # JSON is valid YAML, so one parser reads both.
            return cls.model_validate(yaml.safe_load(path.read_text(encoding="utf-8")) or {})
        except (OSError, yaml.YAMLError, ValidationError) as error:
            raise SandboxError(f"Bad sandbox config {path}: {error}") from error
