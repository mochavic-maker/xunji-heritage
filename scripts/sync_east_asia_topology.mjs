#!/usr/bin/env node
/**
 * Topologically synchronizes Level-0 (country / Taiwan province) and Level-1
 * (prefecture / province / Taiwan county-city) boundaries for:
 *   - Taiwan (710000)
 *   - Japan (392)
 *   - South Korea (410)
 *   - North Korea (408)
 *   - Vietnam (704)
 *
 * By generating every Level-1 and Level-0 geometry via exact `topojson.merge()`
 * directly from our high-precision Admin-2 TopoJSONs (`public/data/map/counties/*.topo.json`),
 * outer coastlines, provincial borders, and municipal/district borders share the
 * EXACT same arcs & vertices with zero visual gap, overhang, or coastline slivers!
 *
 * Preserves 100% of existing feature IDs and properties across all four base TopoJSONs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { geoArea, geoCentroid } from 'd3-geo';
import { feature, merge, quantize } from 'topojson-client';
import { topology } from 'topojson-server';

const MAP_DIR = path.resolve('public/data/map');
const COUNTIES_DIR = path.join(MAP_DIR, 'counties');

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

/**
 * Given a county TopoJSON (objects.counties), compute:
 *  - byParentId: Map<parentId, MultiPolygon> (exact topological union of each parent's children)
 *  - wholeGeom : MultiPolygon (exact topological union of all children)
 */
function buildMergedGeometries(code) {
  const topoPath = path.join(COUNTIES_DIR, `${code}.topo.json`);
  const topo = JSON.parse(fs.readFileSync(topoPath, 'utf8'));
  const geoms = topo.objects.counties.geometries;

  const grouped = new Map();
  for (const g of geoms) {
    const pid = g.properties?.parentId || g.properties?.cityId;
    if (!pid) continue;
    if (!grouped.has(pid)) grouped.set(pid, []);
    grouped.get(pid).push(g);
  }

  const byParentId = new Map();
  for (const [pid, children] of grouped) {
    const merged = fixD3Geometry(merge(topo, children));
    const area = geoArea(merged);
    if (area > 2 * Math.PI) {
      throw new Error(`Inverted winding detected on merged parent ${pid} in ${code}`);
    }
    byParentId.set(pid, merged);
  }

  const wholeGeom = fixD3Geometry(merge(topo, geoms));
  if (geoArea(wholeGeom) > 2 * Math.PI) {
    throw new Error(`Inverted winding detected on whole region ${code}`);
  }

  return { byParentId, wholeGeom };
}

function main() {
  console.log('1. Computing exact topological unions from Admin-2 county TopoJSONs...');
  const mergedByCode = {};
  for (const code of ['710000', '392', '410', '408', '704']) {
    mergedByCode[code] = buildMergedGeometries(code);
    console.log(
      `   ${code}: merged ${mergedByCode[code].byParentId.size} Level-1 parents + 1 Level-0 outline`
    );
  }

  // ------------------------------------------------------------------
  // 2. Update Taiwan counties/cities in china-cities.topo.json
  // ------------------------------------------------------------------
  const citiesPath = path.join(MAP_DIR, 'china-cities.topo.json');
  const citiesTopo = JSON.parse(fs.readFileSync(citiesPath, 'utf8'));
  const citiesFc = feature(citiesTopo, citiesTopo.objects.cities);
  let twCitiesReplaced = 0;
  for (const f of citiesFc.features) {
    const pid = f.properties?.id;
    if (f.properties?.parentCode === '710000' && mergedByCode['710000'].byParentId.has(pid)) {
      const geom = mergedByCode['710000'].byParentId.get(pid);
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
      const geom = mergedByCode['710000'].wholeGeom;
      f.geometry = geom;
      const c = largestPolyCentroid(geom);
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
  const foreignCodes = ['392', '410', '408', '704'];

  for (const cc of Object.keys(adm1Topo.objects)) {
    const fc = feature(adm1Topo, adm1Topo.objects[cc]);
    if (foreignCodes.includes(cc)) {
      let replaced = 0;
      const mapForCc = mergedByCode[cc].byParentId;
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

  // Quantize at 1e6 (~35m globally) so high-precision JP/KR/KP/VN Admin-1 borders align
  // to the exact same sub-pixel grid as counties/{392,410,408,704}.topo.json!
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
      const geom = mergedByCode[cc].wholeGeom;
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

  console.log('\nAll 5 regions are now topologically locked across Level-0, Level-1, and Level-2!');
}

main();
