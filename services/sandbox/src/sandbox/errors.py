class SandboxError(Exception):
    """The run gave no result: bad config, Docker down, or an image build error."""


class SandboxBusyError(SandboxError):
    """`max_concurrent_runs` are already running."""
