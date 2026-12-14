from fastapi import APIRouter

from app.api.routes import (
    auth,
    documents,
    health,
    invitations,
    invoices,
    orgs,
    reports,
    vendors,
    workspace,
)

api_router = APIRouter(prefix="/api")
api_router.include_router(health.router)
api_router.include_router(auth.router)
api_router.include_router(orgs.router)
api_router.include_router(invitations.router)
api_router.include_router(documents.router)
api_router.include_router(invoices.router)
api_router.include_router(vendors.router)
api_router.include_router(workspace.router)
api_router.include_router(reports.analytics)
api_router.include_router(reports.exports)
api_router.include_router(reports.views)
api_router.include_router(reports.settings)
