import { describe, expect, it } from "vitest";
import { profilePhotoKey, profilePhotoLookupKey } from "./profile-photos";

describe("custom profile photo identity", () => {
  it("uses normalized driver names consistently", () => {
    expect(profilePhotoKey("driver", "  piotr   feledziak ")).toBe("PIOTR FELEDZIAK");
    expect(profilePhotoLookupKey("driver", "Piotr Feledziak")).toBe(
      profilePhotoLookupKey("driver", " PIOTR   FELEDZIAK "),
    );
  });

  it("canonicalizes constructor aliases into the same photo key", () => {
    expect(profilePhotoLookupKey("team", "Aston Martin Aramco '26")).toBe(
      profilePhotoLookupKey("team", "Aston Martin"),
    );
  });
});
