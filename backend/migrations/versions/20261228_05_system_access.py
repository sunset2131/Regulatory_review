"""Keep historical records in the administrator's workspace."""
from alembic import op
import sqlalchemy as sa

revision = "20261228_05"
down_revision = "20261228_04"
branch_labels = None
depends_on = None


def upgrade():
    # Existing non-admin tabs may still hold content from the shared workspace.
    op.execute("DELETE FROM platform_auth.sessions WHERE username <> 'admin'")
    op.add_column("accounts", sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.true()), schema="platform_auth")
    op.add_column("accounts", sa.Column("access_version", sa.Integer(), nullable=False, server_default="0"), schema="platform_auth")
    op.add_column("systems", sa.Column("owner_username", sa.String(32), nullable=False, server_default="admin"))
    op.create_index("ix_systems_owner_username", "systems", ["owner_username"])
    for table in ("review_tasks", "review_uploads"):
        op.add_column(table, sa.Column("submitted_by", sa.String(32), nullable=False, server_default="admin"))
    op.create_table("system_grants",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("username", sa.String(32), sa.ForeignKey("platform_auth.accounts.username", ondelete="CASCADE"), nullable=False),
        sa.Column("system_id", sa.Integer(), sa.ForeignKey("systems.id", ondelete="CASCADE"), nullable=False),
        sa.UniqueConstraint("username", "system_id", name="uq_system_grants_user_system"))


def downgrade():
    if op.get_bind().scalar(sa.text("""
        SELECT EXISTS (SELECT 1 FROM platform_auth.accounts WHERE username <> 'admin')
            OR EXISTS (SELECT 1 FROM systems WHERE owner_username <> 'admin')
            OR EXISTS (SELECT 1 FROM system_grants)
            OR EXISTS (SELECT 1 FROM review_tasks WHERE submitted_by <> 'admin')
            OR EXISTS (SELECT 1 FROM review_uploads WHERE submitted_by <> 'admin')
    """)):
        raise RuntimeError("存在普通账号或独立数据，禁止退回共享数据版本。")
    op.drop_table("system_grants")
    for table in ("review_tasks", "review_uploads"):
        op.drop_column(table, "submitted_by")
    op.drop_column("systems", "owner_username")
    op.drop_column("accounts", "access_version", schema="platform_auth")
    op.drop_column("accounts", "enabled", schema="platform_auth")
