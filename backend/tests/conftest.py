from pathlib import Path
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base, get_db
import app.main as main_module
from app.seed import seed_database


@pytest.fixture()
def isolated_db(tmp_path: Path):
    """Create a fresh temporary SQLite database per test."""
    db_file = tmp_path / "test_medistock.db"
    test_engine = create_engine(
        f"sqlite:///{db_file}",
        connect_args={"check_same_thread": False},
    )
    TestingSessionLocal = sessionmaker(bind=test_engine, autoflush=False, autocommit=False)
    Base.metadata.create_all(bind=test_engine)
    db = TestingSessionLocal()
    try:
        yield db, TestingSessionLocal, test_engine
    finally:
        db.close()
        Base.metadata.drop_all(bind=test_engine)
        test_engine.dispose()


@pytest.fixture()
def client(isolated_db, monkeypatch):
    """Provide a FastAPI TestClient wired to an isolated temporary SQLite database."""
    db, TestingSessionLocal, test_engine = isolated_db
    seed_database(db)

    monkeypatch.setattr(main_module, "engine", test_engine)
    monkeypatch.setattr(main_module, "SessionLocal", TestingSessionLocal)

    def override_get_db():
        session = TestingSessionLocal()
        try:
            yield session
        finally:
            session.close()

    main_module.app.dependency_overrides[get_db] = override_get_db
    main_module.insights_limiter.reset()
    main_module.simulate_limiter.reset()
    main_module.login_limiter.reset()
    with TestClient(main_module.app) as test_client:
        yield test_client
    main_module.app.dependency_overrides.clear()
