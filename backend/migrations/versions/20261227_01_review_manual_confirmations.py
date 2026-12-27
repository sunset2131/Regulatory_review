"""Keep the authenticated decision separate from machine-generated reports."""

from alembic import op
import sqlalchemy as sa


revision = "20261227_01"
down_revision = "20261223_01"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "review_manual_confirmations",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("review_run_id", sa.Integer(), sa.ForeignKey("review_runs.id", ondelete="CASCADE"),
                  nullable=False, unique=True),
        sa.Column("username", sa.String(32), nullable=False),
        sa.Column("reason", sa.String(500), nullable=True),
        sa.CheckConstraint("length(username) BETWEEN 1 AND 32", name="ck_review_manual_confirmation_username"),
        sa.CheckConstraint("reason IS NULL OR length(reason) BETWEEN 1 AND 500", name="ck_review_manual_confirmation_reason"),
    )


def downgrade():
    op.execute("LOCK TABLE review_manual_confirmations IN ACCESS EXCLUSIVE MODE")
    if op.get_bind().scalar(sa.text("SELECT 1 FROM review_manual_confirmations LIMIT 1")):
        raise RuntimeError("已有人工确认记录，降级会丢失确认人和说明，已停止。")
    op.drop_table("review_manual_confirmations")
