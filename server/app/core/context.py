from contextvars import ContextVar

# (ip, user agent) of the request being served, so audit entries need no request plumbing.
client_meta_var: ContextVar[tuple[str | None, str | None]] = ContextVar(
    "client_meta", default=(None, None)
)
