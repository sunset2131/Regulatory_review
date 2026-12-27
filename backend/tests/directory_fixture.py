"""Synthetic, fully populated records for task and delivery tests."""
from sqlalchemy import select

from db.models import AddressBookContact, SystemContact


def _person(db, email):
    row = db.scalar(select(AddressBookContact).where(AddressBookContact.email == email))
    if row is None:
        row = AddressBookContact(name="王明", email=email, phone="13956781234", enabled=True)
        db.add(row)
        db.flush()
    return row


def directory_selection(session_factory, email="owner@example.com"):
    with session_factory.begin() as db:
        row = _person(db, email)
        return [{"address_book_contact_id": row.id, "address_book_version": row.version, "enabled": True}]


def add_linked_owner(db, system_id, email):
    person = _person(db, email)
    link = SystemContact(system_id=system_id, address_book_contact_id=person.id, name=person.name,
                         email=person.email, phone=person.phone, enabled=True)
    db.add(link)
    db.flush()
    return link
