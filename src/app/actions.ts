"use server";

// Every change a user can make. Each action re-reads the session itself rather than
// trusting anything the browser sends about who is signed in.

import { refresh } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createLoginToken, currentUser, deliverLink, normaliseEmail, signOut } from "@/lib/auth";
import { isCityId } from "@/lib/cities/meta";
import { DEFAULT_CITY, FACINGS, MAX_MINUTES_OPTIONS, MAX_PRIORITIES, TOPIC_IDS, TRAVEL_MODES } from "@/lib/constants";
import { getProfile, isSaved, listSaved, removeSaved, saveAddress, saveProfile } from "@/lib/profile";
import { geocodePoint } from "@/lib/sources/geocode";
import type { Facing, Profile, TopicId, TravelMode } from "@/lib/types";

function text(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
}

function wholeNumber(form: FormData, name: string, min: number, max: number): number | null {
  const raw = text(form, name).replace(/[$,\s]/g, "");
  if (!raw) return null;
  const value = Math.round(Number(raw));
  return Number.isFinite(value) && value >= min && value <= max ? value : null;
}

export type SignInState =
  | { status: "idle" }
  | { status: "sent"; email: string }
  | { status: "dev"; email: string; link: string }
  | { status: "error"; message: string };

async function siteOrigin(): Promise<string> {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  const list = await headers();
  const host = list.get("x-forwarded-host") ?? list.get("host") ?? "localhost:3000";
  const protocol = list.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${protocol}://${host}`;
}

export async function requestSignInLink(_previous: SignInState, form: FormData): Promise<SignInState> {
  const email = normaliseEmail(text(form, "email"));
  if (!email) return { status: "error", message: "Enter a valid email address." };
  try {
    const token = await createLoginToken(email);
    const link = `${await siteOrigin()}/sign-in/verify?token=${encodeURIComponent(token)}`;
    const delivery = await deliverLink(email, link);
    if (delivery.sent) return { status: "sent", email };
    if ("devLink" in delivery) return { status: "dev", email, link: delivery.devLink };
    return { status: "error", message: delivery.error };
  } catch (error) {
    console.error("[stoop] sign-in link failed:", error);
    return { status: "error", message: "Something went wrong creating your sign-in link. Try again." };
  }
}

export async function signOutAction(): Promise<void> {
  await signOut();
  redirect("/");
}

export type ProfileState = { status: "idle" } | { status: "saved" } | { status: "error"; message: string };

export async function saveProfileAction(_previous: ProfileState, form: FormData): Promise<ProfileState> {
  const user = await currentUser();
  if (!user) redirect("/sign-in");
  const existing = await getProfile(user.id);

  const officeCity = isCityId(form.get("officeCity")) ? (form.get("officeCity") as Profile["officeCity"]) : DEFAULT_CITY;
  const officeAddress = text(form, "officeAddress") || null;
  let officeLat: number | null = null;
  let officeLng: number | null = null;
  if (officeAddress) {
    const unchanged = officeAddress === existing.officeAddress && officeCity === existing.officeCity;
    if (unchanged && existing.officeLat !== null) {
      officeLat = existing.officeLat;
      officeLng = existing.officeLng;
    } else {
      let point: Awaited<ReturnType<typeof geocodePoint>> = null;
      try {
        point = await geocodePoint(officeCity, officeAddress);
      } catch {
        return { status: "error", message: "The address lookup service isn't responding. Try again in a minute." };
      }
      if (!point) {
        return { status: "error", message: `We couldn't find "${officeAddress}". Check the street number and the city.` };
      }
      officeLat = point.lat;
      officeLng = point.lng;
    }
  }

  const rentMin = wholeNumber(form, "rentMin", 0, 100_000);
  const rentMax = wholeNumber(form, "rentMax", 0, 100_000);
  if (rentMin !== null && rentMax !== null && rentMin > rentMax) {
    return { status: "error", message: "The lower rent is above the upper rent. Swap them or clear one." };
  }
  const mode = text(form, "travelMode");
  const maxMinutes = wholeNumber(form, "maxMinutes", 5, 180);
  const priorities = form
    .getAll("priorities")
    .filter((value): value is TopicId => TOPIC_IDS.includes(value as TopicId))
    .slice(0, MAX_PRIORITIES);

  await saveProfile(user.id, {
    officeCity,
    officeAddress,
    officeLat,
    officeLng,
    travelMode: TRAVEL_MODES.some((m) => m.id === mode) ? (mode as TravelMode) : "transit",
    maxMinutes: maxMinutes && MAX_MINUTES_OPTIONS.includes(maxMinutes) ? maxMinutes : 35,
    rentMin,
    rentMax,
    bedrooms: wholeNumber(form, "bedrooms", 0, 3) ?? 1,
    priorities,
    alerts: form.get("alerts") === "on",
  });
  refresh();
  return { status: "saved" };
}

/** Save the address shown on a report, or remove it if it is already saved. */
export async function toggleSavedAction(form: FormData): Promise<void> {
  const user = await currentUser();
  if (!user) redirect("/sign-in");
  const city = form.get("city");
  const address = text(form, "address");
  const lat = Number(form.get("lat"));
  const lng = Number(form.get("lng"));
  if (!isCityId(city) || !address || !Number.isFinite(lat) || !Number.isFinite(lng)) return;

  if (await isSaved(user.id, city, address)) {
    const match = (await listSaved(user.id)).find((s) => s.city === city && s.address === address);
    if (match) await removeSaved(user.id, match.id);
  } else {
    const facing = text(form, "facing");
    await saveAddress(user.id, {
      city,
      address,
      label: text(form, "label") || address,
      lat,
      lng,
      floor: wholeNumber(form, "floor", 1, 150),
      facing: FACINGS.some((f) => f.id === facing) ? (facing as Facing) : null,
      askingRent: wholeNumber(form, "rent", 1, 100_000),
      score: wholeNumber(form, "score", 0, 100),
    });
  }
  refresh();
}

export async function removeSavedAction(form: FormData): Promise<void> {
  const user = await currentUser();
  if (!user) redirect("/sign-in");
  const id = text(form, "id");
  if (id) await removeSaved(user.id, id);
  refresh();
}
