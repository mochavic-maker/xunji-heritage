#!/usr/bin/env node
/**
 * Synchronizes Level-0 (country / Taiwan province) and Level-1 (prefecture /
 * province / Taiwan county-city) boundaries for:
 *   - Taiwan (710000): official pre-dissolved `counties` & `nation` from taiwan-atlas
 *   - Japan (392), South Korea (410), North Korea (408), Vietnam (704):
 *     pristine zero-sliver Level-1 & Level-0 geometries built from official GADM 4.1
 *     (matching GADM 4.1 Level-2 outer borders & coastlines without any internal sliver cracks!).
 *
 * Preserves 100% of existing feature IDs and properties across all four base TopoJSONs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { geoArea, geoCentroid } from 'd3-geo';
import { feature, quantize } from 'topojson-client';
import { topology } from 'topojson-server';

const MAP_DIR = path.resolve('public/data/map');
const RAW_DIR = '/tmp/map_raw/east_asia_adm2';

function fixPolygonWinding(rings) {
  return rings.map((ring, idx) => {
    const area = geoArea({ type: 'Polygon', coordinates: [ring] });
    if (idx === 0) {
      return area > 2 * Math.PI ? [...ring].reverse() : ring;
    }
    return area < 2 * Math.PI ? [...ring].reverse() : ring;
  });
}

function fixD3Geometry(geometry) {
  if (!geometry) return geometry;
  if (geometry.type === 'Polygon') {
    return { type: 'Polygon', coordinates: fixPolygonWinding(geometry.coordinates) };
  }
  if (geometry.type === 'MultiPolygon') {
    return {
      type: 'MultiPolygon',
      coordinates: geometry.coordinates.map(fixPolygonWinding),
    };
  }
  return geometry;
}

function largestPolyCentroid(geom) {
  let polys = [];
  if (geom.type === 'Polygon') polys = [geom.coordinates];
  else if (geom.type === 'MultiPolygon') polys = geom.coordinates;
  let bestPoly = null;
  let bestArea = -1;
  for (const poly of polys) {
    const a = geoArea({ type: 'Polygon', coordinates: poly });
    const normA = a > 2 * Math.PI ? 4 * Math.PI - a : a;
    if (normA > bestArea) {
      bestArea = normA;
      bestPoly = poly;
    }
  }
  if (!bestPoly) return null;
  const c = geoCentroid({ type: 'Polygon', coordinates: bestPoly });
  if (Number.isFinite(c[0]) && Number.isFinite(c[1])) {
    return [Number(c[0].toFixed(5)), Number(c[1].toFixed(5))];
  }
  return null;
}

// Convert Traditional Taiwan county names from taiwan-atlas to Simplified Chinese
const TW_COUNTY_T2S = {
  '臺北市': '台北市', '台北市': '台北市',
  '新北市': '新北市', '桃園市': '桃园市',
  '臺中市': '台中市', '台中市': '台中市',
  '臺南市': '台南市', '台南市': '台南市',
  '高雄市': '高雄市', '基隆市': '基隆市',
  '新竹市': '新竹市', '嘉義市': '嘉义市',
  '新竹縣': '新竹县', '苗栗縣': '苗栗县',
  '彰化縣': '彰化县', '南投縣': '南投县',
  '雲林縣': '云林县', '嘉義縣': '嘉义县',
  '屏東縣': '屏东县', '宜蘭縣': '宜兰县',
  '花蓮縣': '花莲县', '臺東縣': '台东县',
  '台東縣': '台东县', '澎湖縣': '澎湖县',
  '金門縣': '金门县', '連江縣': '连江县',
};

function loadTaiwanClean() {
  const twTopo = JSON.parse(fs.readFileSync(path.join(RAW_DIR, 'tw_towns_10t.json'), 'utf8'));
  const countiesFc = feature(twTopo, twTopo.objects.counties);
  const nationFc = feature(twTopo, twTopo.objects.nation);

  const byName = new Map();
  for (const f of countiesFc.features) {
    const scName = TW_COUNTY_T2S[f.properties?.COUNTYNAME] || f.properties?.COUNTYNAME;
    if (scName && f.geometry) {
      byName.set(scName, fixD3Geometry(f.geometry));
    }
  }

  const wholeGeom = fixD3Geometry(nationFc.features[0].geometry);
  return { byName, wholeGeom };
}

function main() {
  console.log('1. Loading clean zero-sliver Level-0 & Level-1 geometries...');
  const twClean = loadTaiwanClean();
  const foreignCodes = ['392', '410', '408', '704'];
  const foreignClean = {};
  for (const cc of foreignCodes) {
    const raw = JSON.parse(fs.readFileSync(path.join(RAW_DIR, `clean_admin01_${cc}.json`), 'utf8'));
    const level1 = new Map();
    for (const [pid, geom] of Object.entries(raw.level1)) {
      const fixed = fixD3Geometry(geom);
      if (geoArea(fixed) > 2 * Math.PI) {
        throw new Error(`Inverted winding on ${cc} ${pid}`);
      }
      level1.set(pid, fixed);
    }
    const level0 = fixD3Geometry(raw.level0);
    if (geoArea(level0) > 2 * Math.PI) {
      throw new Error(`Inverted winding on ${cc} level0`);
    }
    foreignClean[cc] = { level1, level0 };
    console.log(`   ${cc}: loaded ${level1.size} clean Level-1 + 1 clean Level-0`);
  }

  // ------------------------------------------------------------------
  // 2. Update Taiwan counties/cities in china-cities.topo.json
  // ------------------------------------------------------------------
  const citiesPath = path.join(MAP_DIR, 'china-cities.topo.json');
  const citiesTopo = JSON.parse(fs.readFileSync(citiesPath, 'utf8'));
  const citiesFc = feature(citiesTopo, citiesTopo.objects.cities);
  let twCitiesReplaced = 0;
  for (const f of citiesFc.features) {
    if (f.properties?.parentCode === '710000' && twClean.byName.has(f.properties.name)) {
      const geom = twClean.byName.get(f.properties.name);
      f.geometry = geom;
      const c = largestPolyCentroid(geom);
      if (c) f.properties.center = c;
      twCitiesReplaced += 1;
    }
  }
  const newCitiesTopo = quantize(topology({ cities: citiesFc }), 1e6);
  const citiesOut = JSON.stringify(newCitiesTopo);
  fs.writeFileSync(citiesPath, citiesOut, 'utf8');
  console.log(
    `2. Updated china-cities.topo.json: replaced ${twCitiesReplaced} Taiwan counties/cities (${(citiesOut.length / 1024).toFixed(1)} KB)`
  );

  // ------------------------------------------------------------------
  // 3. Update Taiwan province outline (cn:710000) in china-provinces.topo.json
  // ------------------------------------------------------------------
  const provsPath = path.join(MAP_DIR, 'china-provinces.topo.json');
  const provsTopo = JSON.parse(fs.readFileSync(provsPath, 'utf8'));
  const provsFc = feature(provsTopo, provsTopo.objects.provinces);
  let twProvReplaced = 0;
  for (const f of provsFc.features) {
    if (f.properties?.id === 'cn:710000') {
      f.geometry = twClean.wholeGeom;
      const c = largestPolyCentroid(twClean.wholeGeom);
      if (c) f.properties.center = c;
      twProvReplaced += 1;
    }
  }
  const newProvsTopo = quantize(topology({ provinces: provsFc }), 1e6);
  const provsOut = JSON.stringify(newProvsTopo);
  fs.writeFileSync(provsPath, provsOut, 'utf8');
  console.log(
    `3. Updated china-provinces.topo.json: replaced ${twProvReplaced} Taiwan province (${(provsOut.length / 1024).toFixed(1)} KB)`
  );

  // ------------------------------------------------------------------
  // 4. Update JP (392), KR (410), KP (408), VN (704) in world-admin1.topo.json
  // ------------------------------------------------------------------
  const adm1Path = path.join(MAP_DIR, 'world-admin1.topo.json');
  const adm1Topo = JSON.parse(fs.readFileSync(adm1Path, 'utf8'));
  const adm1Objects = {};

  for (const cc of Object.keys(adm1Topo.objects)) {
    const fc = feature(adm1Topo, adm1Topo.objects[cc]);
    if (foreignCodes.includes(cc)) {
      let replaced = 0;
      const mapForCc = foreignClean[cc].level1;
      for (const f of fc.features) {
        const rid = f.properties?.id;
        if (mapForCc.has(rid)) {
          const geom = mapForCc.get(rid);
          f.geometry = geom;
          const c = largestPolyCentroid(geom);
          if (c) f.properties.center = c;
          replaced += 1;
        }
      }
      console.log(`   world-admin1[${cc}]: replaced ${replaced}/${fc.features.length} admin-1 features`);
    }
    adm1Objects[cc] = fc;
  }

  const newAdm1Topo = quantize(topology(adm1Objects), 1e6);
  const adm1Out = JSON.stringify(newAdm1Topo);
  fs.writeFileSync(adm1Path, adm1Out, 'utf8');
  console.log(
    `4. Updated world-admin1.topo.json (${(adm1Out.length / 1024).toFixed(1)} KB)`
  );

  // ------------------------------------------------------------------
  // 5. Update JP (392), KR (410), KP (408), VN (704) in world.topo.json
  // ------------------------------------------------------------------
  const worldPath = path.join(MAP_DIR, 'world.topo.json');
  const worldTopo = JSON.parse(fs.readFileSync(worldPath, 'utf8'));
  const worldFc = feature(worldTopo, worldTopo.objects.countries);
  let countriesReplaced = 0;
  for (const f of worldFc.features) {
    const cc = f.properties?.code;
    if (foreignCodes.includes(cc)) {
      const geom = foreignClean[cc].level0;
      f.geometry = geom;
      const c = largestPolyCentroid(geom);
      if (c) f.properties.center = c;
      countriesReplaced += 1;
    }
  }
  const newWorldTopo = quantize(topology({ countries: worldFc }), 5e5);
  const worldOut = JSON.stringify(newWorldTopo);
  fs.writeFileSync(worldPath, worldOut, 'utf8');
  console.log(
    `5. Updated world.topo.json: replaced ${countriesReplaced} countries (${(worldOut.length / 1024).toFixed(1)} KB)`
  );

  console.log('\nDone! Zero-sliver high-precision boundaries written for all 5 regions.');
}

main();
