// Loads Google's Maps JavaScript API in the browser, once per page, for the street photo
// and the 3D view from the window. Needs NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY.
//
// Browser only.

/** The few parts of the API that Stoop uses. */
export interface GoogleMaps {
  importLibrary(name: "streetView"): Promise<{
    StreetViewService: new () => {
      getPanorama(request: {
        location: { lat: number; lng: number };
        radius: number;
        preference: "nearest";
        sources: ["outdoor"];
      }): Promise<{ data: { location?: { pano: string; latLng: { lat(): number; lng(): number } } } }>;
    };
    StreetViewPanorama: new (
      element: HTMLElement,
      options: {
        pano: string;
        pov: { heading: number; pitch: number };
        zoom: number;
        addressControl: boolean;
        fullscreenControl: boolean;
        motionTracking: boolean;
        showRoadLabels: boolean;
      },
    ) => unknown;
  }>;
  importLibrary(name: "maps3d"): Promise<unknown>;
}

declare global {
  interface Window {
    google?: { maps?: GoogleMaps };
    /** Called by Google when the API has loaded. */
    stoopMapsReady?: () => void;
    /** Called by Google when the key is refused. */
    gm_authFailure?: () => void;
  }
}

let loading: Promise<GoogleMaps> | null = null;

/** The Maps JavaScript API, loading it on first use. Rejects if the script fails or the key is refused. */
export function loadGoogleMaps(key: string): Promise<GoogleMaps> {
  loading ??= new Promise<GoogleMaps>((resolve, reject) => {
    const ready = window.google?.maps;
    if (ready) {
      resolve(ready);
      return;
    }
    window.stoopMapsReady = () => {
      if (window.google?.maps) resolve(window.google.maps);
      else reject(new Error("Google Maps did not load"));
    };
    window.gm_authFailure = () => reject(new Error("Google refused the Maps key"));
    const script = document.createElement("script");
    script.src =
      `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}` +
      "&v=beta&libraries=maps3d&loading=async&callback=stoopMapsReady";
    script.async = true;
    script.onerror = () => reject(new Error("Google Maps did not load"));
    document.head.appendChild(script);
  });
  return loading;
}
