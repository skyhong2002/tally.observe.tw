"""Build the 2022-11-26 rehearsal roster and official results from CEC votedata.zip."""

import argparse
import csv
import io
import json
import re
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path
from zipfile import ZipFile

DATE = "2022-11-26"
DATA = Path(__file__).resolve().parents[2] / "data/research/2022"
ZIP_PATH = "https://data.cec.gov.tw/選舉資料庫/votedata.zip"
TICKETS = "https://db.cec.gov.tw/static/elections/data/tickets/ELC"
REFERENDUM_URL = "https://web.cec.gov.tw/central/article/45939"

# The downloadable archive and the website assign different subject codes.
# The archive codes are retained in the rehearsal roster.
LOCAL = {
    "D1": ("鄉鎮市長", "D2", "00", "664d46a37f4f38296ad0b9d0f24adab4", "D"),
    "D2": ("直轄市山地原住民區長", "D1", "00", "4adab8fcd6f5426b4f0347fbc985fbab", "D"),
    "R1": ("鄉鎮市民代表", "R2", "R1", "ca0467b0c2645f87fa3589a51eccc221", "A"),
    "R2": ("鄉鎮市民代表（平地原住民）", "R2", "R2", "17d56dd1b9d6a5cac41513c443ca1569", "A"),
    "R3": ("直轄市山地原住民區民代表", "R1", "R3", "d2aa09058066659f5b69af53ed16ccfa", "A"),
    "V1": ("村里長", "V0", "00", "0bd11a4b3f092aae2811741428ec3e3d", "L"),
}
# Candidate names in the ZIP use CEC private characters. These equivalents were
# obtained by joining the official ticket JSON on district codes and ballot number.
# Characters still in private-use areas preserve the published CEC representation.
NAME_CHARACTERS = {
    0xE005: 0x3CF5, 0xE00F: 0x417F, 0xE011: 0x2137C, 0xE014: 0x2B387, 0xE018: 0x2F97F,
    0xE031: 0x2C9F7, 0xE032: 0x209CA, 0xE038: 0x2F8DB, 0xE03C: 0xFCFBF, 0xE040: 0x2F92F,
    0xE048: 0x2CE43, 0xE05D: 0xF91E1, 0xE060: 0x2F940, 0xE061: 0x2F8FC, 0xE062: 0x2F843,
    0xE063: 0xF9805,
}
EXPECTED = {"C1": 6, "C2": 15, "T1": 80, "T2": 135, "D1": 198, "D2": 6, "R1": 638,
            "R2": 27, "R3": 16, "V1": 7748, "A1": 1}


def read_csv(archive, path):
    return csv.reader(io.StringIO(archive.read(path).decode("utf-8-sig")))


def candidate(row, parties):
    raw = row[6].strip()
    decoded = re.sub(r"@([A-Fa-f0-9]{4,6})@", lambda match: chr(int(match[1], 16)), raw)
    name = unicodedata.normalize("NFC", decoded.translate(NAME_CHARACTERS))
    person = {"no": int(row[5]), "name": name, "party": parties[row[7]]}
    if raw != name:
        person["rawName"] = raw
    return person


def local_races(archive, prefix, category):
    office, subject, legis, theme, level = LOCAL[category]

    def table(name):
        return read_csv(archive, f"{prefix}{category}/{name}.csv")

    places = {tuple(row[:5]): row[5].strip() for row in table("elbase")}
    parties = dict(table("elpaty"))
    profiles = {tuple(row[:5]): row for row in table("elprof") if row[5] == "0000"}
    totals = {}
    pending_draws = set()
    for row in table("elctks"):
        if row[5] != "0000":
            continue
        key = tuple(row[:5])
        totals[key, int(row[6])] = int(row[7])
        if row[9].strip() == "?":
            pending_draws.add(key)
    candidates = defaultdict(list)
    for row in table("elcand"):
        candidates[tuple(row[:5])].append(candidate(row, parties))

    for key, people in candidates.items():
        province, city, area, department, village = key
        county_key = (province, city, "00", "000", "0000")
        city_code = f"{province}_{city}"
        county = places[county_key]
        township = places[(province, city, "00", department, "0000")]
        place = places[key]
        if category == "V1":
            label = f"{county}{township}{place}"
            localities = [place, township + place]
        else:
            label = county + place
            localities = [township]
        contest_id = f"2022-{category}-{'_'.join(key)}"
        location_url = f"{TICKETS}/{subject}/{legis}/{theme}/{level}/{'_'.join(county_key)}.json"
        people.sort(key=lambda person: person["no"])
        votes = {person["name"]: totals[key, person["no"]] for person in people}
        profile = profiles[key]
        if len(votes) != len(people) or sum(votes.values()) != int(profile[6]):
            raise ValueError(f"Candidate totals do not match the CEC profile for {contest_id}")
        race = {
            "id": contest_id,
            "kind": "local",
            "subject": category,
            "legislatorType": legis,
            "legislatorDesc": "平地原住民" if category == "R2" else None,
            "themeId": theme,
            "themeName": f"{label}・{office}",
            "voteDate": DATE,
            "city": county,
            "cityCode": city_code,
            "district": place,
            "areaCode": area,
            "townships": localities,
            # Each draw in this archive has one seat awaiting assignment.
            "seats": int(profile[16]) + (key in pending_draws),
            "candidates": people,
        }
        yield race, {"url": location_url, "votes": votes}


def referendum(archive):
    filename = next(name for name in archive.namelist() if name.endswith("/第１案修憲複決/rftckt.csv"))
    reader = read_csv(archive, filename)
    fields = next(reader)
    row = next(dict(zip(fields, line)) for line in reader if line[:6] == ["00", "000", "00", "000", "0000", "0000"])
    votes = {"同意": int(row["agree_ticket"]), "不同意": int(row["disagree_ticket"])}
    race = {
        "id": "2022-referendum-1",
        "kind": "referendum",
        "subject": "A1",
        "legislatorType": "00",
        "legislatorDesc": None,
        "themeId": "29544e31d0287e5b7f5e7d54ca3b30d6",
        "themeName": "憲法修正案公民複決第1案・18歲公民權",
        "voteDate": DATE,
        "city": "全國",
        "cityCode": "00_000",
        "district": None,
        "areaCode": "01",
        "townships": [],
        "seats": 0,
        "candidates": [{"no": number, "name": name, "party": ""} for number, name in enumerate(votes, 1)],
    }
    return race, {"url": REFERENDUM_URL, "votes": votes}


def write_roster(path, races, results):
    def compact(value):
        return json.dumps(value, ensure_ascii=False, separators=(",", ":"))

    with path.open("w", encoding="utf-8") as output:
        output.write(f'{{"election":{compact(DATE)},"source":{compact(ZIP_PATH)},"races":[\n')
        output.write(",\n".join(compact(race) for race in races))
        output.write('\n],"results":{\n')
        output.write(",\n".join(f"{compact(key)}:{compact(result)}" for key, result in results.items()))
        output.write("\n}}\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path, help="path to the official votedata.zip")
    parser.add_argument("--out", type=Path, default=DATA / "rehearsal-roster.json")
    args = parser.parse_args()

    races = [race for race in json.loads((DATA / "population.json").read_text())["races"] if race["voteDate"] == DATE]
    known_results = json.loads((DATA / "official-results.json").read_text())["results"]
    results = {race["id"]: {key: known_results[race["id"]][key] for key in ("url", "votes")} for race in races}

    with ZipFile(args.archive) as archive:
        prefix = next(name for name in archive.namelist() if name.endswith("/2022-111年地方公職人員選舉/"))
        new_races = [entry for category in LOCAL for entry in local_races(archive, prefix, category)]
        new_races.append(referendum(archive))

    for race, result in new_races:
        races.append(race)
        results[race["id"]] = result

    counts = Counter(race["subject"] for race in races)
    if counts != EXPECTED or len(results) != len(races):
        raise ValueError(f"Unexpected contest coverage: {counts}")
    for race in races:
        if set(results[race["id"]]["votes"]) != {candidate["name"] for candidate in race["candidates"]}:
            raise ValueError(f"Candidate list differs from results for {race['id']}")

    write_roster(args.out, races, results)
    print(f"{len(races)} contests, {sum(len(race['candidates']) for race in races)} candidates and options")


if __name__ == "__main__":
    main()
