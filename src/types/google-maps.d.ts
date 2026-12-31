// Google's 3D map is a custom HTML element, so React needs to be told its attributes.
import "react";

declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "gmp-map-3d": React.HTMLAttributes<HTMLElement> & {
        mode?: "satellite" | "hybrid";
        center?: string;
        heading?: string;
        tilt?: string;
        range?: string;
      };
    }
  }
}
