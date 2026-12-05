from fastapi import APIRouter

from app.api.routes import auth, health, invitations, orgs

api_router = APIRouter(prefix="/api")
api_router.include_router(health.router)
api_router.include_router(auth.router)
api_router.include_router(orgs.router)
api_router.include_router(invitations.router)
