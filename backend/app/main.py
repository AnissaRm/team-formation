"""Application factory. Owner: Anissa.

Every module router is registered here once, on day one, so that nobody else needs to
edit this file. Add endpoints in your own module's router.py.
"""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from starlette.concurrency import run_in_threadpool

from app.core.config import get_settings
from app.core.errors import install_error_handlers
from app.core.security import install_request_guard
from app.modules.alternatives.router import router as alternatives_router
from app.modules.auth.router import router as auth_router
from app.modules.catalog.router import router as catalog_router
from app.modules.evaluation.router import router as evaluation_router
from app.modules.generation import service as generation_service
from app.modules.generation.router import router as generation_router
from app.modules.notifications.router import router as notifications_router
from app.modules.profiles import lock_job
from app.modules.profiles.router import router as profiles_router
from app.modules.projects.router import router as projects_router
from app.modules.publish.router import router as publish_router
from app.modules.requests.router import router as requests_router
from app.modules.teams.router import router as teams_router

API_PREFIX = "/api/v1"


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()
    # Generation runs left "running" by a previous server process can never finish
    # (Back-End tab, step 4). Skipped in tests, which use their own database fixture.
    if settings.app_env != "test":
        await run_in_threadpool(generation_service.fail_unfinished_runs)
    # Lock job (Yosr, REQ-26): locks projects whose lock date passed, every minute, so
    # pending requests expire even if nobody opens the project. Off when
    # LOCK_JOB_ENABLED=false (the tests).
    if settings.lock_job_enabled:
        lock_job.start_scheduler()
    try:
        yield
    finally:
        lock_job.stop_scheduler()


def create_app() -> FastAPI:
    app = FastAPI(
        title="Intelligent University Team Formation System",
        version="0.1.0",
        docs_url="/docs",
        openapi_url=f"{API_PREFIX}/openapi.json",
        lifespan=lifespan,
    )

    # Yosr's core (PR #6): one error shape for every error (contract section 4), and the
    # X-Requested-With: fetch check that blocks cross-site form posts (SEC-7).
    install_error_handlers(app)
    install_request_guard(app)

    @app.get(f"{API_PREFIX}/health", tags=["health"])
    def health() -> dict[str, str]:
        return {"status": "ok"}

    app.include_router(auth_router, prefix=API_PREFIX)
    app.include_router(profiles_router, prefix=API_PREFIX)
    app.include_router(catalog_router, prefix=API_PREFIX)
    app.include_router(projects_router, prefix=API_PREFIX)
    app.include_router(requests_router, prefix=API_PREFIX)
    app.include_router(publish_router, prefix=API_PREFIX)
    app.include_router(generation_router, prefix=API_PREFIX)
    app.include_router(evaluation_router, prefix=API_PREFIX)
    app.include_router(alternatives_router, prefix=API_PREFIX)
    app.include_router(teams_router, prefix=API_PREFIX)
    app.include_router(notifications_router, prefix=API_PREFIX)

    return app


app = create_app()
