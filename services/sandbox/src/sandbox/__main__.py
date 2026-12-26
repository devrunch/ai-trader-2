import argparse
import os
import sys
from pathlib import Path

import uvicorn

from sandbox.app import create_app
from sandbox.config import SandboxConfig
from sandbox.errors import SandboxError
from sandbox.observability import configure_logging
from sandbox.runner import Sandbox


def main() -> None:
    parser = argparse.ArgumentParser(description="Run the sandbox service.")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8200)
    parser.add_argument("--config", type=Path, default=Path("sandbox.yaml"))
    args = parser.parse_args()
    configure_logging()
    try:
        app = create_app(Sandbox(SandboxConfig.load(args.config)), os.environ.get("SANDBOX_TOKEN", ""))
    except SandboxError as error:
        sys.exit(str(error))
    uvicorn.run(app, host=args.host, port=args.port, log_config=None, access_log=False)


if __name__ == "__main__":
    main()
