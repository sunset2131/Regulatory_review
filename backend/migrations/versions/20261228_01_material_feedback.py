"""Keep upload reminders and final switch diagnostics with their task."""
from alembic import op
import sqlalchemy as sa

revision = "20261228_01"
down_revision = "20261227_02"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("review_tasks", sa.Column("material_feedback_json", sa.Text(), nullable=True))


def downgrade():
    op.drop_column("review_tasks", "material_feedback_json")
