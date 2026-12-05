from datetime import date, timedelta
from sqlalchemy.orm import Session
from .models import Facility, Medicine, Inventory, Batch, Consumption
import random

def seed_database(db: Session) -> None:
    if db.query(Facility).first():
        return
    random.seed(17)
    facilities = [
        Facility(name="District General Hospital", city="Guntur", transit_region="Central"),
        Facility(name="Community Health Centre North", city="Tenali", transit_region="Central"),
        Facility(name="Urban Primary Health Centre", city="Vijayawada", transit_region="Central"),
        Facility(name="Rural Health Centre East", city="Mangalagiri", transit_region="Central"),
        Facility(name="Community Hospital South", city="Narasaraopet", transit_region="South"),
    ]
    medicines = [
        Medicine(name="Paracetamol 500 mg", category="Analgesic", unit="tablets", reorder_level=100),
        Medicine(name="Amoxicillin 500 mg", category="Antibiotic", unit="capsules", reorder_level=60),
        Medicine(name="ORS Sachet", category="Rehydration", unit="sachets", reorder_level=50),
        Medicine(name="Metformin 500 mg", category="Diabetes care", unit="tablets", reorder_level=80),
        Medicine(name="Amlodipine 5 mg", category="Cardiovascular", unit="tablets", reorder_level=60),
        Medicine(name="Salbutamol Inhaler", category="Respiratory", unit="inhalers", reorder_level=15),
    ]
    db.add_all(facilities + medicines)
    db.flush()
    today = date.today()
    for fi, facility in enumerate(facilities):
        for mi, medicine in enumerate(medicines):
            base_daily = [18, 8, 6, 12, 7, 2][mi] * (1 + (fi % 3) * 0.18)
            stock_grid = [
                [35, 180, 90, 220, 140, 24],
                [240, 25, 160, 70, 95, 8],
                [110, 130, 30, 55, 40, 35],
                [75, 85, 210, 180, 20, 12],
                [190, 65, 75, 35, 130, 18],
            ]
            inv = Inventory(
                facility_id=facility.id, medicine_id=medicine.id,
                daily_consumption=round(base_daily, 2),
                lead_time_days=[7, 5, 4, 6, 8][fi],
                safety_buffer_days=3, inbound_qty=0 if (fi + mi) % 3 else 25
            )
            db.add(inv)
            db.flush()
            total = stock_grid[fi][mi]
            first = int(total * 0.55)
            db.add_all([
                Batch(inventory_id=inv.id, batch_code=f"B{fi+1}{mi+1}A", quantity=first,
                      expiry_date=today + timedelta(days=18 + ((fi*7+mi*5) % 95))),
                Batch(inventory_id=inv.id, batch_code=f"B{fi+1}{mi+1}B", quantity=total-first,
                      expiry_date=today + timedelta(days=100 + ((fi*11+mi*9) % 220)))
            ])
            for day in range(30, 0, -1):
                seasonal = 1.0 + 0.12 * (1 if day % 7 in (0, 1) else 0)
                qty = max(0.0, random.gauss(base_daily * seasonal, max(0.5, base_daily * 0.12)))
                db.add(Consumption(inventory_id=inv.id, consumed_on=today-timedelta(days=day), quantity=round(qty, 2)))
    db.commit()
