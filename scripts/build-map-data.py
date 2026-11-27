"""Build static map shards from the NLSC village GIS ZIP and CEC vote archive."""
import csv
from collections import defaultdict
from hashlib import sha256
from io import BytesIO, StringIO
import json
from math import cos, radians
from pathlib import Path
import re
import sys
from unicodedata import normalize
from zipfile import ZipFile

import shapefile
from shapely import make_valid, union_all
from shapely.geometry import shape

geo_path, election_path = map(Path, sys.argv[1:3])
geo, elections = ZipFile(geo_path), ZipFile(election_path)
output = Path('public/map')
output.mkdir(parents=True, exist_ok=True)
districts = json.loads(Path('data/official-2022.json').read_text())['districts']
population = json.loads(Path('data/research/2022/population.json').read_text())['races']
totals = json.loads(Path('data/research/2022/official-results.json').read_text())['results']
regions = {}
geometries = defaultdict(list)
children = defaultdict(list)
parents = {}
keys = {}
races = {}
records = defaultdict(dict)
category = {'T1': '區域', 'T2': '平地原住民', 'T3': '山地原住民'}
# Official election files use legacy code points for these glyphs. NLSC
# puts several of the corresponding village-name glyphs in brackets.
glyphs = str.maketrans({'\ue02d': '廍', '\ue008': '磘', '\ue001': '曹', '\ue012': '檨',
                        '\ue000': '那', '\ue006': '塭', '濓': '濂'})


def norm(name):
    name = re.sub(r'@([0-9a-fA-F]+)@', lambda token: chr(int(token[1], 16)), name)
    return re.sub(r'\[(.)\]', r'\1', normalize('NFKC', name)).translate(glyphs).replace('台', '臺').strip()


def add_region(code, name, parent):
    if code not in regions:
        regions[code] = {'id': code, 'name': name}
        children[parent].append(code)
        parents[code] = parent
    return code


regions['tw'] = {'id': 'tw', 'name': '全臺'}
shape_base = next(name[:-4] for name in geo.namelist() if name.startswith('VILLAGE_NLSC_') and name.endswith('.shp'))
reader = shapefile.Reader(shp=BytesIO(geo.read(shape_base + '.shp')), dbf=BytesIO(geo.read(shape_base + '.dbf')), encoding='utf-8')
for item in reader.iterShapeRecords():
    fields = item.record.as_dict()
    county, town, village = (fields[key].strip() for key in ('COUNTYNAME', 'TOWNNAME', 'VILLNAME'))
    county_id = add_region(fields['COUNTYCODE'], county, 'tw')
    town_id = add_region(fields['TOWNCODE'], town, county_id)
    place = shape(item.shape.__geo_interface__)
    place = place if place.is_valid else make_valid(place)
    if not village:
        geometries[town_id].append(place)
        continue
    village_id = add_region(fields['VILLCODE'], village, town_id)
    for key, code in [((county,), county_id), ((county, town), town_id), ((county, town, village), village_id)]:
        names = tuple(map(norm, key))
        if keys.setdefault(names, code) != code:
            raise ValueError(f'Ambiguous region {names}')
    geometries[village_id].append(place)



def rows(suffix):
    entry, = [name for name in elections.namelist() if name.endswith(suffix)]
    return csv.reader(StringIO(elections.read(entry).decode('utf-8-sig')))


def make_lookup(suffix):
    return {tuple(row[:5]): row[5] for row in rows(suffix) if row[0] not in ('prv_code', '00')}


def region_id(names, fallback):
    if not names:
        return 'tw'
    key = tuple(map(norm, names))
    if key in keys:
        return keys[key]
    parent = region_id(names[:-1], fallback[:-1])
    tag = '-'.join(fallback)
    code = add_region('old-' + tag, names[-1], parent)
    keys[key] = code
    return code


def locate(lookup, row):
    prv, city, area, town, village = row[:5]
    if prv == '00' and city == '000':
        return 'tw'
    names = [lookup[prv, city, '00', '000', '0000']]
    fallback = [prv + city]
    if town != '000':
        names.append(lookup[prv, city, area, town, '0000'])
        fallback.append(town)
    if village != '0000':
        names.append(lookup[prv, city, area, town, village])
        fallback.append(village)
    return region_id(names, fallback)


def collect(code, race_id, candidate, votes, elected=False):
    scope = records[code].setdefault(race_id, {})
    if candidate in scope:
        raise ValueError(f'Duplicate: {code}/{race_id}/{candidate}')
    scope[candidate] = [int(votes), elected]


election_dir = '/2022-111年地方公職人員選舉'
official = {entry['id']: entry for entry in districts}
for race in population:
    county = race['cityCode'].replace('_', '')
    date = race['voteDate']
    office = race['kind']
    key = race['id']
    entry = official[f"{date}/{office}/{county}/{race['areaCode']}"]
    title = entry['county'] + '長' if office == 'mayor' else f"第{entry['number']}選舉區・{category[race['legislatorType']]}"
    races[key] = {'title': title, 'kind': office, 'date': date, 'district': 'taipei-mayor' if office == 'mayor' and county == '63000' else entry['id'].replace('/', '-'),
                  'source': totals[key]['url'], 'seats': entry['seats'],
                  'candidates': {candidate['no']: [candidate['name'], candidate['party']] for candidate in race['candidates']}}
    assert county in regions

race_keys = {(race['kind'], race['legislatorType'], race['cityCode'], race['areaCode']): race['id'] for race in population}
for category_id in ('C1', 'T1', 'T2', 'T3'):
    mayor = category_id == 'C1'
    for partition in ('prv', 'city'):
        folder = f'{election_dir}/{category_id}/{partition}/'
        lookup = make_lookup(folder + 'elbase.csv')
        for row in rows(folder + 'elctks.csv'):
            prv, city, area, _, _, box, cand, votes, _, elected = row
            if box != '0000' or prv == '00' and city == '000':
                continue
            key = race_keys.get(('mayor' if mayor else 'council', '00' if mayor else category_id, f'{prv}_{city}', area))
            if key is None or races[key]['date'] != '2022-11-26':
                continue
            collect(locate(lookup, row), key, int(cand), votes, elected.strip() in ('*', '!'))

# Chiayi's December rerun is published by polling station in a separate file.
rerun = next(key for key, race in races.items() if race['date'] == '2022-12-18')
rerun_votes = defaultdict(lambda: defaultdict(int))
rerun_rows = list(rows('/2022年_嘉義市長重行選舉/prof.csv'))[1:]
for town, village, station, *votes in rerun_rows:
    if not station.isdecimal():
        continue
    town_id = region_id(('嘉義市', town), ('10020', town))
    village_id = region_id(('嘉義市', town, village), ('10020', town, village))
    for district_id in (village_id, town_id, '10020'):
        for no, count in enumerate(votes[:5], 1):
            rerun_votes[district_id][no] += int(count)
for code, votes in rerun_votes.items():
    for no, count in votes.items():
        collect(code, rerun, no, count, code == '10020' and no == max(votes, key=votes.get))

referendum = '/第１案修憲複決/'
lookup = make_lookup(referendum + 'rfarea.csv')
for row in list(rows(referendum + 'rfprof.csv'))[1:]:
    if row[5] != '0000':
        continue
    region = regions[locate(lookup, row)]
    if 'referendum' in region:
        raise ValueError(f"Duplicate referendum result: {region['id']}")
    region['referendum'] = list(map(int, (row[7], row[8], row[9], row[11])))

# The geographic roll-ups and the CEC's published contest totals must agree.
for key, race in races.items():
    county = race['district'].split('-')[-2] if race['district'] != 'taipei-mayor' else '63000'
    vote_rows = records[county][key]
    actual = {name: vote_rows[int(no)][0] for no, (name, _) in race['candidates'].items()}
    if sum(elected for _, elected in vote_rows.values()) != race['seats']:
        raise ValueError(f'Elected candidates differ from seat count for {key}')
    if actual != totals[key]['votes']:
        raise ValueError(f'County totals differ for {key}')
assert regions['tw']['referendum'] == [5647102, 5016427, 682403, 19239392]

for code, contests in records.items():
    regions[code]['contests'] = {key: [[no, n, elected] for no, (n, elected) in sorted(votes.items())]
                                for key, votes in contests.items()}


def polygons(geometry):
    if geometry.geom_type == 'Polygon':
        yield geometry
    elif hasattr(geometry, 'geoms'):
        for piece in geometry.geoms:
            yield from polygons(piece)


def project(x, y):
    return round((x - 120) * cos(radians(23.5)) * 1000, 1), round((24 - y) * 1000, 1)


def make_shape(code, tolerance):
    parts = geometries[code]
    if not parts:
        return
    merged = union_all(parts)
    simplified = merged.simplify(tolerance, preserve_topology=True)
    pieces = list(polygons(simplified))
    if not pieces:
        return
    largest = max(pieces, key=lambda p: p.area)
    region = regions[code]
    region['point'] = project(*largest.representative_point().coords[0])
    x0, y0, x1, y1 = largest.bounds
    region['box'] = (*project(x0, y1), *project(x1, y0))
    region['shape'] = ''.join(
        'M' + ' '.join(f'{x:g},{y:g}' for x, y in (project(px, py) for px, py in ring.coords[:-1])) + 'Z'
        for piece in pieces for ring in (piece.exterior, *piece.interiors)
    )
    return merged


def dump(name, value):
    (output / f'{name}.json').write_text(json.dumps(value, ensure_ascii=False, separators=(',', ':')) + '\n')


def display_order(items):
    return sorted(items, key=lambda id: (id.startswith('old-'), id))


for county in display_order(children['tw']):
    for town in display_order(children[county]):
        villages = display_order(children[town])
        for village in villages:
            geometry = make_shape(village, 0.00012)
            if geometry is not None:
                geometries[town].append(geometry)
        village_names = {norm(regions[village]['name']): village for village in villages if geometries[village]}
        for village in villages:
            parts = regions[village]['name'].split('、')
            if geometries[village] or len(parts) < 2 or not all(norm(part) in village_names for part in parts):
                continue
            regions[village]['combined'] = True
            for part in parts:
                regions[village_names[norm(part)]]['reportedWith'] = village
        geometry = make_shape(town, 0.0006)
        if geometry is not None:
            geometries[county].append(geometry)
        dump(town, [regions[village] for village in villages])
    make_shape(county, 0.002)
    dump(county, [regions[town] for town in display_order(children[county])])
dump('taiwan', {'version': 1, 'period': '2022', 'boundary': shape_base, 'sha256': {
    'boundary': sha256(geo_path.read_bytes()).hexdigest(), 'election': sha256(election_path.read_bytes()).hexdigest(),
}, 'national': regions['tw'], 'counties': [regions[county] for county in display_order(children['tw'])], 'races': races})
village_ids = [code for county in children['tw'] for town in children[county] for code in children[town]]
print(f"{len(children['tw'])} counties, {sum(len(children[c]) for c in children['tw'])} towns, {len(village_ids)} villages")
print(f"{sum('shape' in regions[c] for c in village_ids)} village shapes, {sum('referendum' in regions[c] for c in village_ids)} village referendum results")
