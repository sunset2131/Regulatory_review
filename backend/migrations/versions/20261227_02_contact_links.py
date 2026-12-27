"""Link explicitly confirmed owners without inferring relationships from text."""
from alembic import op
import sqlalchemy as sa


revision = "20261227_02"
down_revision = "20261227_01"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("systems", sa.Column("contacts_version", sa.Integer(), nullable=False, server_default="0"))
    op.add_column("review_tasks", sa.Column("contacts_version", sa.Integer()))
    op.add_column("review_tasks", sa.Column("contact_notice", sa.String(255)))
    op.add_column("review_runs", sa.Column("notification_contacts_version", sa.Integer()))
    op.add_column("address_book_contacts", sa.Column("version", sa.String(32)))
    op.execute("UPDATE address_book_contacts SET version = replace(gen_random_uuid()::text, '-', '')")
    op.alter_column("address_book_contacts", "version", nullable=False)
    op.add_column("system_contacts", sa.Column("address_book_contact_id", sa.Integer(),
                                             sa.ForeignKey("address_book_contacts.id")))
    op.create_index("uq_system_contacts_owner", "system_contacts", ["address_book_contact_id", "system_id"],
                    unique=True)
    op.create_table(
        "system_contact_conversions",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("system_id", sa.Integer(), sa.ForeignKey("systems.id", ondelete="CASCADE"), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("previous_json", sa.Text(), nullable=False),
        sa.Column("username", sa.String(32), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("restored_by", sa.String(32)),
        sa.Column("restored_at", sa.DateTime()),
        sa.UniqueConstraint("system_id", "version", name="uq_contact_conversion_version"),
    )


def downgrade():
    op.execute("LOCK TABLE systems, system_contacts, system_contact_conversions, address_book_contacts, "
               "review_runs, review_tasks IN ACCESS EXCLUSIVE MODE")
    used = op.get_bind().scalar(sa.text("""
        SELECT EXISTS (SELECT FROM system_contact_conversions)
            OR EXISTS (SELECT FROM system_contacts WHERE address_book_contact_id IS NOT NULL)
            OR EXISTS (SELECT FROM systems WHERE contacts_version <> 0)
            OR EXISTS (SELECT FROM review_tasks WHERE contacts_version IS NOT NULL OR contact_notice IS NOT NULL)
            OR EXISTS (SELECT FROM review_runs WHERE notification_contacts_version IS NOT NULL)
    """))
    if used:
        raise RuntimeError("已有负责人关联、转换或通知版本记录，降级会丢失数据，已停止。")
    op.drop_table("system_contact_conversions")
    op.drop_index("uq_system_contacts_owner", table_name="system_contacts")
    op.drop_column("system_contacts", "address_book_contact_id")
    op.drop_column("address_book_contacts", "version")
    op.drop_column("review_runs", "notification_contacts_version")
    op.drop_column("review_tasks", "contact_notice")
    op.drop_column("review_tasks", "contacts_version")
    op.drop_column("systems", "contacts_version")
