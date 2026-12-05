import argparse
from getpass import getpass
import logging
import sys

from sqlalchemy.orm import Session

from .auth import hash_password
from .config import settings
from .database import Base, SessionLocal, engine, ensure_schema_upgrades
from .models import User

logger = logging.getLogger("medistock.bootstrap")


def bootstrap_admin(
    db: Session,
    email: str,
    password: str,
    full_name: str = "System Administrator",
) -> bool:
    """Create the initial administrator account once if no admin exists yet.

    Never logs plaintext passwords. Refuses to create additional admins if one already exists.
    """
    existing_admin = db.query(User).filter(User.role == "admin").first()
    if existing_admin is not None:
        logger.info("bootstrap_admin_skipped reason=admin_already_exists")
        return False

    cleaned_email = email.strip().lower()
    if not cleaned_email or "@" not in cleaned_email:
        raise ValueError("A valid administrator email address is required.")
    if len(password) < 8:
        raise ValueError("Administrator password must be at least 8 characters.")

    if db.query(User).filter(User.email == cleaned_email).first() is not None:
        raise ValueError("A user with this email already exists.")

    admin_user = User(
        full_name=full_name.strip() or "System Administrator",
        email=cleaned_email,
        password_hash=hash_password(password),
        role="admin",
        facility_id=None,
        is_active=True,
    )
    db.add(admin_user)
    db.commit()
    logger.info("bootstrap_admin_created email=%s", cleaned_email)
    return True


def main() -> int:
    parser = argparse.ArgumentParser(
        description="One-time initial administrator bootstrap for MediStock AI."
    )
    parser.add_argument("--email", default=settings.bootstrap_admin_email, help="Admin email")
    parser.add_argument("--name", default=settings.bootstrap_admin_name, help="Admin full name")
    parser.add_argument(
        "--password",
        default=settings.bootstrap_admin_password,
        help="Admin password (if omitted, prompts securely)",
    )
    args = parser.parse_args()

    email = args.email.strip() if args.email else input("Admin email: ").strip()
    password = args.password if args.password else getpass("Admin password (min 8 chars): ")

    Base.metadata.create_all(bind=engine)
    ensure_schema_upgrades(engine)

    with SessionLocal() as db:
        created = bootstrap_admin(db, email=email, password=password, full_name=args.name)
        if created:
            print(f"Initial administrator created for {email.lower()}.")
        else:
            print("Bootstrap skipped: an administrator account already exists.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
