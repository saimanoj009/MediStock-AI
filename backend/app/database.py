from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import sessionmaker, DeclarativeBase
from .config import settings

connect_args = {"check_same_thread": False} if settings.database_url.startswith("sqlite") else {}
engine = create_engine(settings.database_url, connect_args=connect_args, pool_pre_ping=True)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)


class Base(DeclarativeBase):
    pass


def ensure_schema_upgrades(target_engine) -> None:
    """Safely add new nullable columns to existing tables without dropping data."""
    inspector = inspect(target_engine)
    if "transfer_proposals" in inspector.get_table_names():
        columns = {col["name"] for col in inspector.get_columns("transfer_proposals")}
        if "reviewer_user_id" not in columns:
            with target_engine.begin() as conn:
                conn.execute(
                    text(
                        "ALTER TABLE transfer_proposals "
                        "ADD COLUMN reviewer_user_id INTEGER REFERENCES users(id)"
                    )
                )


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
