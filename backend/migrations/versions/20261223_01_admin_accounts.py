"""Allow independent, locally provisioned administrators."""
from alembic import op


revision = "20261223_01"
down_revision = "20261212_03"
branch_labels = None
depends_on = None


def upgrade():
    op.drop_constraint("only_admin", "accounts", schema="platform_auth", type_="check")
    op.create_check_constraint(
        "admin_username", "accounts", "username ~ '^[a-z][a-z0-9_.-]{0,31}$'", schema="platform_auth",
    )


def downgrade():
    # Refuse to lose accounts. The old constraint fails if additional admins remain.
    op.create_check_constraint("only_admin", "accounts", "username = 'admin'", schema="platform_auth")
    op.drop_constraint("admin_username", "accounts", schema="platform_auth", type_="check")
