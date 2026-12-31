// Reading and writing a user's profile and saved addresses.

import "server-only";
import { randomUUID } from "node:crypto";
import { isCityId } from "./cities/meta";
import { query } from "./db";
import { DEFAULT_PROFILE, FACINGS, MAX_PRIORITIES, STAY_OPTIONS, TOPIC_IDS, travelModesIn } from "./constants";
import type { CityId, Facing, Profile, TopicId } from "./types";

interface ProfileRow {
  office_city: string | null;
  office_address: string | null;
  office_lat: number | null;
  office_lng: number | null;
  travel_mode: string;
  max_minutes: number;
  rent_min: number | null;
  rent_max: number | null;
  bedrooms: number;
  stay_months: number | null;
  priorities: string;
  alerts: number;
}

export async function getProfile(userId: string): Promise<Profile> {
  const [row] = await query<ProfileRow>("SELECT * FROM profiles WHERE user_id = ?", [userId]);
  if (!row) return DEFAULT_PROFILE;
  let priorities: TopicId[] = [];
  try {
    const parsed: unknown = JSON.parse(row.priorities);
    if (Array.isArray(parsed)) priorities = parsed.filter((p): p is TopicId => TOPIC_IDS.includes(p as TopicId));
  } catch {
    // An unreadable value just means no priorities.
  }
  const modes = travelModesIn(String(row.travel_mode).split(","));
  return {
    officeCity: isCityId(row.office_city) ? row.office_city : DEFAULT_PROFILE.officeCity,
    officeAddress: row.office_address,
    officeLat: row.office_lat,
    officeLng: row.office_lng,
    // Stored as a comma-separated list, e.g. "transit,bike".
    travelModes: modes.length ? modes : DEFAULT_PROFILE.travelModes,
    maxMinutes: Number(row.max_minutes),
    rentMin: row.rent_min === null ? null : Number(row.rent_min),
    rentMax: row.rent_max === null ? null : Number(row.rent_max),
    bedrooms: Number(row.bedrooms),
    stayMonths: STAY_OPTIONS.some((option) => option.months === Number(row.stay_months))
      ? Number(row.stay_months)
      : DEFAULT_PROFILE.stayMonths,
    priorities,
    alerts: Boolean(row.alerts),
  };
}

export async function saveProfile(userId: string, profile: Profile): Promise<void> {
  await query(
    `INSERT INTO profiles (user_id, office_city, office_address, office_lat, office_lng, travel_mode,
                           max_minutes, rent_min, rent_max, bedrooms, stay_months, priorities, alerts)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (user_id) DO UPDATE SET
       office_city = excluded.office_city, office_address = excluded.office_address, office_lat = excluded.office_lat,
       office_lng = excluded.office_lng, travel_mode = excluded.travel_mode,
       max_minutes = excluded.max_minutes, rent_min = excluded.rent_min, rent_max = excluded.rent_max,
       bedrooms = excluded.bedrooms, stay_months = excluded.stay_months,
       priorities = excluded.priorities, alerts = excluded.alerts`,
    [
      userId,
      profile.officeCity,
      profile.officeAddress,
      profile.officeLat,
      profile.officeLng,
      profile.travelModes.join(","),
      profile.maxMinutes,
      profile.rentMin,
      profile.rentMax,
      profile.bedrooms,
      profile.stayMonths,
      JSON.stringify(profile.priorities.slice(0, MAX_PRIORITIES)),
      profile.alerts ? 1 : 0,
    ],
  );
}

export interface SavedAddress {
  id: string;
  city: CityId;
  address: string;
  label: string;
  lat: number;
  lng: number;
  floor: number | null;
  facing: Facing | null;
  askingRent: number | null;
  score: number | null;
}

interface SavedRow {
  id: string;
  city: string;
  address: string;
  label: string;
  lat: number;
  lng: number;
  floor: number | null;
  facing: string | null;
  asking_rent: number | null;
  score: number | null;
}

export async function listSaved(userId: string): Promise<SavedAddress[]> {
  const rows = await query<SavedRow>(
    "SELECT * FROM saved_addresses WHERE user_id = ? ORDER BY created_at DESC",
    [userId],
  );
  return rows
    .filter((row) => isCityId(row.city))
    .map((row) => ({
      id: row.id,
      city: row.city as CityId,
      address: row.address,
      label: row.label,
      lat: Number(row.lat),
      lng: Number(row.lng),
      floor: row.floor === null ? null : Number(row.floor),
      facing: FACINGS.some((f) => f.id === row.facing) ? (row.facing as Facing) : null,
      askingRent: row.asking_rent === null ? null : Number(row.asking_rent),
      score: row.score === null ? null : Number(row.score),
    }));
}

export async function saveAddress(userId: string, entry: Omit<SavedAddress, "id">): Promise<void> {
  await query(
    `INSERT INTO saved_addresses (id, user_id, city, address, label, lat, lng, floor, facing, asking_rent, score, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (user_id, city, address) DO UPDATE SET
       label = excluded.label, lat = excluded.lat, lng = excluded.lng, floor = excluded.floor,
       facing = excluded.facing, asking_rent = excluded.asking_rent, score = excluded.score`,
    [
      randomUUID(),
      userId,
      entry.city,
      entry.address,
      entry.label,
      entry.lat,
      entry.lng,
      entry.floor,
      entry.facing,
      entry.askingRent,
      entry.score,
      new Date().toISOString(),
    ],
  );
}

export async function removeSaved(userId: string, id: string): Promise<void> {
  await query("DELETE FROM saved_addresses WHERE user_id = ? AND id = ?", [userId, id]);
}

export async function isSaved(userId: string, city: CityId, address: string): Promise<boolean> {
  const rows = await query("SELECT 1 FROM saved_addresses WHERE user_id = ? AND city = ? AND address = ?", [
    userId,
    city,
    address,
  ]);
  return rows.length > 0;
}
