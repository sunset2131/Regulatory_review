"""Fence stale workers and retain only pre-dispatch recovery fingerprints."""
from alembic import op
import sqlalchemy as sa

revision = "20261228_04"
down_revision = "20261228_03"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("review_tasks", sa.Column("execution_generation", sa.Integer(), nullable=False, server_default="0"))
    op.add_column("review_tasks", sa.Column("recovery_json", sa.Text(), nullable=True))


def downgrade():
    op.drop_column("review_tasks", "recovery_json")
    op.drop_column("review_tasks", "execution_generation")
