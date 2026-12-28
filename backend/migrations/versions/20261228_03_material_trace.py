"""Private, task-owned material diagnostics."""
from alembic import op
import sqlalchemy as sa

revision = "20261228_03"
down_revision = "20261228_02"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("review_tasks", sa.Column("material_trace_json", sa.Text(), nullable=True))


def downgrade():
    op.drop_column("review_tasks", "material_trace_json")
