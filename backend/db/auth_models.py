from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Integer, MetaData, String, Table, true


SCHEMA = "platform_auth"
metadata = MetaData(schema=SCHEMA)
accounts = Table(
    "accounts", metadata,
    Column("username", String(32), primary_key=True),
    Column("password_hash", String(128), nullable=False),
    Column("must_change_password", Boolean, nullable=False),
    Column("enabled", Boolean, nullable=False, server_default=true()),
    Column("access_version", Integer, nullable=False, server_default="0"),
)
sessions = Table(
    "sessions", metadata,
    Column("digest", String(64), primary_key=True),
    Column("username", ForeignKey(accounts.c.username, ondelete="CASCADE"), nullable=False),
    Column("expires_at", DateTime(timezone=True), nullable=False),
)
