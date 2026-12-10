import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { canonicalTeam, normalizeDriver } from "@/lib/driver-identity";
import { supabase } from "@/lib/supabase";

const PROFILE_PHOTO_BUCKET = "profile-photos";
const PROFILE_PHOTO_QUERY_KEY = ["profile-photos"];
const PROFILE_PHOTO_MAX_BYTES = 5 * 1024 * 1024;
const PROFILE_PHOTO_MAX_EDGE = 640;

export type ProfilePhotoType = "driver" | "team";
type ProfilePhotoRow = {
  profile_type: ProfilePhotoType;
  profile_key: string;
  object_path: string;
};

export function profilePhotoKey(type: ProfilePhotoType, name: string) {
  return type === "driver" ? normalizeDriver(name) : canonicalTeam(name).toUpperCase();
}

export function profilePhotoLookupKey(type: ProfilePhotoType, name: string) {
  return `${type}:${profilePhotoKey(type, name)}`;
}

function storageFileKey(value: string) {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

async function optimizeProfilePhoto(file: File): Promise<Blob> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    throw new Error("Choose a JPEG, PNG, or WebP image.");
  }
  if (file.size > PROFILE_PHOTO_MAX_BYTES) {
    throw new Error("Choose an image smaller than 5 MB.");
  }

  const image = await createImageBitmap(file);
  try {
    const scale = Math.min(1, PROFILE_PHOTO_MAX_EDGE / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not process this image in your browser.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (result) =>
          result ? resolve(result) : reject(new Error("Could not compress this image.")),
        "image/webp",
        0.86,
      );
    });
    return blob;
  } finally {
    image.close();
  }
}

async function fetchProfilePhotos(owner: string): Promise<Record<string, string>> {
  const { data: rows, error } = await supabase
    .from("user_profile_photos")
    .select("profile_type,profile_key,object_path")
    .eq("user_id", owner);
  if (error) throw error;
  if (!rows?.length) return {};

  const { data: signedPhotos, error: signedError } = await supabase.storage
    .from(PROFILE_PHOTO_BUCKET)
    .createSignedUrls(
      rows.map((row) => row.object_path),
      60 * 60,
    );
  if (signedError) throw signedError;
  if (!signedPhotos) throw new Error("Could not create profile photo links.");

  const urls: Record<string, string> = {};
  signedPhotos.forEach((photo, index) => {
    if (photo.error || !photo.signedUrl) {
      throw new Error(photo.error || `Could not load profile photo ${rows[index].profile_key}.`);
    }
    const row = rows[index] as ProfilePhotoRow;
    urls[profilePhotoLookupKey(row.profile_type, row.profile_key)] = photo.signedUrl;
  });
  return urls;
}

async function maybeCurrentUserId() {
  const { data, error } = await supabase.auth.getUser();
  if (error) throw error;
  return data.user?.id ?? null;
}

async function currentUserId() {
  const owner = await maybeCurrentUserId();
  if (!owner) throw new Error("Sign in to add profile photos.");
  return owner;
}

async function saveProfilePhoto(type: ProfilePhotoType, name: string, file: File) {
  const owner = await currentUserId();
  const key = profilePhotoKey(type, name);
  if (!key) throw new Error("This profile does not have a usable name.");
  const blob = await optimizeProfilePhoto(file);
  const extension = blob.type === "image/webp" ? "webp" : blob.type === "image/png" ? "png" : "jpg";
  const path = `${owner}/${type}/${storageFileKey(key)}.${extension}`;
  const { error: uploadError } = await supabase.storage
    .from(PROFILE_PHOTO_BUCKET)
    .upload(path, blob, { upsert: true, contentType: blob.type });
  if (uploadError) throw uploadError;

  const { error: rowError } = await supabase.from("user_profile_photos").upsert(
    {
      user_id: owner,
      profile_type: type,
      profile_key: key,
      object_path: path,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,profile_type,profile_key" },
  );
  if (rowError) throw rowError;
}

async function deleteProfilePhoto(type: ProfilePhotoType, name: string) {
  const owner = await currentUserId();
  const key = profilePhotoKey(type, name);
  const { data: row, error: lookupError } = await supabase
    .from("user_profile_photos")
    .select("object_path")
    .eq("user_id", owner)
    .eq("profile_type", type)
    .eq("profile_key", key)
    .maybeSingle();
  if (lookupError) throw lookupError;
  if (!row) return;

  const { error: rowError } = await supabase
    .from("user_profile_photos")
    .delete()
    .eq("user_id", owner)
    .eq("profile_type", type)
    .eq("profile_key", key);
  if (rowError) throw rowError;
  const { error: storageError } = await supabase.storage
    .from(PROFILE_PHOTO_BUCKET)
    .remove([row.object_path]);
  if (storageError) throw storageError;
}

export function useProfilePhotos() {
  const queryClient = useQueryClient();
  const ownerQuery = useQuery({
    queryKey: [...PROFILE_PHOTO_QUERY_KEY, "owner"],
    queryFn: maybeCurrentUserId,
    staleTime: 60_000,
  });
  const owner = ownerQuery.data ?? null;
  const photosQuery = useQuery({
    queryKey: [...PROFILE_PHOTO_QUERY_KEY, owner],
    queryFn: () => fetchProfilePhotos(owner!),
    enabled: Boolean(owner),
    staleTime: 5 * 60_000,
  });
  const uploadMutation = useMutation({
    mutationFn: ({ type, name, file }: { type: ProfilePhotoType; name: string; file: File }) =>
      saveProfilePhoto(type, name, file),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: [...PROFILE_PHOTO_QUERY_KEY, owner] }),
  });
  const deleteMutation = useMutation({
    mutationFn: ({ type, name }: { type: ProfilePhotoType; name: string }) =>
      deleteProfilePhoto(type, name),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: [...PROFILE_PHOTO_QUERY_KEY, owner] }),
  });

  return {
    owner,
    photos: photosQuery.data ?? {},
    error: ownerQuery.error ?? photosQuery.error ?? uploadMutation.error ?? deleteMutation.error,
    isSaving: uploadMutation.isPending || deleteMutation.isPending,
    upload: (type: ProfilePhotoType, name: string, file: File) =>
      uploadMutation.mutate({ type, name, file }),
    remove: (type: ProfilePhotoType, name: string) => deleteMutation.mutate({ type, name }),
  };
}
