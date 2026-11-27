"""Build 2020 official results from the CEC votedata.zip archive."""
import csv
import json
import sys
from collections import defaultdict
from pathlib import Path
from zipfile import ZipFile

SOURCE = "https://data.cec.gov.tw/選舉資料庫/votedata.zip"
PREFIX = "votedata/votedata/voteData/2020總統立委/"

with ZipFile(sys.argv[1]) as archive:
    def rows(category, table):
        path = f"{PREFIX}{category}/{table}.csv"
        return list(csv.reader(archive.read(path).decode("utf-8-sig").splitlines()))

    def aggregate(category):
        return [r for r in rows(category, "elctks") if r[3:6] == ["000", "0000", "0000"]]

    def places(category):
        return {tuple(r[:3]): r[5] for r in rows(category, "elbase") if r[3:5] == ["000", "0000"]}

    party_names = dict(rows("總統", "elpaty"))
    president_votes = {r[6]: int(r[7]) for r in aggregate("總統") if r[:3] == ["00", "000", "00"]}
    president_pairs = defaultdict(dict)
    for r in rows("總統", "elcand"):
        president_pairs[r[5]]["2" if r[15].strip() == "Y" else "1"] = r
    candidates = [
        {"no": int(no), "name": pair["1"][6], "deputy": pair["2"][6],
         "party": party_names[pair["1"][7]], "votes": president_votes[no]}
        for no, pair in sorted(president_pairs.items())
    ]
    places_by_id = places("總統")
    counties = defaultdict(dict)
    for r in aggregate("總統"):
        if r[2] != "00" or r[0] == "00" or r[1] == "000" and r[0] in {"09", "10"}:
            continue
        counties[places_by_id[tuple(r[:3])]][president_pairs[r[6]]["1"][6]] = int(r[7])

    districts = []
    for category in ["區域立委", "平地立委", "山地立委"]:
        cand_rows = rows(category, "elcand")
        labels = places(category)
        vote_rows = aggregate(category)
        results = {(tuple(r[:3]), r[6]): r for r in vote_rows}
        grouped = defaultdict(list)
        for candidate in cand_rows:
            key = tuple(candidate[:3])
            result = results[(key, candidate[5])] if category == "區域立委" else results[(("00", "000", "00"), candidate[5])]
            grouped[key].append({"no": int(candidate[5]), "name": candidate[6], "party": party_names[candidate[7]],
                                 "votes": int(result[7]), "share": float(result[8]), "elected": result[9] == "*"})
        for key, entries in sorted(grouped.items()):
            name = labels[key].replace("第0", "第") if category == "區域立委" else category.replace("立委", "原住民")
            districts.append({"name": name, "candidates": sorted(entries, key=lambda entry: entry["no"])})

    seat_counts = {r[0]: int(r[4]) for r in rows("不分區政黨", "elretks")}
    parties_by_no = {r[5]: r for r in rows("不分區政黨", "elcand")}
    parties = []
    for r in aggregate("不分區政黨"):
        if r[:3] != ["00", "000", "00"]:
            continue
        party = parties_by_no[r[6]]
        parties.append({"name": party[6], "votes": int(r[7]), "share": float(r[8]), "seats": seat_counts[party[7]]})

assert len(counties) == 22 and len(districts) == 75 and len(parties) == 19
assert sum(party["seats"] for party in parties) == 34
assert sum(c["elected"] for d in districts for c in d["candidates"]) == 79
assert all(sum(v[c["name"]] for v in counties.values()) == c["votes"] for c in candidates)
assert {c["name"]: c["votes"] for c in candidates} == {"宋楚瑜": 608590, "韓國瑜": 5522119, "蔡英文": 8170231}

output = {"source": SOURCE, "candidates": candidates, "counties": counties, "districts": districts,
          "parties": sorted(parties, key=lambda party: -party["votes"])}
Path("data/research/2020/official-results.json").write_text(json.dumps(output, ensure_ascii=False, separators=(",", ":")) + "\n")
