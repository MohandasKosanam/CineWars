"""Extract supplied CineWars V2 assets cleanly into the project workspace."""
import json
import os
import shutil
import zipfile
from pathlib import Path

ROOT = Path(r"c:\Users\mohan\Downloads\CineWars")
DOWNLOADS = Path(r"c:\Users\mohan\Downloads")

DB_ZIP = DOWNLOADS / "Cinema_Card_Game_Movie_Database_V2.zip"
KIT_ZIP = DOWNLOADS / "CineWars_Card_Design_Kit_V1.zip"
CARD_BACK_SRC = DOWNLOADS / "Minimal CineWars Starfield Card Back.png"

def main():
    # Create target directories
    dirs = [
        ROOT / "database" / "migrations",
        ROOT / "data",
        ROOT / "client" / "public" / "assets" / "portraits",
        ROOT / "scripts",
        ROOT / "docs",
    ]
    for d in dirs:
        d.mkdir(parents=True, exist_ok=True)

    # 1. Extract movie database & postgresql seed
    with zipfile.ZipFile(DB_ZIP) as z:
        z.extract("cinema_game.sqlite3", ROOT / "database")
        z.extract("postgresql_seed.sql", ROOT / "database")
        z.extract("dataset_statistics.json", ROOT / "data")
    print("Extracted cinema_game.sqlite3, postgresql_seed.sql, dataset_statistics.json")

    # 2. Extract frozen 200-card JSON and all 175 celebrity portraits
    portrait_count = 0
    with zipfile.ZipFile(KIT_ZIP) as z:
        cards_raw = z.read("CineWars_Card_Design_Kit/cards.json").decode("utf-8")
        cards = json.loads(cards_raw)
        # Normalize portrait paths to web-root relative /assets/portraits/<id>.<ext>
        for c in cards:
            if c.get("type") == "celebrity" and c.get("portrait"):
                fname = os.path.basename(c["portrait"])
                c["portrait"] = f"/assets/portraits/{fname}"
        (ROOT / "data" / "cards.json").write_text(
            json.dumps(cards, indent=2, ensure_ascii=False), encoding="utf-8"
        )
        for info in z.infolist():
            if info.filename.startswith("CineWars_Card_Design_Kit/assets/portraits/") and not info.is_dir():
                fname = os.path.basename(info.filename)
                target = ROOT / "client" / "public" / "assets" / "portraits" / fname
                with z.open(info) as src, open(target, "wb") as dst:
                    shutil.copyfileobj(src, dst)
                portrait_count += 1
    print(f"Extracted {len(cards)} cards to data/cards.json and {portrait_count} portraits")

    # 3. Copy approved minimalist universal card back (1060x1484, exact 5:7)
    card_back_dst = ROOT / "client" / "public" / "assets" / "card-back.png"
    shutil.copy2(CARD_BACK_SRC, card_back_dst)
    print(f"Copied approved card back to {card_back_dst} ({card_back_dst.stat().st_size} bytes)")

    # 4. Create portrait_overrides.json if absent
    overrides_path = ROOT / "data" / "portrait_overrides.json"
    if not overrides_path.exists():
        overrides_path.write_text("{}\n", encoding="utf-8")

    # 5. Optimize portrait JPEGs check & verify every celebrity card has its portrait file
    missing = []
    for c in cards:
        if c["type"] == "celebrity":
            p = ROOT / "client" / "public" / c["portrait"].lstrip("/")
            if not p.exists():
                missing.append((c["id"], c["portrait"]))
    print(f"Missing portrait files: {len(missing)}")
    if missing:
        for m in missing:
            print("  MISSING:", m)

if __name__ == "__main__":
    main()
