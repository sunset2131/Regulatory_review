"""Persist upload opt-in and the private full-review manifest."""
from alembic import op
import sqlalchemy as sa

revision = "20261228_02"
down_revision = "20261228_01"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("review_uploads", sa.Column("incremental", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.add_column("review_runs", sa.Column("incremental_manifest_json", sa.Text(), nullable=True))


def downgrade():
    op.drop_column("review_runs", "incremental_manifest_json")
    op.drop_column("review_uploads", "incremental")
