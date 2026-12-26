from pathlib import Path

import pytest

from sandbox.config import SandboxConfig
from sandbox.errors import SandboxError
from sandbox.runner import Sandbox

SERVICE = Path(__file__).parents[1]


def load(tmp_path: Path, text: str, name: str = "sandbox.yaml") -> SandboxConfig:
    path = tmp_path / name
    path.write_text(text, encoding="utf-8")
    return SandboxConfig.load(path)


def test_the_committed_config_sets_every_key() -> None:
    config = SandboxConfig.load(SERVICE / "sandbox.yaml")
    assert config.model_fields_set == set(SandboxConfig.model_fields)


def test_json_and_yaml_give_the_same_config(tmp_path: Path) -> None:
    from_yaml = load(tmp_path, "libraries:\n  - numpy==2.5.4\ntimeout_s: 5\n")
    from_json = load(tmp_path, '{"libraries": ["numpy==2.5.4"], "timeout_s": 5}', "sandbox.json")
    assert from_yaml == from_json


@pytest.mark.parametrize(
    "text",
    [
        "libraries: [numpy]",
        "libraries: ['numpy>=2']",
        "libraries: ['numpy==2.*']",
        "libraries: ['a==1 && curl x']",
        'libraries: ["a==1\\nRUN x"]',
        "libraries: ['--index-url==1']",
        'python: "3.13\\nRUN x"',
        "python: 3.10",
        "memory_mb: lots",
        "memory_mb: 0",
        "timeout_s: .inf",
        "cpus: true",
        "memory_mb: 64",
        "memory: 5",
        "- a list",
        "a: b: c",
    ],
)
def test_rejects_a_bad_config(tmp_path: Path, text: str) -> None:
    with pytest.raises(SandboxError, match="Bad sandbox config"):
        load(tmp_path, text)


def test_rejects_a_missing_file(tmp_path: Path) -> None:
    with pytest.raises(SandboxError, match="Bad sandbox config"):
        SandboxConfig.load(tmp_path / "absent.yaml")


def test_the_image_changes_with_the_libraries_and_not_with_their_order() -> None:
    one = Sandbox(SandboxConfig(libraries=["a==1", "b==2"]))
    assert one.image == Sandbox(SandboxConfig(libraries=["b==2", "a==1"], timeout_s=1)).image
    assert one.image != Sandbox(SandboxConfig(libraries=["a==1", "b==3"])).image
