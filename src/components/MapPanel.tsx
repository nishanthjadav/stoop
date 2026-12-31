"use client";

// The pale map on the right of a page that has something to plot. Tiles and style come from OpenFreeMap
// (OpenStreetMap data, free, no key). Everything drawn on top is passed in as props.

import { LngLatBounds, Map as MapLibreMap, Marker, setWorkerUrl } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef } from "react";
import styles from "./MapPanel.module.css";

const STYLE_URL = "https://tiles.openfreemap.org/styles/positron";
// Copied into public/ by scripts/copy-map-worker.mjs.
const WORKER_URL = "/maplibre-gl-worker.mjs";
const INK = "#17191c";
const WARN = "#b45309";

export interface MapPoint {
  lat: number;
  lng: number;
}

export interface MapPin extends MapPoint {
  /** "address" is the main pin; "letter" shows `text` in a filled circle; "office" is a square; "saved" is a small dot. */
  kind: "address" | "letter" | "office" | "saved";
  text?: string;
  title?: string;
}

export interface MapProps {
  center: MapPoint;
  zoom?: number;
  pins?: MapPin[];
  stations?: MapPoint[];
  food?: MapPoint[];
  projects?: MapPoint[];
  /** A dashed circle, e.g. a 5-minute walk or the area within reach of the office. */
  circle?: MapPoint & { radiusM: number };
  lines?: { from: MapPoint; to: MapPoint; dashed?: boolean }[];
  /** Zoom to show every pin instead of using `center` and `zoom`. */
  fitPins?: boolean;
  /** Outlines to shade, as a GeoJSON FeatureCollection of polygons (e.g. suggested ZIP codes). */
  areas?: { type: "FeatureCollection"; features: unknown[] } | null;
  /** Glide to a new `center` or `zoom` instead of rebuilding the map when only they change. */
  followCenter?: boolean;
  /** Start from this wider view and glide to `center`, e.g. from the whole city to one address. */
  flyFrom?: MapPoint & { zoom: number };
}

function points(list: MapPoint[]) {
  return {
    type: "FeatureCollection" as const,
    features: list.map((p) => ({
      type: "Feature" as const,
      properties: {},
      geometry: { type: "Point" as const, coordinates: [p.lng, p.lat] },
    })),
  };
}

function ring(center: MapPoint, radiusM: number) {
  const coordinates: [number, number][] = [];
  const dLat = radiusM / 111_320;
  const dLng = dLat / Math.cos((center.lat * Math.PI) / 180);
  for (let i = 0; i <= 72; i++) {
    const angle = (i / 72) * 2 * Math.PI;
    coordinates.push([center.lng + dLng * Math.cos(angle), center.lat + dLat * Math.sin(angle)]);
  }
  return {
    type: "Feature" as const,
    properties: {},
    geometry: { type: "LineString" as const, coordinates },
  };
}

function pinElement(pin: MapPin): HTMLElement {
  const element = document.createElement("div");
  element.className = `${styles.pin} ${styles[pin.kind]}`;
  if (pin.kind === "letter" && pin.text) element.textContent = pin.text;
  if (pin.title) element.title = pin.title;
  return element;
}

export default function MapPanel(props: MapProps) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const camera = JSON.stringify({ lat: props.center.lat, lng: props.center.lng, zoom: props.zoom ?? 15 });
  const cameraRef = useRef(camera);
  // Rebuild the map only when what it shows actually changes. With `followCenter`, a new
  // centre alone does not count: the existing map glides there instead (see below).
  const signature = JSON.stringify(props.followCenter ? { ...props, center: null, zoom: null } : props);

  // Declared before the build effect so the build always starts from the latest camera.
  useEffect(() => {
    cameraRef.current = camera;
  }, [camera]);

  useEffect(() => {
    const node = container.current;
    if (!node) return;
    const { pins = [], stations = [], food = [], projects = [], circle, lines = [], fitPins, flyFrom, areas } =
      JSON.parse(signature) as MapProps;
    const start = JSON.parse(cameraRef.current) as { lat: number; lng: number; zoom: number };
    const center = { lat: start.lat, lng: start.lng };
    const zoom = start.zoom;

    setWorkerUrl(new URL(WORKER_URL, window.location.origin).href);
    const map = new MapLibreMap({
      container: node,
      style: STYLE_URL,
      center: flyFrom ? [flyFrom.lng, flyFrom.lat] : [center.lng, center.lat],
      zoom: flyFrom ? flyFrom.zoom : zoom,
      attributionControl: { compact: true },
      dragRotate: false,
      pitchWithRotate: false,
      cooperativeGestures: true,
    });

    // The map stays hidden until its first frame is drawn, then fades in, so a page never
    // shows tiles popping into an empty panel. The timer covers a style that fails to load.
    delete node.dataset.ready;
    const reveal = () => {
      node.dataset.ready = "";
    };
    const revealAnyway = window.setTimeout(reveal, 4000);

    map.on("load", () => {
      reveal();
      // MapLibre skips this animation by itself for people who ask for reduced motion.
      if (flyFrom) map.flyTo({ center: [center.lng, center.lat], zoom, duration: 2400, curve: 1.3 });
      if (areas) {
        map.addSource("areas", { type: "geojson", data: areas as never });
        map.addLayer({
          id: "areas-fill",
          type: "fill",
          source: "areas",
          paint: { "fill-color": INK, "fill-opacity": 0.07 },
        });
        map.addLayer({
          id: "areas-line",
          type: "line",
          source: "areas",
          paint: { "line-color": INK, "line-width": 1.2, "line-opacity": 0.55 },
        });
      }
      if (circle) {
        map.addSource("circle", { type: "geojson", data: ring(circle, circle.radiusM) });
        map.addLayer({
          id: "circle",
          type: "line",
          source: "circle",
          paint: { "line-color": "#5c6066", "line-width": 1.5, "line-dasharray": [1, 3] },
        });
      }
      lines.forEach((line, index) => {
        map.addSource(`line-${index}`, {
          type: "geojson",
          data: {
            type: "Feature",
            properties: {},
            geometry: {
              type: "LineString",
              coordinates: [
                [line.from.lng, line.from.lat],
                [line.to.lng, line.to.lat],
              ],
            },
          },
        });
        map.addLayer({
          id: `line-${index}`,
          type: "line",
          source: `line-${index}`,
          layout: { "line-cap": "round" },
          paint: {
            "line-color": INK,
            "line-width": 3,
            ...(line.dashed ? { "line-dasharray": [0.5, 2.5] } : {}),
          },
        });
      });
      if (food.length) {
        map.addSource("food", { type: "geojson", data: points(food) });
        map.addLayer({
          id: "food",
          type: "circle",
          source: "food",
          paint: { "circle-radius": 3.5, "circle-color": INK, "circle-opacity": 0.5 },
        });
      }
      if (projects.length) {
        map.addSource("projects", { type: "geojson", data: points(projects) });
        map.addLayer({
          id: "projects",
          type: "circle",
          source: "projects",
          paint: {
            "circle-radius": 9,
            "circle-color": WARN,
            "circle-opacity": 0.12,
            "circle-stroke-color": WARN,
            "circle-stroke-width": 2,
          },
        });
      }
      if (stations.length) {
        map.addSource("stations", { type: "geojson", data: points(stations) });
        map.addLayer({
          id: "stations",
          type: "circle",
          source: "stations",
          paint: {
            "circle-radius": 6,
            "circle-color": "#ffffff",
            "circle-stroke-color": INK,
            "circle-stroke-width": 3,
          },
        });
      }
    });

    const markers = pins.map((pin) =>
      new Marker({ element: pinElement(pin), anchor: pin.kind === "address" ? "bottom" : "center" })
        .setLngLat([pin.lng, pin.lat])
        .addTo(map),
    );

    if (fitPins && (pins.length > 1 || (circle && pins.length > 0))) {
      const bounds = new LngLatBounds();
      pins.forEach((pin) => bounds.extend([pin.lng, pin.lat]));
      if (circle) {
        const dLat = circle.radiusM / 111_320;
        const dLng = dLat / Math.cos((circle.lat * Math.PI) / 180);
        bounds.extend([circle.lng - dLng, circle.lat - dLat]);
        bounds.extend([circle.lng + dLng, circle.lat + dLat]);
      }
      // Extra room at the bottom keeps pins clear of the legend card.
      map.fitBounds(bounds, { padding: { top: 80, right: 56, bottom: 190, left: 56 }, maxZoom: 15, duration: 1400 });
    }

    mapRef.current = map;
    return () => {
      window.clearTimeout(revealAnyway);
      markers.forEach((marker) => marker.remove());
      map.remove();
      mapRef.current = null;
    };
  }, [signature]);

  // With `followCenter`, glide the existing map to a changed centre.
  const follow = props.followCenter === true;
  useEffect(() => {
    const map = mapRef.current;
    if (!follow || !map) return;
    const next = JSON.parse(camera) as { lat: number; lng: number; zoom: number };
    const now = map.getCenter();
    if (Math.abs(now.lat - next.lat) < 1e-6 && Math.abs(now.lng - next.lng) < 1e-6) return;
    map.flyTo({ center: [next.lng, next.lat], zoom: next.zoom, duration: 2600, curve: 1.4 });
  }, [camera, follow]);

  return <div ref={container} className={styles.map} role="img" aria-label="Map of the area around the address" />;
}
