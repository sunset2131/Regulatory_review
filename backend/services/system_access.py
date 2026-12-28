"""Per-request business visibility. Workers persist ownership independently of the request."""
from contextlib import contextmanager
from contextvars import ContextVar

from sqlalchemy import and_, event, or_, select
from sqlalchemy.orm import Session, with_loader_criteria

from db.models import (
    K8SWorkbookExtraction, ReviewItem, ReviewManualConfirmation, ReviewMilestoneSummary,
    ReviewNotification, ReviewRun, ReviewTask, ReviewUpload, System, SystemContact,
    SystemContactConversion, SystemGrant, WorkbookExtraction,
)
from services.authentication import ADMIN

# Internal workers and the admin UI see every system. Existing service credentials
# retain only the original administrator's data, independent of browser grants.
_actor = ContextVar("review_actor", default=None)
_SERVICE = object()


@contextmanager
def request_scope(username=None, *, service=False):
    token = _actor.set(_SERVICE if service else username)
    try:
        yield
    finally:
        _actor.reset(token)


def submitter():
    actor = _actor.get()
    return actor if isinstance(actor, str) else ADMIN


def restricted():
    return _actor.get() not in (None, ADMIN)


def system_ids():
    # Core aliases avoid recursively applying ORM criteria to the scope itself.
    s = System.__table__.alias("allowed_system")
    g = SystemGrant.__table__.alias("allowed_grant")
    owner = submitter()
    predicate = s.c.owner_username == owner
    if _actor.get() is not _SERVICE:
        predicate = or_(predicate, s.c.id.in_(select(g.c.system_id).where(g.c.username == owner)))
    return select(s.c.id).where(predicate).correlate(None)


def task_filter():
    return or_(ReviewTask.system_id.in_(system_ids()),
               and_(ReviewTask.system_id.is_(None), ReviewTask.submitted_by == submitter()))


@event.listens_for(Session, "do_orm_execute")
def _limit_business_rows(state):
    if (not restricted() or not state.is_orm_statement or state.is_column_load
            or not (state.is_select or state.is_update or state.is_delete)):
        return
    if state.execution_options.get("global_reservation"):
        return
    ids = system_ids()
    runs = ReviewRun.__table__.alias("allowed_run")
    run_ids = select(runs.c.id).where(runs.c.system_id.in_(ids)).correlate(None)
    criteria = {
        System: System.id.in_(ids),
        ReviewTask: task_filter(),
        ReviewUpload: and_(ReviewUpload.submitted_by == submitter(),
                           or_(ReviewUpload.system_id.is_(None), ReviewUpload.system_id.in_(ids))),
        ReviewManualConfirmation: ReviewManualConfirmation.review_run_id.in_(run_ids),
        ReviewMilestoneSummary: ReviewMilestoneSummary.review_run_id.in_(run_ids),
    }
    for model in (ReviewRun, ReviewItem, WorkbookExtraction, K8SWorkbookExtraction,
                  SystemContact, SystemContactConversion, ReviewNotification):
        criteria[model] = model.system_id.in_(ids)
    state.statement = state.statement.options(*(
        with_loader_criteria(model, predicate, include_aliases=True, propagate_to_loaders=False)
        for model, predicate in criteria.items()
    ))
