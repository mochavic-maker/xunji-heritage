#!/usr/bin/env node
/**
 * Fetches county-level (区/县/县级市/旗) boundaries for all Mainland China
 * non-municipality prefecture-level cities from DataV GeoAtlas and builds
 * 27 compact per-province TopoJSON files under:
 *   public/data/map/counties/<provCode>.topo.json
 *
 * These files are lazy-loaded on demand when a user taps a prefecture-level
 * city on the map, keeping initial page load & precache footprint minimal.
 */
import fs from 'node:fs';
import path from 'node:path';
import { geoArea, geoCentroid } from 'd3-geo';
import { topology } from 'topojson-server';
import * as topojsonSimplify from 'topojson-simplify';
import { quantize } from 'topojson-client';

const CITIES_TOPO_PATH = path.resolve('public/data/map/china-cities.topo.json');
const RAW_CACHE_DIR = '/tmp/map_raw/china_counties';
const OUT_DIR = path.resolve('public/data/map/counties');

fs.mkdirSync(RAW_CACHE_DIR, { recursive: true });
fs.mkdirSync(OUT_DIR, { recursive: true });

// Cities without county-level administrative divisions (直筒子市)
const NO_COUNTY_CITIES = new Set(['441900', '442000', '460400', '620200']);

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

async function fetchCityCounties(adcode) {
  const cachePath = path.join(RAW_CACHE_DIR, `${adcode}_full.json`);
  if (fs.existsSync(cachePath)) {
    const raw = fs.readFileSync(cachePath, 'utf8');
    if (raw === 'null') return null;
    return JSON.parse(raw);
  }
  const url = `https://geo.datav.aliyun.com/areas_v3/bound/${adcode}_full.json`;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0 XunjiHeritageMapBuilder/1.0' },
      });
      if (res.status === 404) {
        fs.writeFileSync(cachePath, 'null');
        return null;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      const json = JSON.parse(text);
      fs.writeFileSync(cachePath, text);
      return json;
    } catch (err) {
      if (attempt === 2) {
        console.warn(`  [WARN] Failed ${adcode}: ${err.message}`);
        return null;
      }
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
  }
  return null;
}

async function runPool(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIdx = 0;
  async function runner() {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await worker(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: concurrency }, runner));
  return results;
}

async function main() {
  const citiesTopo = JSON.parse(fs.readFileSync(CITIES_TOPO_PATH, 'utf8'));
  const cities = citiesTopo.objects.cities.geometries
    .map((g) => g.properties)
    .filter(
      (p) =>
        p.level === 'city' &&
        p.adcode &&
        p.adcode.endsWith('00') &&
        p.parentCode &&
        p.parentCode !== '710000' &&
        !NO_COUNTY_CITIES.has(p.adcode)
    );

  console.log(`Found ${cities.length} prefecture-level cities across non-municipality provinces.`);

  let fetchedOk = 0;
  const fetchedData = await runPool(cities, 10, async (city) => {
    const fc = await fetchCityCounties(city.adcode);
    if (fc && Array.isArray(fc.features) && fc.features.length > 0) {
      fetchedOk += 1;
    }
    return { city, fc };
  });
  console.log(`Fetched county GeoJSON for ${fetchedOk}/${cities.length} cities.`);

  // Group cleaned county features by province
  const byProv = new Map();
  let totalCounties = 0;
  let totalCitiesWithCounties = 0;

  for (const { city, fc } of fetchedData) {
    if (!fc || !Array.isArray(fc.features) || fc.features.length === 0) continue;

    const countyFeats = [];
    for (const f of fc.features) {
      const p = f.properties || {};
      const cadcode = String(p.adcode || '');
      const cname = String(p.name || '').trim();
      if (!cadcode || !cname) continue;
      // Skip if DataV returned the city itself as a single self-feature
      if (cadcode === city.adcode) continue;
      if (!f.geometry || !['Polygon', 'MultiPolygon'].includes(f.geometry.type)) continue;

      const geom = fixD3Geometry(f.geometry);
      let center = largestPolyCentroid(geom);
      if (!center && Array.isArray(p.centroid) && p.centroid.length === 2) {
        center = [Number(p.centroid[0].toFixed(5)), Number(p.centroid[1].toFixed(5))];
      } else if (!center && Array.isArray(p.center) && p.center.length === 2) {
        center = [Number(p.center[0].toFixed(5)), Number(p.center[1].toFixed(5))];
      }

      countyFeats.push({
        type: 'Feature',
        id: `cn:${cadcode}`,
        properties: {
          id: `cn:${cadcode}`,
          adcode: cadcode,
          name: cname,
          cityId: city.id,
          cityCode: city.adcode,
          parentId: city.id,
          parentCode: city.adcode,
          parentName: city.name,
          level: 'county',
          center,
        },
        geometry: geom,
      });
    }

    if (countyFeats.length > 0) {
      totalCitiesWithCounties += 1;
      totalCounties += countyFeats.length;
      if (!byProv.has(city.parentCode)) byProv.set(city.parentCode, []);
      byProv.get(city.parentCode).push(...countyFeats);
    }
  }

  let totalBytes = 0;
  for (const [provCode, features] of [...byProv.entries()].sort()) {
    const rawTopo = topology({ counties: { type: 'FeatureCollection', features } });
    const pre = topojsonSimplify.presimplify(rawTopo);
    // Keep top ~15% most significant vertices for crisp city-zoom borders while staying ultra-lightweight
    const minWeight = topojsonSimplify.quantile(pre, 0.15);
    const simplified = topojsonSimplify.simplify(pre, minWeight);
    const quantized = quantize(simplified, 1e5);

    const outPath = path.join(OUT_DIR, `${provCode}.topo.json`);
    const content = JSON.stringify(quantized);
    fs.writeFileSync(outPath, content, 'utf8');
    totalBytes += content.length;
    console.log(
      `  ${provCode}.topo.json: ${features.length} counties (${(content.length / 1024).toFixed(1)} KB)`
    );
  }

  console.log(
    `\nDone! Built ${byProv.size} province county TopoJSON files covering ${totalCitiesWithCounties} cities and ${totalCounties} county-level units (total ${(totalBytes / 1024).toFixed(1)} KB).`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
